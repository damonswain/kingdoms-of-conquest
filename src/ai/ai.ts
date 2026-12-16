// Computer opponents. They play the same game as the human: villagers, drop-offs, farms,
// research, ages, armies, retreats and repairs — all through the same command API and
// with no free resources. Decisions are staggered (each AI thinks on its own timer).
import { type Game, distRect } from '../core/game';
import { W, H, type Player, type AIState, type Unit, type Building, type Res, type Cost, type ResNode } from '../core/types';
import type { AutoCat } from '../automation/state';
import { UNITS } from '../config/units';
import { BUILDINGS } from '../config/buildings';
import { TECHS, AGES } from '../config/technologies';
import { CIVS } from '../config/civilizations';
import { DIFFICULTIES, type DifficultyCfg } from '../config/aiDifficulty';
import { PERSONALITIES, type PersonalityCfg } from '../config/aiPersonalities';
import { give, placeBuilding, train, research, ageUp, orderMove } from '../core/commands';
import { canPlace } from '../entities/factory';
import { buildingMaxHp, garrisonCapacity, isStronghold, unitStats } from '../entities/stats';
import { findNodeNear, findTreeNear, findFarmNear, gatherOrderFor, harvestable, sourceLoad, noteGather, crowdCost, findForestNear } from '../resources/gathering';
import { trainProblem, techProblem, techCost } from '../systems/buildings';
import { releaseUnit } from '../healing/garrison';
import { archerSteps, mansWalls, volleyCapable } from '../combat/volley';
import { militaryStrength, marketTrade } from '../diplomacy/diplomacy';

export function updateAI(g: Game) {
  const s = g.s;
  if (s.settings.dev.noAi) return;
  for (const p of s.players) {
    const st = s.ai[p.id];
    if (!st || !p.alive || s.time < st.nextThink) continue;
    const d = DIFFICULTIES[p.difficulty] ?? DIFFICULTIES.normal;
    st.nextThink = s.time + d.think * (0.85 + g.rand() * 0.3);
    think(g, p, st, d, PERSONALITIES[p.personality] ?? PERSONALITIES.balanced);
  }
}

function log(st: AIState, g: Game, msg: string) {
  st.log.push(`[${Math.floor(g.s.time / 60)}:${String(Math.floor(g.s.time % 60)).padStart(2, '0')}] ${msg}`);
  if (st.log.length > 40) st.log.shift();
}

/** Find a place for a building around (cx,cy), nearest ring first, random within the ring. */
export function findSpot(g: Game, owner: number, type: string, cx: number, cy: number, rMin: number, rMax: number, margin = 1): { x: number; y: number } | null {
  const cfg = BUILDINGS[type];
  cx = Math.round(cx); cy = Math.round(cy);
  for (let r = rMin; r <= rMax; r++) {
    const found: { x: number; y: number }[] = [];
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
      const x = cx + dx - (cfg.w >> 1), y = cy + dy - (cfg.h >> 1);
      if (x < 3 || y < 3 || x + cfg.w >= W - 3 || y + cfg.h >= H - 3) continue;
      if (!canPlace(g, type, x, y, owner, true)) continue;
      let ok = true;
      for (let ty = y - margin; ty < y + cfg.h + margin && ok; ty++) for (let tx = x - margin; tx < x + cfg.w + margin; tx++) {
        const i = ty * W + tx;
        if (g.blocked[i] || g.tileB[i]) { ok = false; break; }
      }
      if (ok) found.push({ x, y });
    }
    if (found.length) return found[g.randInt(0, found.length - 1)];
  }
  return null;
}

// ---------------------------------------------------------------------------------
// Shared planning helpers. The computer opponents use them through `Ctx`; the human
// player's advisors (src/automation) use exactly the same code through their own `Base`,
// with a budget gate and permissions on top. There is only one economic planner.
// ---------------------------------------------------------------------------------
export interface Base {
  p: Player;
  /** Villagers this controller is allowed to command. */
  vils: Unit[];
  B: Record<string, Building[]>;
  pending: Building[];
  home: { x: number; y: number };
  /** Villagers currently gathering each resource (everyone's, for balancing). */
  counts: Record<Res, number>;
  /** Explored-tile mask to respect when looking for resources (null = no restriction). */
  seen: Uint8Array | null;
  /** May send villagers after deer. */
  hunt: boolean;
  /** May walk to distant deposits. */
  far: boolean;
  /** May found farms and drop-off camps. */
  canBuild: boolean;
  /** Budget gate. Does not pay; the command that follows pays. */
  afford(cost: Cost, cat: AutoCat, hold?: boolean): boolean;
  log(msg: string): void;
}

interface Ctx extends Base {
  st: AIState; d: DifficultyCfg; pers: PersonalityCfg;
  army: Unit[]; garrisoned: Unit[];
  rally: { x: number; y: number }; reserve: Record<Res, number>;
}

const can = (g: Game, c: Ctx, cost: Cost) => {
  for (const r of ['food', 'wood', 'gold', 'stone'] as Res[]) if ((cost[r] ?? 0) > 0 && c.p.res[r] - c.reserve[r] < (cost[r] ?? 0)) return false;
  return true;
};

/** Sort a player's units and buildings into the lists every planner needs. */
export function collect(g: Game, p: Player) {
  const vils: Unit[] = [], army: Unit[] = [], garrisoned: Unit[] = [];
  const counts: Record<Res, number> = { food: 0, wood: 0, gold: 0, stone: 0 };
  for (const u of g.s.units) {
    if (u.owner !== p.id || u.dead) continue;
    if (u.type === 'villager') { if (!u.inside) { vils.push(u); if (u.order?.t === 'gather') counts[u.order.kind]++; else if (u.order?.t === 'hunt') counts.food++; } }
    else if (u.inside) garrisoned.push(u);
    else if (UNITS[u.type].military) army.push(u);
  }
  const B: Record<string, Building[]> = {};
  const pending: Building[] = [];
  for (const b of g.s.buildings) {
    if (b.owner !== p.id) continue;
    (B[b.type] ??= []).push(b);
    if (b.progress < 1) pending.push(b);
  }
  const tc = (B.townCenter ?? []).find((b) => b.progress >= 1) ?? (B.townCenter ?? [])[0];
  const home = tc ? { x: tc.x + 2, y: tc.y + 2 } : { x: p.startX, y: p.startY };
  return { vils, army, garrisoned, counts, B, pending, tc, home };
}

export function build(g: Game, c: Base, type: string, cx: number, cy: number, rMin: number, rMax: number, builders: Unit[], margin = 1, cat: AutoCat = 'military'): Building | null {
  if (!c.afford(BUILDINGS[type].cost, cat)) return null;
  const spot = findSpot(g, c.p.id, type, cx, cy, rMin, rMax, margin);
  if (!spot) return null;
  const b = placeBuilding(g, c.p.id, type, spot.x, spot.y, builders.map((u) => u.id));
  if (typeof b === 'string') return null;
  c.pending.push(b);
  (c.B[type] ??= []).push(b);
  c.log(`build ${BUILDINGS[type].name}`);
  return b;
}

export function nearestVillager(c: Base, x: number, y: number, n = 1): Unit[] {
  const free = c.vils.filter((v) => !v.order || v.order.t === 'gather');
  free.sort((a, b) => (a.order ? 1 : 0) - (b.order ? 1 : 0) || Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y));
  return free.slice(0, n);
}

function dropDist(c: Base, kinds: string[], x: number, y: number): number {
  let bd = 1e9;
  for (const t of kinds) for (const b of c.B[t] ?? []) bd = Math.min(bd, distRect(x, y, b));
  return bd;
}

/** Give a gather order and count the villager against its source at once, so the next one spreads out. */
function work(g: Game, v: Unit, o: ReturnType<typeof gatherOrderFor>) {
  give(g, v, o!);
  noteGather(g, v.order);
}

/** Put one villager to work on a resource, founding a farm or drop-off camp when that is the sensible thing to do. */
export function assignGather(g: Game, c: Base, v: Unit, kind: Res): boolean {
  const { home, p, seen } = c;
  if (kind === 'food') {
    const n = findNodeNear(g, home.x, home.y, ['berries', 'carcass'], 17, seen, true);
    const onNodes = c.vils.filter((u) => u.order?.t === 'gather' && u.order.kind === 'food' && g.nodes.has(u.order.node)).length;
    if (n && onNodes < 7) { work(g, v, gatherOrderFor(g, { node: n })!); return true; }
    if (c.hunt && c.vils.filter((u) => u.order?.t === 'hunt').length < 3) {
      let deer: Unit | null = null, bd = 13 * 13;
      g.forNear(home.x, home.y, 13, (a) => {
        if (a.owner >= 0 || a.type !== 'deer') return;
        if (seen && !g.visible[(a.y | 0) * W + (a.x | 0)]) return;
        const d = (a.x - home.x) ** 2 + (a.y - home.y) ** 2;
        if (d < bd) { bd = d; deer = a; }
      });
      if (deer) { give(g, v, { t: 'hunt', id: (deer as Unit).id }); return true; }
    }
    const f = findFarmNear(g, v, home.x, home.y, 40);
    if (f) { work(g, v, gatherOrderFor(g, { farm: f })!); return true; }
    const unfinished = c.pending.filter((b) => b.type === 'farm').length;
    if (c.canBuild && unfinished < 3 && p.res.wood >= 60) {
      const mill = (c.B.mill ?? [])[0];
      const at = mill && g.rand() < 0.5 ? { x: mill.x + 1, y: mill.y + 1 } : home;
      const b = build(g, c, 'farm', at.x, at.y, 3, 16, [v], 0, 'economy');
      if (b) return true;
    }
    if (n) { work(g, v, gatherOrderFor(g, { node: n })!); return true; }
    return false;
  }
  if (kind === 'wood') {
    // prefer trees close to an existing drop-off; otherwise found a lumber camp at the forest edge
    let best: { x: number; y: number } | null = null, bd = 1e9;
    for (const b of [...(c.B.lumberCamp ?? []), ...(c.B.townCenter ?? [])]) {
      if (b.progress < 1) continue;
      const t = findTreeNear(g, b.x + b.w / 2, b.y + b.h / 2, 12, seen, true);
      if (!t) continue;
      const d = distRect(t.x, t.y, b);
      if (d < bd) { bd = d; best = t; }
    }
    if (!best || bd > 7) {
      // a new camp goes by a proper stand of trees, not a lone one
      const t = findForestNear(g, home.x, home.y, c.far ? 40 : 20, seen);
      if (!t) { if (!best) return false; }
      else {
        const campPending = c.pending.some((b) => b.type === 'lumberCamp');
        if (c.canBuild && !campPending && p.res.wood >= 100 && dropDist(c, ['lumberCamp', 'townCenter'], t.x, t.y) > 6) {
          if (build(g, c, 'lumberCamp', t.x, t.y, 2, 6, [v], 0, 'economy')) return true;
        }
        best = best ?? t;
      }
    }
    work(g, v, gatherOrderFor(g, { tree: best! })!);
    return true;
  }
  const n = findDeposit(g, c, kind);
  if (!n) return false;
  if (c.canBuild && dropDist(c, ['miningCamp', 'townCenter'], n.x, n.y) > 6 && !c.pending.some((b) => b.type === 'miningCamp') && p.res.wood >= 100) {
    if (build(g, c, 'miningCamp', n.x, n.y, 2, 6, [v], 0, 'economy')) return true;
  }
  work(g, v, gatherOrderFor(g, { node: n })!);
  return true;
}

/** How far villagers go for gold and stone: beside the town, or (with `far`) across the map once the near deposits are gone. */
export const DEPOSIT_NEAR = 22, DEPOSIT_FAR = 95;

/**
 * No known enemy near (x,y): no hostile building within 18 tiles and no hostile soldier within
 * 10. With a `seen` mask (the human's advisors) only what the player has seen counts.
 */
export function safeSpot(g: Game, pid: number, x: number, y: number, seen: Uint8Array | null): boolean {
  for (const b of g.s.buildings) {
    if (b.dead || !g.hostile(pid, b.owner) || (seen && !(b.seen & (1 << pid)))) continue;
    if (distRect(x, y, b) < 18) return false;
  }
  let safe = true;
  g.forNear(x, y, 10, (u) => {
    if (!safe || u.dead || u.inside || !g.hostile(pid, u.owner) || !UNITS[u.type].military) return;
    if (seen && !g.visible[(u.y | 0) * W + (u.x | 0)]) return;
    safe = false;
  });
  return safe;
}

/**
 * The gold or stone deposit to work next. Deposits beside a drop-off come first (nearest the
 * drop-off, then home); when those are worked out, the nearest safe one further afield, where
 * `assignGather` founds a mining camp. Without `far` only deposits near home are considered.
 */
export function findDeposit(g: Game, c: Base, kind: Res): ResNode | null {
  const { home, seen } = c;
  const reach = c.far ? DEPOSIT_FAR : DEPOSIT_NEAR;
  const drops: Building[] = [];
  for (const t of ['miningCamp', 'townCenter']) for (const b of c.B[t] ?? []) if (!b.dead) drops.push(b);
  const cand: { n: ResNode; score: number }[] = [];
  const load = sourceLoad(g);
  for (const n of g.s.nodes) {
    if (n.type !== kind || !harvestable(n) || (seen && !seen[n.y * W + n.x])) continue;
    const dh = Math.hypot(n.x - home.x, n.y - home.y);
    let dd = 1e9;
    for (const b of drops) dd = Math.min(dd, distRect(n.x, n.y, b));
    if (dh > reach && dd > 6) continue;
    // a deposit by a drop-off is worth a walk of 12 tiles from home; otherwise a camp is needed.
    // Company on a tile of the deposit counts as a little extra walk, so miners spread over its tiles.
    const k = load.get(n.y * W + n.x) ?? 0;
    cand.push({ n, score: (dd <= 6 ? dd + dh * 0.25 : 12 + dh) + (k ? crowdCost(k, kind) : 0) });
  }
  cand.sort((a, b) => a.score - b.score || a.n.id - b.n.id);
  // safety is checked lazily, nearest first; a deposit beside our own drop-off is ours already
  for (const { n, score } of cand.slice(0, 40)) if (score < 12 || safeSpot(g, c.p.id, n.x, n.y, seen)) return n;
  return null;
}

/** Give idle villagers work and nudge the workforce towards the wanted split `w` (any positive weights). */
export function allocate(g: Game, c: Base, w: Record<Res, number>, mem: { lastRebalance: number }, period = 20, maxMoves = 2): Res[] {
  const kinds = Object.keys(w) as Res[];
  let sum = 0;
  for (const r of kinds) sum += w[r];
  if (sum <= 0) return [];
  const counts = c.counts;
  // everyone who gathers (or is about to) counts towards the split; builders are left out until they finish
  const idle = c.vils.filter((v) => !v.order && !v.queue.length).length;
  const total = counts.food + counts.wood + counts.gold + counts.stone + idle;
  const deficit = (r: Res) => (w[r] / sum) * total - counts[r];
  const order = () => kinds.slice().sort((a, b) => deficit(b) - deficit(a));
  const failed: Res[] = [];
  for (const v of c.vils) {
    if (v.order || v.queue.length) continue;
    for (const r of order()) {
      if (w[r] <= 0 || failed.includes(r)) continue;
      if (assignGather(g, c, v, r)) { counts[r]++; break; }
      failed.push(r);
    }
  }
  // periodic rebalancing of the workforce
  if (g.s.time - mem.lastRebalance > period) {
    mem.lastRebalance = g.s.time;
    for (let moved = 0; moved < maxMoves; ) {
      const o = order().filter((r) => !failed.includes(r));
      if (o.length < 2) break;
      const under = o[0], over = o[o.length - 1];
      if (!(deficit(under) >= 2 && deficit(over) <= -2)) break;
      const v = c.vils.find((u) => u.order?.t === 'gather' && u.order.kind === over && u.order.phase !== 2);
      if (!v) break;
      // nothing of that kind to be had: move on to the next shortfall instead of giving up
      if (!assignGather(g, c, v, under)) { failed.push(under); continue; }
      moved++; counts[under]++; counts[over]--;
    }
  }
  return failed;
}

/** Make sure every foundation has builders. */
export function staffFoundations(g: Game, c: Base) {
  const { vils } = c;
  for (const b of c.pending) {
    if (BUILDINGS[b.type].wall) continue;
    const have = g.s.units.filter((v) => v.owner === c.p.id && v.order?.t === 'build' && v.order.id === b.id).length;
    const want = b.type === 'castle' || b.type === 'townCenter' || b.type === 'fortress' ? 4 : 1;
    if (have < want) for (const v of nearestVillager(c, b.x, b.y, want - have)) give(g, v, { t: 'build', id: b.id });
  }
  const walls = c.pending.filter((b) => BUILDINGS[b.type].wall);
  if (walls.length && !vils.some((v) => v.order?.t === 'build' && walls.some((x) => x.id === (v.order as { id: number }).id))) {
    for (const v of nearestVillager(c, walls[0].x, walls[0].y, 2)) give(g, v, { t: 'build', id: walls[0].id });
  }
  return walls;
}

/** Lay out the next few segments of a wall ring (gates on all four sides) around the home Town Center. */
export function layWallRing(g: Game, c: Base, ws: { wallIdx: number; wallDone: boolean }, stone: boolean, cat: AutoCat = 'military'): number {
  const R = 13, hx = Math.round(c.home.x), hy = Math.round(c.home.y);
  const ring: [number, number][] = [];
  for (let i = -R; i < R; i++) ring.push([hx + i, hy - R]);
  for (let i = -R; i < R; i++) ring.push([hx + R, hy + i]);
  for (let i = R; i > -R; i--) ring.push([hx + i, hy + R]);
  for (let i = R; i > -R; i--) ring.push([hx - R, hy + i]);
  let placed = 0;
  while (ws.wallIdx < ring.length && placed < 6) {
    const [x, y] = ring[ws.wallIdx++];
    const gate = Math.abs(x - hx) <= 1 || Math.abs(y - hy) <= 1;
    const type = gate ? 'gate' : stone ? 'stoneWall' : 'palisade';
    if (!c.afford(BUILDINGS[type].cost, cat, false)) { ws.wallIdx--; break; }
    const b = placeBuilding(g, c.p.id, type, x, y);
    if (typeof b !== 'string') { placed++; c.pending.push(b); }
  }
  if (ws.wallIdx >= ring.length) ws.wallDone = true;
  return placed;
}

/** Hostile soldiers near a player's settlements: how many, and where (centroid). */
export function threatsNear(g: Game, pid: number, tcs: Building[], home: { x: number; y: number }, radius = 17): { n: number; x: number; y: number } {
  let tn = 0, tx = 0, ty = 0;
  for (const u of g.s.units) {
    if (u.dead || u.inside || u.owner < 0 || !g.hostile(pid, u.owner) || !UNITS[u.type].military) continue;
    let near = false;
    for (const tc of tcs) if (distRect(u.x, u.y, tc) < radius) { near = true; break; }
    if (!near && tcs.length === 0 && Math.hypot(u.x - home.x, u.y - home.y) < radius) near = true;
    if (near) { tn++; tx += u.x; ty += u.y; }
  }
  return tn ? { n: tn, x: tx / tn, y: ty / tn } : { n: 0, x: 0, y: 0 };
}

/** Send villagers close to a threat into the nearest stronghold with room. */
export function shelterVillagers(g: Game, c: Base, tx: number, ty: number) {
  for (const v of c.vils) {
    if (v.order?.t === 'garrison' || Math.hypot(v.x - tx, v.y - ty) > 12) continue;
    let best: Building | null = null, bd = 25;
    for (const b of g.s.buildings) if (b.owner === c.p.id && b.progress >= 1 && isStronghold(b.type) && b.garrison.length < garrisonCapacity(g, b)) { const dd = distRect(v.x, v.y, b); if (dd < bd) { bd = dd; best = b; } }
    if (best) give(g, v, { t: 'garrison', id: best.id });
  }
}
export function unshelterVillagers(g: Game, pid: number) {
  for (const b of g.s.buildings) if (b.owner === pid && b.garrison.length) for (const id of b.garrison.slice()) { const u = g.units.get(id); if (u && u.type === 'villager') releaseUnit(g, b, u, false); }
}

/** How a controller wants its fortresses and castles manned with archers. */
export interface StaffPlan {
  /** Share of each building's garrison capacity to fill with archers (0.25, 0.5, 0.75 or 1). */
  target: number;
  prefer: 'castle' | 'fortress';
  /** Largest share of the player's archers that may be stationed inside. */
  maxShare: number;
  /** Keep the archers inside even when no enemy is near. */
  standing: boolean;
  /** Which hostile soldiers the controller can see (fog). Omitted = all of them. */
  sees?: (u: Unit) => boolean;
}
const STAFF_WALK = 45;

/**
 * Man fortresses and castles with archers so they fire more arrows (see combat/volley.ts).
 * `pool` holds the archers this controller may command right now. Threatened buildings come
 * first, then the preferred kind, then whichever has the enemy closest. Without `standing`, archers go in when hostile soldiers
 * come near and are sent out again once the land is quiet. Only archers stationed here
 * (`u.station`) are ever released: soldiers the player garrisoned by hand are left alone.
 */
export function staffStrongholds(g: Game, pid: number, pool: Unit[], plan: StaffPlan): { stationed: number; wanted: number; threatened: number; released: Unit[] } {
  const v = g.s.settings.garrison.volley;
  const mine: Unit[] = [];
  for (const u of g.s.units) if (u.owner === pid && !u.dead && mansWalls(g, u.type)) mine.push(u);
  // forget postings that no longer hold (building lost, order replaced, no room)
  for (const u of mine) {
    if (!u.station) continue;
    const b = g.buildings.get(u.station);
    if (!b || b.dead || !(u.inside === b.id || (u.order?.t === 'garrison' && u.order.id === b.id))) u.station = undefined;
  }
  const forts: { b: Building; threat: boolean; calm: boolean; near: number; want: number; have: number; posted: Unit[] }[] = [];
  for (const b of g.s.buildings) {
    if (b.owner !== pid || b.dead || b.progress < 1 || !volleyCapable(g, b)) continue;
    const cap = garrisonCapacity(g, b), range = BUILDINGS[b.type].attack!.range;
    let threat = false, calm = true, near = 1e9;
    g.forNear(b.x + b.w / 2, b.y + b.h / 2, range + 14, (t) => {
      if (t.owner < 0 || t.dead || t.inside || !g.hostile(pid, t.owner) || !UNITS[t.type].military || (plan.sees && !plan.sees(t))) return;
      const d = distRect(t.x, t.y, b);
      if (d < near) near = d;
      if (d <= range + 6) threat = true;
      if (d <= range + 12) calm = false;
    });
    const steps = archerSteps(v, cap);
    let want = steps[0] ?? 0;
    for (let i = 0; i < steps.length; i++) if (v.thresholds[i] <= plan.target + 1e-9) want = steps[i];
    const posted = mine.filter((u) => u.station === b.id);
    let have = posted.filter((u) => !u.inside).length;
    for (const id of b.garrison) { const u = g.units.get(id); if (u && !u.dead && mansWalls(g, u.type)) have++; }
    forts.push({ b, threat, calm, near, want: Math.min(want, cap), have, posted });
  }
  const released: Unit[] = [];
  const out = (f: (typeof forts)[number], u: Unit) => {
    if (u.inside) releaseUnit(g, f.b, u, false); else { u.order = null; u.path = null; }
    u.station = undefined; f.have--; released.push(u);
  };
  for (const f of forts) {
    const held = (f.b.staffHold ?? 0) > g.s.time;
    if (held || (!plan.standing && f.calm)) { for (const u of f.posted) out(f, u); f.posted = []; continue; }
    // more inside than the plan asks for (the target was lowered): send the surplus back
    for (let i = f.posted.length - 1; i >= 0 && f.have > f.want; i--) { out(f, f.posted[i]); f.posted.splice(i, 1); }
  }
  let stationed = 0, wanted = 0, threatened = 0;
  for (const f of forts) { stationed += f.posted.length; if (f.threat) threatened++; }
  let budget = Math.floor(mine.length * plan.maxShare + 1e-9) - stationed;
  const free = pool.filter((u) => !u.dead && !u.inside && !u.station && mansWalls(g, u.type));
  const active = forts.filter((f) => (plan.standing || f.threat) && !((f.b.staffHold ?? 0) > g.s.time));
  active.sort((p, q) => Number(q.threat) - Number(p.threat) || Number(q.b.type === plan.prefer) - Number(p.b.type === plan.prefer) || (p.threat ? p.near - q.near : 0) || q.want - q.have - (p.want - p.have) || p.b.id - q.b.id);
  for (const f of active) {
    wanted += f.want;
    const walking = f.posted.filter((u) => !u.inside).length;
    let n = Math.min(f.want - f.have, garrisonCapacity(g, f.b) - f.b.garrison.length - walking, budget);
    if (n <= 0 || !free.length) continue;
    const near = free.map((u) => ({ u, d: distRect(u.x, u.y, f.b) })).filter((x) => x.d <= STAFF_WALK).sort((p, q) => p.d - q.d || p.u.id - q.u.id);
    for (const { u } of near) {
      if (n <= 0) break;
      give(g, u, { t: 'garrison', id: f.b.id });
      u.station = f.b.id;
      free.splice(free.indexOf(u), 1);
      n--; budget--; stationed++;
    }
  }
  return { stationed, wanted, threatened, released };
}

/** Assign one villager to the first damaged building that passes `want`. */
export function repairOne(g: Game, c: Base, want: (b: Building) => boolean): boolean {
  for (const b of g.s.buildings) {
    if (b.owner !== c.p.id || b.progress < 1 || BUILDINGS[b.type].wall || !want(b)) continue;
    if (b.hp >= buildingMaxHp(g, b) * 0.7 || g.s.time - b.lastHit < 10) continue;
    if (g.s.units.some((v) => v.owner === c.p.id && v.order?.t === 'repair' && v.order.id === b.id)) continue;
    const v = nearestVillager(c, b.x, b.y, 1)[0];
    if (v) { give(g, v, { t: 'repair', id: b.id }); return true; }
  }
  return false;
}

function economy(g: Game, c: Ctx) {
  const { p, d, pers, st, vils } = c;
  const tcs = (c.B.townCenter ?? []).filter((b) => b.progress >= 1);
  const vilTarget = Math.round(d.vilTarget[p.age] * pers.vilMult);
  let queued = 0;
  for (const tc of tcs) queued += tc.queue.filter((q) => q.id === 'villager').length;
  // save for the next age once the workforce is nearly complete
  const wantAge = p.age < 2 && vils.length + queued >= vilTarget * 0.85;
  const next = AGES[p.age + 1];
  const aging = g.s.buildings.some((b) => b.owner === p.id && b.queue.some((q) => q.kind === 'age'));
  if (wantAge && !aging && tcs.length) {
    if (ageUp(g, tcs[0]) === '') log(st, g, 'advancing to the next age');
    else { c.reserve.food = next.cost.food ?? 0; c.reserve.gold = next.cost.gold ?? 0; }
  }
  // villagers come first: they never wait for the age-up savings, and a Town Center that has
  // nothing to do holds back the food for its next villager so soldiers cannot take it
  for (const tc of tcs) {
    if (tc.queue.length >= 2 || vils.length + queued >= vilTarget) continue;
    if (!d.boom && wantAge && p.res.food < (next.cost.food ?? 0) + 50) continue;
    if (train(g, tc, 'villager') === '') queued++;
    else if (!tc.queue.length) c.reserve.food += UNITS.villager.cost.food ?? 0;
  }

  // desired split of the workforce, leaning towards whatever is short
  const w: Record<Res, number> = p.age === 0 ? { food: 0.6, wood: 0.36, gold: 0.04, stone: 0 } : p.age === 1 ? { food: 0.46, wood: 0.34, gold: 0.17, stone: 0.03 } : { food: 0.38, wood: 0.3, gold: 0.22, stone: 0.1 };
  if (p.age === 0 && p.res.gold >= 140) w.gold = 0;
  if (wantAge && next) for (const r of ['food', 'gold'] as Res[]) if (p.res[r] < (next.cost[r] ?? 0)) w[r] += 0.15;
  for (const r of Object.keys(w) as Res[]) if (w[r] > 0) w[r] *= Math.min(2, Math.max(0.25, 450 / (Math.max(0, p.res[r] - c.reserve[r]) + 150)));
  allocate(g, c, w, st, 12, Math.max(2, Math.round(vils.length * 0.06)));
  // sell big surpluses for gold when a market exists
  if ((c.B.market ?? []).some((b) => b.progress >= 1) && p.res.gold < 500) {
    for (const r of ['food', 'wood', 'stone'] as Res[]) if (p.res[r] > 1400) { marketTrade(g, p.id, r, false); break; }
  }
}

function construction(g: Game, c: Ctx) {
  const { p, pers, vils, home, st, d } = c;
  const walls = staffFoundations(g, c);
  if (c.pending.filter((b) => !BUILDINGS[b.type].wall && b.type !== 'farm').length >= 2) return;

  const have = (t: string) => (c.B[t] ?? []).length;
  const toCentre = Math.atan2(H / 2 - home.y, W / 2 - home.x);
  const front = { x: home.x + Math.cos(toCentre) * 9, y: home.y + Math.sin(toCentre) * 9 };
  const tryBuild = (type: string, count: number, at = home, rMin = 5, rMax = 20, n = 1): boolean => {
    if (have(type) >= count || BUILDINGS[type].age > p.age) return false;
    return !!build(g, c, type, at.x, at.y, rMin, rMax, nearestVillager(c, at.x, at.y, n));
  };
  const war = g.s.settings.aiAggression > 0;
  if (vils.length >= 8 && tryBuild('barracks', 1)) return;
  if (p.age >= 1) {
    if (tryBuild('archeryRange', 1) || tryBuild('stable', 1) || tryBuild('blacksmith', 1) || tryBuild('mill', 1, home, 4, 14)) return;
    if (tryBuild('watchtower', pers.towers, front, 2, 12)) return;
    if ((pers.techWeight >= 1 || p.age >= 2) && tryBuild('market', 1)) return;
  }
  if (p.age >= 2) {
    // expansion: a new Town Center beside distant gold
    // (an expansionist settles new land even with its workforce complete: that is its way of growing)
    const wantTC = have('townCenter') < 1 + pers.extraTCs + d.extraTCs && vils.length >= 24 && (pers.extraTCs >= 2 || vils.length < Math.round(d.vilTarget[2] * pers.vilMult) - 6);
    // save up for it: soldiers wait, the next settlement trains villagers for good
    if (wantTC && !can(g, c, BUILDINGS.townCenter.cost)) { c.reserve.wood += BUILDINGS.townCenter.cost.wood ?? 0; c.reserve.stone += BUILDINGS.townCenter.cost.stone ?? 0; }
    if (wantTC && can(g, c, BUILDINGS.townCenter.cost)) {
      const a = g.rand() * 6.283, r = 30 + g.rand() * 25;
      const n = findNodeNear(g, home.x + Math.cos(a) * r, home.y + Math.sin(a) * r, ['gold', 'stone'], 30);
      if (n && !(c.B.townCenter ?? []).some((b) => distRect(n.x, n.y, b) < 22) && !g.s.buildings.some((b) => b.owner !== p.id && b.type === 'townCenter' && distRect(n.x, n.y, b) < 28)) {
        if (build(g, c, 'townCenter', n.x, n.y, 4, 9, nearestVillager(c, home.x, home.y, 4))) { log(st, g, 'expanding to a new settlement'); return; }
      }
    }
    if (tryBuild('castle', pers.castles, front, 3, 16, 4)) return;
    if (tryBuild('monastery', 1) || (war && tryBuild('siegeWorkshop', 1))) return;
    if (tryBuild('fortress', pers.fortresses, front, 6, 22, 3)) return;
  }
  // more production while every barracks, range and stable is busy and there is spare income
  if (p.age >= 1 && moreProduction(g, c)) return;
  if (p.res.wood > 250 && tryBuild('house', Math.min(6, Math.floor(vils.length / 6)), home, 5, 16)) return;

  // defensive personalities ring the town with a wall (gates on all four sides)
  if (pers.walls && p.age >= 1 && !st.wallDone && walls.length < 8 && d.think <= 2.5) {
    layWallRing(g, c, st, p.age >= 2 && p.res.stone > 500);
    if (st.wallDone) log(st, g, 'town wall laid out');
  }
}

const PROD = ['barracks', 'archeryRange', 'stable'];
function moreProduction(g: Game, c: Ctx): boolean {
  const { p, d } = c;
  const prod = PROD.flatMap((t) => c.B[t] ?? []);
  if (prod.length >= d.prod || prod.some((b) => b.progress < 1 || b.queue.length === 0)) return false;
  const spare = (r: Res) => p.res[r] - c.reserve[r];
  if (spare('wood') < 260 || spare('food') + spare('gold') < 250) return false;
  const type = PROD.filter((t) => BUILDINGS[t].age <= p.age).sort((a, z) => (c.B[a]?.length ?? 0) - (c.B[z]?.length ?? 0))[0];
  const at = prod[0] ? { x: prod[0].x + 1, y: prod[0].y + 1 } : c.home;
  return !!build(g, c, type, at.x, at.y, 3, 16, nearestVillager(c, at.x, at.y, 2));
}

function researchTechs(g: Game, c: Ctx) {
  const { p, pers } = c;
  if (g.rand() > pers.techWeight) return;
  for (const b of g.s.buildings) {
    if (b.owner !== p.id || b.progress < 1 || b.queue.length) continue;
    for (const id of Object.keys(TECHS)) {
      if (TECHS[id].building !== b.type || techProblem(g, p.id, id)) continue;
      const cost = techCost(g, p.id, id);
      const padded: Partial<Record<Res, number>> = {};
      for (const k of Object.keys(cost) as Res[]) padded[k] = cost[k] + 120;
      if (!can(g, c, padded)) continue;
      if (research(g, b, id) === '') { log(c.st, g, `research ${TECHS[id].name}`); return; }
    }
  }
}

function pickUnit(g: Game, c: Ctx, b: Building, enemyMix: Record<string, number>): string | null {
  const opts = (BUILDINGS[b.type].trains ?? []).filter((t) => t !== 'villager' && t !== 'scout' && trainProblem(g, c.p.id, b.type, t) === '');
  if (!opts.length) return null;
  const n = c.army.length + c.garrisoned.length;
  const count = (t: string) => c.army.filter((u) => u.type === t).length;
  if (b.type === 'siegeWorkshop') {
    if (count('ram') < Math.min(4, 1 + n / 14)) return 'ram';
    if (count('catapult') < Math.min(4, n / 16)) return 'catapult';
    return null;
  }
  if (b.type === 'monastery') return count('monk') < Math.min(4, n / 12) ? 'monk' : null;
  if (b.type === 'barracks') {
    const spear = opts.find((t) => UNITS[t].tags.includes('spear'));
    const sword = opts.filter((t) => !UNITS[t].tags.includes('spear')).sort((a, z) => UNITS[z].age - UNITS[a].age)[0];
    let spearShare = 0.3;
    if (c.d.counters && (enemyMix.cavalry ?? 0) > 0.35) spearShare = 0.6;
    return spear && g.rand() < spearShare ? spear : sword ?? spear ?? null;
  }
  // newest unit of the building
  return opts.sort((a, z) => UNITS[z].age - UNITS[a].age || (UNITS[z].cost.gold ?? 0) - (UNITS[a].cost.gold ?? 0))[0];
}

function military(g: Game, c: Ctx, underAttack: boolean) {
  const { p, d, pers, vils } = c;
  const s = g.s.settings;
  let target = d.maxArmy * pers.armyMult * (p.age === 0 ? 0.12 : p.age === 1 ? 0.45 : 1);
  if (s.aiAggression <= 0) target = Math.min(target, 6);
  const vilTarget = d.vilTarget[p.age] * pers.vilMult;
  if (!underAttack && vils.length < vilTarget * 0.55) return;
  let size = c.army.length + c.garrisoned.length;
  // a rushing personality fields its first soldiers in the Dark Age, before saving for the next age
  const rush = p.age === 0 ? Math.round(pers.rush * d.attackSizeMult) : 0;
  if (rush > 0 && s.aiAggression > 0) target = Math.max(target, rush);
  // look at what the enemy fields so we can counter it
  const mix: Record<string, number> = {};
  if (d.counters && c.st.targetPlayer >= 0) {
    let n = 0;
    for (const u of g.s.units) if (u.owner === c.st.targetPlayer && UNITS[u.type].military) { mix[UNITS[u.type].cls] = (mix[UNITS[u.type].cls] ?? 0) + 1; n++; }
    for (const k of Object.keys(mix)) mix[k] /= Math.max(1, n);
  }
  const weights: Record<string, number> = { barracks: 1, archeryRange: (mix.infantry ?? 0) > 0.5 ? 1.4 : 0.9, stable: (mix.archer ?? 0) > 0.35 ? 1.5 : 0.8, castle: 1.2, siegeWorkshop: 1, monastery: 1 };
  if (CIVS[p.civ].unique === 'longbowman') weights.archeryRange += 0.3;
  if (CIVS[p.civ].unique === 'royalKnight') weights.stable += 0.4;
  for (const b of g.s.buildings) {
    if (b.owner !== p.id || b.progress < 1 || !BUILDINGS[b.type].trains || b.type === 'townCenter') continue;
    for (const q of b.queue) if (q.kind === 'unit') size++;
    if (b.rallyX < 0) { b.rallyX = c.rally.x + g.randInt(-2, 2); b.rallyY = c.rally.y + g.randInt(-2, 2); }
    if (b.queue.length >= 2 || size >= target) continue;
    if (g.rand() > (weights[b.type] ?? 1) * 0.7) continue;
    const t = pickUnit(g, c, b, mix);
    if (!t || !(size < rush ? g.canAfford(p, UNITS[t].cost) : can(g, c, UNITS[t].cost))) continue;
    if (train(g, b, t) === '') size++;
  }
}

function tactics(g: Game, c: Ctx): boolean {
  const { p, st, d, pers, army, home, rally } = c;
  const s = g.s;
  const set = s.settings;
  const tcs = c.B.townCenter ?? [];
  // ---- threats near our settlements ----
  const th = threatsNear(g, p.id, tcs, home);
  const tn = th.n, tx = th.x, ty = th.y;
  const threatened = tn > 0;
  // archers man the castles and fortresses while an enemy is near, and come out again afterwards
  if (d.staffTarget > 0) staffStrongholds(g, p.id, army.filter((u) => !u.retreating), { target: d.staffTarget, prefer: 'castle', maxShare: pers.archerShare, standing: false });
  if (threatened) {
    const recall = st.mode === 'attack' && tn >= 4 && d.think <= 2.5;
    if (st.mode !== 'attack' || recall) {
      if (st.mode !== 'defend') log(st, g, `defending against ${tn} attackers`);
      st.mode = 'defend';
      const ids = army.filter((u) => !u.target && !u.retreating && !u.station && (recall || Math.hypot(u.x - home.x, u.y - home.y) < 45) && !(u.order?.t === 'amove' && Math.hypot(u.order.gx - tx, u.order.gy - ty) < 6)).map((u) => u.id);
      if (ids.length) orderMove(g, ids, tx, ty, false, true);
    }
    if (d.shelters && tn >= 3) { st.sheltering = true; shelterVillagers(g, c, tx, ty); }
  } else {
    if (st.sheltering) { st.sheltering = false; unshelterVillagers(g, p.id); }
    if (st.mode === 'defend') st.mode = 'build';
  }

  const enemies = s.players.filter((q) => q.alive && g.hostile(p.id, q.id));
  const field = army.filter((u) => !u.retreating);
  const aggr = set.aiAggression;

  if (st.mode === 'build' && !threatened) {
    // keep the army gathered at the rally point
    const stray = field.filter((u) => !u.order && !u.target && Math.hypot(u.x - rally.x, u.y - rally.y) > 12).map((u) => u.id);
    if (stray.length) orderMove(g, stray, rally.x, rally.y, false, true);
    const need = Math.min(d.maxArmy * pers.armyMult * 0.8, Math.round(pers.attackSize * d.attackSizeMult + Math.floor(s.time / 600) * 3));
    const helping = st.helpUntil > s.time;
    if (!set.dev.noAiAttacks && aggr > 0 && enemies.length && (helping || (s.time >= pers.firstAttack / aggr && s.time >= st.attackAt && field.length >= need))) {
      let target = enemies[0];
      if (helping && enemies.some((e) => e.id === st.targetPlayer)) target = enemies.find((e) => e.id === st.targetPlayer)!;
      else if (d.target === 'random') target = enemies[g.randInt(0, enemies.length - 1)];
      else if (d.target === 'nearest') target = enemies.slice().sort((a, b) => Math.hypot(a.startX - home.x, a.startY - home.y) - Math.hypot(b.startX - home.x, b.startY - home.y))[0];
      else target = enemies.slice().sort((a, b) => militaryStrength(g, a.id) - militaryStrength(g, b.id))[0];
      st.targetPlayer = target.id; st.mode = 'attack'; st.attackStartSize = field.length; st.march = undefined;
      log(st, g, `attacking ${target.name} with ${field.length} soldiers`);
      if (target.id === 0) { /* the player finds out when the army arrives */ }
    }
  }

  if (st.mode === 'attack') {
    const tp = s.players[st.targetPlayer];
    if (!tp || !tp.alive || !g.hostile(p.id, tp.id) || set.dev.noAiAttacks) { st.mode = 'build'; st.march = null; st.attackAt = s.time + 30; return threatened; }
    // soldiers waiting at the rally point are reserves; everyone else is the army in the field
    const reserves = field.filter((u) => !u.target && Math.hypot(u.x - rally.x, u.y - rally.y) <= 14 && u.order?.t !== 'amove');
    const resSet = new Set(reserves);
    const front = st.march === undefined ? field : field.filter((u) => !resSet.has(u));
    const main = mainBody(front);
    // judging the odds on the spot: Hard and above always, and any raider (it attacks early and small)
    const losing = (d.counters || pers.raid) && d.retreats && main.units.length >= 4 && localOdds(g, p.id, main.x, main.y, main.units) < 0.6;
    if (field.length < Math.max(3, st.attackStartSize * d.regroup) || losing || (!front.length && st.march !== undefined)) {
      st.mode = 'retreat'; st.march = null; st.attackAt = s.time + pers.attackCooldown / Math.max(0.3, aggr);
      log(st, g, losing ? 'outmatched — falling back' : 'attack broken off — regrouping');
      orderMove(g, field.map((u) => u.id), rally.x, rally.y);
      return threatened;
    }
    // reinforcements gather at the rally point and join in groups, never one by one
    if (st.march !== undefined && reserves.length >= Math.max(5, Math.round(main.units.length * 0.25)) && main.units.length) {
      orderMove(g, reserves.map((u) => u.id), main.x, main.y, false, true);
      log(st, g, `sending ${reserves.length} reinforcements`);
    }
    // nearest enemy building (Town Centers first), then mop up units
    let best: { x: number; y: number } | null = null, bd = 1e9;
    for (const b of s.buildings) {
      if (b.owner !== tp.id) continue;
      const dd = distRect(main.x, main.y, b) * (BUILDINGS[b.type].wall ? 3 : b.type === 'townCenter' ? 0.7 : 1);
      if (dd < bd) { bd = dd; best = { x: b.x + b.w / 2, y: b.y + b.h / 2 }; }
    }
    if (!best) for (const u of s.units) if (u.owner === tp.id && !u.dead && !u.inside) { const dd = Math.hypot(u.x - main.x, u.y - main.y); if (dd < bd) { bd = dd; best = { x: u.x, y: u.y }; } }
    // a small raiding party goes for the workers out of reach of the towers, not for the Town Center
    if (pers.raid && front.length < RAID_MAX) best = raidTarget(g, tp.id, main.x, main.y) ?? best;
    if (best) {
      // march first to a staging point outside the enemy town and wait for the slow ones
      if (st.march === undefined || (st.march === null && Math.hypot(best.x - main.x, best.y - main.y) > 30 && !main.units.some((u) => u.target))) {
        const dx = best.x - main.x, dy = best.y - main.y, dl = Math.hypot(dx, dy) || 1;
        const sp = g.nearestFree(best.x - (dx / dl) * 18, best.y - (dy / dl) * 18, p.id, 8) ?? { x: best.x - (dx / dl) * 18, y: best.y - (dy / dl) * 18 };
        st.march = { x: sp.x, y: sp.y, until: s.time + dl / 1.6 + 25 };
        orderMove(g, front.map((u) => u.id), sp.x, sp.y, false, true, 'line');
      }
      const m = st.march;
      if (m) {
        const there = front.filter((u) => Math.hypot(u.x - m.x, u.y - m.y) < 9).length;
        const fighting = front.some((u) => u.target);
        if (there >= front.length * 0.75 || s.time > m.until || fighting) { st.march = null; log(st, g, 'assault'); }
        else {
          const lost = front.filter((u) => !u.order && !u.target && Math.hypot(u.x - m.x, u.y - m.y) >= 9).map((u) => u.id);
          if (lost.length) orderMove(g, lost, m.x, m.y, false, true, 'line');
        }
      }
      if (!st.march) {
        const idle = front.filter((u) => !u.order && !u.target);
        if (idle.length) orderMove(g, idle.map((u) => u.id), best.x, best.y, false, true, 'line');
      }
    }
  } else if (st.mode === 'retreat') {
    if (s.time > st.attackAt - pers.attackCooldown / Math.max(0.3, aggr) + 40) st.mode = 'build';
  }
  return threatened;
}

/** Raiders (see PersonalityCfg.raid) stop raiding and attack buildings once the army in the field is this big. */
export const RAID_MAX = 15;
/**
 * Where a raiding party finds the most enemy villagers at work out of reach of their armed
 * buildings (by range plus three tiles): the busiest such villager, a little nearer ones first.
 */
export function raidTarget(g: Game, tp: number, x: number, y: number): { x: number; y: number } | null {
  const forts = g.s.buildings.filter((b) => b.owner === tp && b.progress >= 1 && BUILDINGS[b.type].attack);
  let best: { x: number; y: number } | null = null, bs = -1e9;
  for (const v of g.s.units) {
    if (v.owner !== tp || v.dead || v.inside || v.type !== 'villager') continue;
    if (forts.some((b) => distRect(v.x, v.y, b) < BUILDINGS[b.type].attack!.range + 3)) continue;
    let n = 0;
    g.forNear(v.x, v.y, 6, (w) => { if (w.owner === tp && w.type === 'villager' && !w.inside) n++; });
    const sc = n * 10 - Math.hypot(v.x - x, v.y - y) * 0.2;
    if (sc > bs) { bs = sc; best = { x: v.x, y: v.y }; }
  }
  return best;
}

/** The largest cluster of an army: soldiers within 16 tiles of its densest member's neighbourhood. */
function mainBody(field: Unit[]): { units: Unit[]; x: number; y: number } {
  if (!field.length) return { units: [], x: 0, y: 0 };
  // centroid of everyone, then of those near it, twice: drifts onto the biggest group
  let cx = 0, cy = 0;
  for (const u of field) { cx += u.x; cy += u.y; }
  cx /= field.length; cy /= field.length;
  let units = field;
  for (let k = 0; k < 3; k++) {
    let best = field[0], bn = -1;
    if (k === 0) for (let i = 0; i < field.length; i += Math.max(1, (field.length / 24) | 0)) {
      const a = field[i];
      let n = 0;
      for (const b of field) if (Math.abs(a.x - b.x) + Math.abs(a.y - b.y) < 14) n++;
      if (n > bn) { bn = n; best = a; }
    }
    if (k === 0) { cx = best.x; cy = best.y; }
    units = field.filter((u) => Math.hypot(u.x - cx, u.y - cy) < 16);
    if (!units.length) break;
    cx = 0; cy = 0;
    for (const u of units) { cx += u.x; cy += u.y; }
    cx /= units.length; cy /= units.length;
  }
  return { units, x: cx, y: cy };
}

function power(g: Game, u: Unit): number {
  const c = UNITS[u.type].cost;
  return ((c.food ?? 0) + (c.wood ?? 0) + (c.gold ?? 0) * 1.5) * (1 + u.rank) * (u.hp / Math.max(1, unitStats(g, u).maxHp));
}
/** Our strength against the hostile soldiers and strongholds around (x,y): above 1 we are stronger. */
function localOdds(g: Game, pid: number, x: number, y: number, ours: Unit[]): number {
  let mine = 0, theirs = 0;
  for (const u of ours) mine += power(g, u);
  g.forNear(x, y, 14, (u) => { if (u.owner >= 0 && !u.dead && !u.inside && g.hostile(pid, u.owner) && UNITS[u.type].military) theirs += power(g, u); });
  for (const b of g.s.buildings) if (b.progress >= 1 && g.hostile(pid, b.owner) && BUILDINGS[b.type].attack && distRect(x, y, b) < 12) theirs += 150 + 60 * b.garrison.length;
  return theirs > 0 ? mine / theirs : 99;
}

function think(g: Game, p: Player, st: AIState, d: DifficultyCfg, pers: PersonalityCfg) {
  const base = collect(g, p);
  const { vils, pending, home, tc } = base;
  for (const b of g.s.buildings) if (b.owner === p.id && b.progress >= 1 && isStronghold(b.type)) b.autoRelease = true;
  const a = Math.atan2(H / 2 - home.y, W / 2 - home.x);
  const rf = g.nearestFree(home.x + Math.cos(a) * 9, home.y + Math.sin(a) * 9, p.id, 8) ?? home;
  const reserve: Record<Res, number> = { food: 0, wood: 0, gold: 0, stone: 0 };
  const c: Ctx = {
    p, st, d, pers, vils, army: base.army, garrisoned: base.garrisoned, B: base.B, pending, home, rally: rf, reserve, counts: base.counts,
    seen: null, hunt: false, far: true, canBuild: true,
    // farms and camps are bought the moment they are needed; everything else respects the age-up savings
    afford: (cost, cat) => (cat === 'economy' ? g.canAfford(p, cost) : can(g, c, cost)),
    log: (msg) => log(st, g, msg),
  };
  p.retreatX = rf.x; p.retreatY = rf.y;

  if (!tc) {
    // the last Town Center has fallen: rebuild if we still can
    if (vils.length && !pending.some((b) => b.type === 'townCenter')) build(g, c, 'townCenter', home.x, home.y, 0, 14, vils.slice(0, 5));
    for (const b of pending) if (b.type === 'townCenter') for (const v of vils) if (!v.order) give(g, v, { t: 'build', id: b.id });
    tactics(g, c);
    return;
  }
  const threatened = tactics(g, c);
  economy(g, c);
  construction(g, c);
  military(g, c, threatened);
  if (!threatened) { researchTechs(g, c); repairOne(g, c, () => true); }
}
