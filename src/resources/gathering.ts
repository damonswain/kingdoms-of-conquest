// Villager work: gathering, drop-off, construction, repair and tree planting.
import { type Game, distRect, touching } from '../core/game';
import { W, H, N, type Unit, type Building, type Order, type Res, type ResNode } from '../core/types';
import { BUILDINGS } from '../config/buildings';
import { CIVS } from '../config/civilizations';
import { ECONOMY } from '../config/economy';
import { REGEN } from '../config/regen';
import { DIFFICULTIES } from '../config/aiDifficulty';
import { approach } from '../systems/movement';
import { buildingMaxHp, type UStats } from '../entities/stats';
import { removeNode } from '../entities/factory';
import { completeBuilding } from '../systems/buildings';

type GatherOrder = Extract<Order, { t: 'gather' }>;

function finish(u: Unit) { u.order = null; u.path = null; u.gk = -1; u.hx = u.x; u.hy = u.y; }

export function farmMax(g: Game, owner: number): number { return ECONOMY.farmFood + g.mods[owner].farmFood; }

export function gatherRate(g: Game, u: Unit, src: 'berries' | 'farm' | 'carcass' | 'wood' | 'gold' | 'stone'): number {
  const p = g.s.players[u.owner];
  const m = g.mods[u.owner], civ = CIVS[p.civ], s = g.s.settings;
  const key = src === 'berries' || src === 'carcass' ? 'food' : src;
  let r = ECONOMY.rates[src] * m.gather[key] * (civ.gather[key] ?? 1) * s.gatherSpeed;
  r *= 1 + ECONOMY.houseBonus * Math.min(ECONOMY.houseBonusMax, g.houses[u.owner] ?? 0);
  if (p.isAI) r *= (DIFFICULTIES[p.difficulty]?.ecoRate ?? 1) * s.aiResourceBonus;
  return r;
}

// ---- how many villagers are working each source ----------------------------------------
// Derived from the units' gather orders (keyed by the source's tile), rebuilt once a tick and
// kept up to date by the planners and `retarget` within the tick. Farms are not counted.
const loads = new WeakMap<Game, { tick: number; m: Map<number, number> }>();
export function sourceLoad(g: Game): Map<number, number> {
  let c = loads.get(g);
  if (!c || c.tick !== g.s.tick) {
    const m = new Map<number, number>();
    for (const u of g.s.units) {
      const o = u.order;
      if (u.dead || o?.t !== 'gather' || o.node < 0 || o.phase === 3 || (o.node > 0 && !g.nodes.has(o.node))) continue;
      const k = o.ty * W + o.tx;
      m.set(k, (m.get(k) ?? 0) + 1);
    }
    c = { tick: g.s.tick, m };
    loads.set(g, c);
  }
  return c.m;
}
/** Record that one more (d = 1) or one fewer (d = -1) villager works the source at (tx,ty). */
export function addLoad(g: Game, tx: number, ty: number, d: number) {
  const m = sourceLoad(g), k = ty * W + tx;
  m.set(k, Math.max(0, (m.get(k) ?? 0) + d));
}
/** Count a freshly given gather order. */
export function noteGather(g: Game, o: Order | null | undefined) {
  if (o?.t === 'gather' && o.node >= 0 && !g.buildings.has(o.node)) addLoad(g, o.tx, o.ty, 1);
}
const crowdOf = (type: string) => ECONOMY.crowd[type] ?? 3;
/**
 * How many tiles further a villager will walk to avoid company: each villager already on a
 * source counts as 1.5 tiles, and every one at or beyond the comfortable number 3 tiles more.
 * Gathering is not slowed by company, so the detour is kept short: throughput must not fall.
 */
export function crowdCost(n: number, type: string): number {
  const cap = crowdOf(type);
  return n * 1.5 + (n >= cap ? (n - cap + 1) * 3 : 0);
}

/**
 * Nearest harvestable tree (with a free neighbouring tile) around a point. With `spread`, the
 * villagers already on a tree count as extra distance (crowdCost), so newcomers spread out
 * over the trees close by instead of piling onto one.
 */
export function findTreeNear(g: Game, x: number, y: number, maxR: number, seen: Uint8Array | null = null, spread = false): { x: number; y: number } | null {
  const s = g.s, cx = x | 0, cy = y | 0;
  const load = spread ? sourceLoad(g) : null;
  let best: { x: number; y: number } | null = null, bs = 1e9;
  for (let r = 0; r <= maxR; r++) {
    if (best && r > bs) break;
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
      const tx = cx + dx, ty = cy + dy;
      if (tx < 1 || ty < 1 || tx >= W - 1 || ty >= H - 1) continue;
      const i = ty * W + tx;
      if (s.treeKind[i] !== 1 || (seen && !seen[i])) continue;
      if (g.blocked[i - 1] && g.blocked[i + 1] && g.blocked[i - W] && g.blocked[i + W]) continue;
      const d = Math.sqrt(dx * dx + dy * dy), n = load?.get(i) ?? 0;
      const sc = d + (n ? crowdCost(n, 'tree') : 0);
      if (sc < bs) { bs = sc; best = { x: tx, y: ty }; }
    }
    if (best && !load) return best;
  }
  return best;
}

/**
 * Where to found a lumber camp: a reachable-looking tree near (x,y) with plenty of forest
 * around it, so the camp is not built beside a lone tree that is gone in a minute. Each
 * missing tree in the 7×7 block around it counts as 0.8 tiles of extra distance.
 */
export function findForestNear(g: Game, x: number, y: number, maxR: number, seen: Uint8Array | null = null): { x: number; y: number } | null {
  const s = g.s, cx = x | 0, cy = y | 0;
  let best: { x: number; y: number } | null = null, bs = 1e9;
  for (let ty = Math.max(1, cy - maxR); ty <= Math.min(H - 2, cy + maxR); ty++) for (let tx = Math.max(1, cx - maxR); tx <= Math.min(W - 2, cx + maxR); tx++) {
    const i = ty * W + tx;
    if (s.treeKind[i] !== 1 || (seen && !seen[i])) continue;
    if (g.blocked[i - 1] && g.blocked[i + 1] && g.blocked[i - W] && g.blocked[i + W]) continue;
    const d = Math.hypot(tx - cx, ty - cy);
    if (d > maxR || d >= bs) continue;
    let n = 0;
    for (let yy = Math.max(0, ty - 3); yy <= Math.min(H - 1, ty + 3); yy++) for (let xx = Math.max(0, tx - 3); xx <= Math.min(W - 1, tx + 3); xx++) if (s.treeKind[yy * W + xx] === 1) n++;
    const sc = d + (24 - Math.min(24, n)) * 0.8;
    if (sc < bs) { bs = sc; best = { x: tx, y: ty }; }
  }
  return best;
}

/** Depleted berry bushes cannot be picked again until they have regrown to half. */
export const harvestable = (n: ResNode) => n.amount > 0 && !(n.type === 'berries' && n.regrowAt > 0);

/** Nearest harvestable node of the given types. With `spread`, crowded nodes count as further away (see findTreeNear). */
export function findNodeNear(g: Game, x: number, y: number, types: string[], maxR: number, seen: Uint8Array | null = null, spread = false): ResNode | null {
  const load = spread ? sourceLoad(g) : null;
  let best: ResNode | null = null, bd = 1e9;
  for (const n of g.s.nodes) {
    if (!harvestable(n) || !types.includes(n.type) || (seen && !seen[n.y * W + n.x])) continue;
    const d = Math.hypot(n.x - x, n.y - y);
    if (d >= maxR) continue;
    const k = load?.get(n.y * W + n.x) ?? 0;
    const sc = d + (k ? crowdCost(k, n.type) : 0);
    if (sc < bd) { bd = sc; best = n; }
  }
  return best;
}

function farmFree(g: Game, b: Building, u: Unit): boolean {
  if (!b.target || b.target === u.id) return true;
  const w = g.units.get(b.target);
  return !w || w.dead || !w.order || w.order.t !== 'gather' || w.order.node !== b.id;
}

export function findFarmNear(g: Game, u: Unit, x: number, y: number, maxR: number): Building | null {
  let best: Building | null = null, bd = maxR;
  for (const b of g.s.buildings) {
    if (b.type !== 'farm' || b.owner !== u.owner || b.progress < 1 || !farmFree(g, b, u)) continue;
    const d = distRect(x, y, b);
    if (d < bd) { bd = d; best = b; }
  }
  return best;
}

/** Nearest drop-off for a resource. `skip` (one that could not be reached) is used only as a last resort. */
export function findDropoff(g: Game, u: Unit, kind: Res, skip = 0): Building | null {
  let best: Building | null = null, bd = 1e9, last: Building | null = null;
  for (const b of g.s.buildings) {
    if (b.owner !== u.owner || b.progress < 1) continue;
    const d = BUILDINGS[b.type].drop;
    if (!d || !d.includes(kind)) continue;
    if (b.id === skip) { last = b; continue; }
    const dd = distRect(u.x, u.y, b);
    if (dd < bd) { bd = dd; best = b; }
  }
  return best ?? last;
}

const bfsMark = new Uint32Array(N), bfsQueue = new Int32Array(N);
let bfsRun = 0;
const NX = [1, -1, 0, 0, 1, 1, -1, -1], NY = [0, 0, 1, -1, 1, -1, 1, -1];

/**
 * The nearest tree or deposit of this kind that the unit can actually walk to: a flood from
 * where it stands over passable tiles, stopping at the first tile that touches a source.
 * Unlike a straight-line search it never picks trees across a river or sealed inside a forest.
 * The human's villagers only consider explored ground, and nobody treks further than
 * `range` tiles on their own (that is how villagers end up in an enemy's town).
 */
export const GATHER_RANGE = 40;
export function findReachableSource(g: Game, u: Unit, kind: Res, range = GATHER_RANGE): { tree?: { x: number; y: number }; node?: ResNode } | null {
  const s = g.s, seen = u.owner === 0 ? s.explored : null;
  const run = ++bfsRun, load = sourceLoad(g);
  // walking distance plus company (crowdCost): the flood goes on until nothing cheaper can turn up
  let best: { tree?: { x: number; y: number }; node?: ResNode } | null = null, bc = 1e9;
  const offer = (i: number, type: string, level: number, r: { tree?: { x: number; y: number }; node?: ResNode }) => {
    const n = load.get(i) ?? 0, c = level + (n ? crowdCost(n, type) : 0);
    if (c < bc) { bc = c; best = r; }
  };
  let head = 0, tail = 0, level = 0, levelEnd = 1;
  const sx = u.x | 0, sy = u.y | 0, start = sy * W + sx;
  bfsQueue[tail++] = start; bfsMark[start] = run;
  while (head < tail) {
    if (head === levelEnd) { level++; levelEnd = tail; }
    if (level >= bc) break;
    const cur = bfsQueue[head++];
    const cx = cur % W, cy = (cur / W) | 0;
    for (let d = 0; d < 8; d++) {
      const nx = cx + NX[d], ny = cy + NY[d];
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const ni = ny * W + nx;
      if (seen && !seen[ni]) continue;
      if (kind === 'wood') {
        if (s.treeKind[ni] === 1) offer(ni, 'tree', level, { tree: { x: nx, y: ny } });
      } else if (g.tileNode[ni]) {
        const n = g.nodes.get(g.tileNode[ni]);
        if (n && n.type === kind && harvestable(n)) offer(n.y * W + n.x, n.type, level, { node: n });
      }
    }
    for (let d = 0; d < 4; d++) {
      const nx = cx + NX[d], ny = cy + NY[d];
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const ni = ny * W + nx;
      if (bfsMark[ni] === run || Math.abs(nx - sx) > range || Math.abs(ny - sy) > range || !g.passable(ni, u.owner)) continue;
      bfsMark[ni] = run; bfsQueue[tail++] = ni;
    }
  }
  return best;
}

/**
 * Regrown trees can seal a villager inside the forest it was cutting. When the ground it can
 * walk on is a small enclosed pocket, return the bordering tree nearest to (tx,ty) so it can
 * cut its way out; null when it is not boxed in by trees.
 */
export function exitTree(g: Game, u: Unit, tx: number, ty: number, maxTiles = 500): number {
  const s = g.s, run = ++bfsRun;
  let head = 0, tail = 0, best = -1, bd = 1e9;
  const start = (u.y | 0) * W + (u.x | 0);
  bfsQueue[tail++] = start; bfsMark[start] = run;
  while (head < tail) {
    if (tail > maxTiles) return -1; // open country: something other than trees is in the way
    const cur = bfsQueue[head++];
    const cx = cur % W, cy = (cur / W) | 0;
    for (let d = 0; d < 4; d++) {
      const nx = cx + NX[d], ny = cy + NY[d];
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const ni = ny * W + nx;
      if (bfsMark[ni] === run) continue;
      bfsMark[ni] = run;
      if (s.treeKind[ni] === 1) { const dd = (nx - tx) ** 2 + (ny - ty) ** 2; if (dd < bd) { bd = dd; best = ni; } }
      else if (g.passable(ni, u.owner)) bfsQueue[tail++] = ni;
    }
  }
  return best;
}

/** Build a gather order for whatever is at the given target. */
export function gatherOrderFor(g: Game, target: { node?: ResNode; farm?: Building; tree?: { x: number; y: number } }): GatherOrder | null {
  if (target.tree) return { t: 'gather', kind: 'wood', node: 0, tx: target.tree.x, ty: target.tree.y, phase: 0, drop: 0 };
  if (target.farm) return { t: 'gather', kind: 'food', node: target.farm.id, tx: target.farm.x + 1, ty: target.farm.y + 1, phase: 0, drop: 0 };
  if (target.node) {
    const n = target.node;
    const kind: Res = n.type === 'gold' ? 'gold' : n.type === 'stone' ? 'stone' : 'food';
    return { t: 'gather', kind, node: n.id, tx: n.x, ty: n.y, phase: 0, drop: 0 };
  }
  return null;
}

function sourceValid(g: Game, u: Unit, o: GatherOrder): boolean {
  if (o.node === 0) return g.s.treeKind[o.ty * W + o.tx] === 1;
  if (o.node < 0) return false;
  const n = g.nodes.get(o.node);
  if (n) return harvestable(n);
  const b = g.buildings.get(o.node);
  return !!b && !b.dead && b.type === 'farm' && b.progress >= 1 && farmFree(g, b, u);
}

/** Find a replacement for an exhausted or unreachable source. */
function retarget(g: Game, u: Unit, o: GatherOrder): boolean {
  u.path = null; u.gk = -1; o.sx = o.sy = undefined;
  // this villager no longer counts against its old source while it looks for another
  if (o.node >= 0 && !g.buildings.has(o.node)) addLoad(g, o.tx, o.ty, -1);
  if (o.kind !== 'food') {
    const r = findReachableSource(g, u, o.kind);
    if (!r) return false;
    if (r.tree) { o.node = 0; o.tx = r.tree.x; o.ty = r.tree.y; }
    else { o.node = r.node!.id; o.tx = r.node!.x; o.ty = r.node!.y; }
    addLoad(g, o.tx, o.ty, 1);
    return true;
  }
  {
    const f = findFarmNear(g, u, o.tx, o.ty, 14);
    const n = findNodeNear(g, o.tx, o.ty, ['berries', 'carcass'], 14, null, true);
    if (n && (!f || Math.hypot(n.x - o.tx, n.y - o.ty) < distRect(o.tx, o.ty, f))) { o.node = n.id; o.tx = n.x; o.ty = n.y; addLoad(g, o.tx, o.ty, 1); return true; }
    if (f) { o.node = f.id; o.tx = f.x + 1; o.ty = f.y + 1; return true; }
  }
  return false;
}

/** Villagers other than `u` working from the tile at (x,y). */
function workingAt(g: Game, u: Unit, x: number, y: number): number {
  let n = 0;
  g.forNear(x + 0.5, y + 0.5, 1.2, (w) => { if (w !== u && !w.dead && (w.x | 0) === x && (w.y | 0) === y && w.order?.t === 'gather' && w.order.phase === 1) n++; });
  return n;
}

/**
 * Arrived beside a source where someone already works from the same tile: the free tile
 * around the source with the fewest workers, nearest first; null when this one is as good.
 */
function freeSide(g: Game, u: Unit, o: GatherOrder): { x: number; y: number } | null {
  const here = workingAt(g, u, u.x | 0, u.y | 0);
  if (here === 0) return null;
  let best: { x: number; y: number } | null = null, bn = here, bd = 1e9;
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    const x = o.tx + dx, y = o.ty + dy;
    if ((dx === 0 && dy === 0) || (x === (u.x | 0) && y === (u.y | 0)) || !g.canStand(x + 0.5, y + 0.5, u.owner)) continue;
    const n = workingAt(g, u, x, y), d = Math.hypot(x + 0.5 - u.x, y + 0.5 - u.y);
    if (n < bn || (n === bn && best && d < bd)) { bn = n; bd = d; best = { x, y }; }
  }
  return best;
}

/** Too many on this source already: a less crowded one of the same kind close by, or false. */
function spreadOut(g: Game, u: Unit, o: GatherOrder): boolean {
  if (o.node < 0 || g.buildings.has(o.node)) return false;
  const load = sourceLoad(g), k = o.ty * W + o.tx;
  const type = o.node === 0 ? 'tree' : g.nodes.get(o.node)?.type ?? '';
  if ((load.get(k) ?? 0) <= crowdOf(type)) return false;
  const seen = u.owner === 0 ? g.s.explored : null;
  let tx = -1, ty = -1, node = 0;
  // counted without this villager, as the alternatives are
  addLoad(g, o.tx, o.ty, -1);
  if (o.node === 0) { const t = findTreeNear(g, u.x, u.y, 4, seen, true); if (t) { tx = t.x; ty = t.y; } }
  else { const n = findNodeNear(g, u.x, u.y, [type], 5, seen, true); if (n) { tx = n.x; ty = n.y; node = n.id; } }
  addLoad(g, o.tx, o.ty, 1);
  if (tx < 0 || (tx === o.tx && ty === o.ty)) return false;
  addLoad(g, o.tx, o.ty, -1); addLoad(g, tx, ty, 1);
  o.tx = tx; o.ty = ty; o.node = node; o.sx = o.sy = undefined; u.path = null; u.gk = -1;
  return true;
}

/** Nothing left to gather: bring home what is being carried, then stand idle where the player can see it. */
function giveUp(g: Game, u: Unit, o: GatherOrder) {
  u.path = null; u.gk = -1;
  if (u.carry > 0 && o.node !== -1) { o.phase = 2; o.drop = 0; o.node = -1; return; }
  if (u.owner === 0) g.noteOnce('out:' + o.kind, `Villagers have run out of ${o.kind === 'food' ? 'food' : o.kind === 'wood' ? 'trees' : o.kind} nearby and are standing idle.`, 'bad', u.x, u.y);
  finish(u);
}

export function doGather(g: Game, u: Unit, o: GatherOrder, dt: number, st: UStats) {
  const p = g.s.players[u.owner];
  const cap = ECONOMY.carry + g.mods[u.owner].carry;
  const step = st.speed * dt;
  if (u.carryKind !== o.kind) { u.carry = 0; u.carryKind = o.kind; }

  if (o.phase === 0) {
    if (u.carry >= cap) { o.phase = 2; o.drop = 0; u.path = null; return; }
    if (!sourceValid(g, u, o)) {
      if (!retarget(g, u, o)) giveUp(g, u, o);
      return;
    }
    const farm = o.node > 0 ? g.buildings.get(o.node) : undefined;
    if (farm) {
      farm.target = u.id;
      const cx = farm.x + 1.5, cy = farm.y + 1.5;
      if (Math.hypot(u.x - cx, u.y - cy) <= 1.2) { o.phase = 1; u.path = null; }
      else if (approach(g, u, farm.x + 1, farm.y + 1, farm.x + 1, farm.y + 1, 0, step, cx, cy) && Math.hypot(u.x - cx, u.y - cy) > 2.2) finish(u);
      return;
    }
    // "next to it" is exactly the pathfinder's goal (any tile touching the source), so a villager
    // that arrives off-centre starts work instead of being told it has arrived but is too far away
    const near = Math.abs((u.x | 0) - o.tx) <= 1 && Math.abs((u.y | 0) - o.ty) <= 1;
    if (o.sx !== undefined && o.sy !== undefined) {
      // walking round to a free side of the source; if it cannot be reached, work from here
      if ((u.x | 0) !== o.sx || (u.y | 0) !== o.sy) {
        if (!approach(g, u, o.sx, o.sy, o.sx, o.sy, 0, step)) return;
        o.miss = (o.miss ?? 0) + 1; u.path = null; u.gk = -1;
      }
      o.sx = o.sy = undefined;
      if (!near) return;
    }
    if (near) {
      if (spreadOut(g, u, o)) return;
      const side = (o.miss ?? 0) < 2 ? freeSide(g, u, o) : null;
      if (side) { o.sx = side.x; o.sy = side.y; u.path = null; u.gk = -1; return; }
      o.phase = 1; o.miss = 0; u.path = null; if (o.tx + 0.5 !== u.x) u.face = o.tx + 0.5 > u.x ? 1 : -1;
    }
    else if (approach(g, u, o.tx, o.ty, o.tx, o.ty, 1, step)) {
      // could not get next to it: walk to the nearest source that can be reached instead
      o.miss = (o.miss ?? 0) + 1;
      if (o.miss > 6 || !retarget(g, u, o)) giveUp(g, u, o);
    }
    return;
  }

  if (o.phase === 1) {
    if (!sourceValid(g, u, o)) { o.phase = 0; return; }
    let amt: number;
    if (o.node === 0) {
      const i = o.ty * W + o.tx;
      amt = Math.min(gatherRate(g, u, 'wood') * dt, g.s.treeWood[i], cap - u.carry);
      const left = g.s.treeWood[i] - amt;
      if (left <= 0.01) fellTree(g, i); else g.s.treeWood[i] = left;
    } else {
      const n = g.nodes.get(o.node);
      if (n) {
        amt = Math.min(gatherRate(g, u, n.type as 'gold') * dt, n.amount, cap - u.carry);
        n.amount -= amt;
        if (n.amount <= 0.001) {
          if (n.type === 'berries') { n.amount = 0; const sp = g.s.settings.regen.berries; n.regrowAt = sp > 0 ? g.s.time + REGEN.berryDelay / sp : 1e12; g.dirty.push(n.y * W + n.x); }
          else removeNode(g, n);
        }
      } else {
        const b = g.buildings.get(o.node)!;
        if (b.food <= 0) {
          const cost = g.s.settings.freeReseed ? 0 : ECONOMY.farmReseedCost;
          if (p.res.wood >= cost) { g.pay(p, { wood: cost }); b.food = farmMax(g, b.owner); }
          else { if (u.owner === 0) g.note('Not enough wood to reseed farms.', 'bad'); return; }
        }
        amt = Math.min(gatherRate(g, u, 'farm') * dt, b.food, cap - u.carry);
        b.food -= amt;
      }
    }
    u.carry += amt;
    if (u.carry >= cap - 1e-6) { o.phase = 2; o.drop = 0; u.path = null; }
    return;
  }

  if (o.phase === 3) {
    // boxed in by regrown trees: fell the one in the way, then carry on to the drop-off
    const i = o.cut ?? -1;
    if (i < 0 || g.s.treeKind[i] !== 1) { o.phase = 2; o.drop = 0; o.cut = undefined; u.path = null; u.gk = -1; return; }
    const cx = i % W, cy = (i / W) | 0;
    if (Math.abs((u.x | 0) - cx) <= 1 && Math.abs((u.y | 0) - cy) <= 1) {
      u.path = null;
      if (cx + 0.5 !== u.x) u.face = cx + 0.5 > u.x ? 1 : -1;
      // hacked down in a few seconds rather than harvested; a wood gatherer keeps what it can carry
      const amt = Math.min(Math.max(gatherRate(g, u, 'wood'), ECONOMY.treeWood / 4) * dt, g.s.treeWood[i]);
      if (o.kind === 'wood') u.carry = Math.min(cap, u.carry + amt);
      const left = g.s.treeWood[i] - amt;
      if (left <= 0.01) fellTree(g, i); else g.s.treeWood[i] = left;
    } else if (approach(g, u, cx, cy, cx, cy, 1, step)) { o.phase = 2; o.drop = 0; o.cut = undefined; u.path = null; u.gk = -1; }
    return;
  }

  // phase 2: carry the load to the nearest drop-off
  let b = o.drop ? g.buildings.get(o.drop) : undefined;
  if (!b || b.dead || b.progress < 1) {
    b = findDropoff(g, u, o.kind, o.bad) ?? undefined;
    if (!b) {
      if (u.owner === 0) g.noteOnce('nodrop', 'Villagers have nowhere to deliver resources. Build a Town Center or a camp.', 'bad', u.x, u.y);
      finish(u); return;
    }
    o.drop = b.id; u.path = null; u.gk = -1;
  }
  if (touching(u, b) || distRect(u.x, u.y, b) <= 1.3) {
    g.gain(p, o.kind, u.carry);
    u.carry = 0; o.phase = 0; o.miss = 0; o.bad = 0; u.path = null; u.gk = -1;
    // the old source ran out on the way: look again, something may have regrown or been uncovered
    if (o.node === -1 && !retarget(g, u, o)) giveUp(g, u, o);
  } else if (approach(g, u, b.x, b.y, b.x + b.w - 1, b.y + b.h - 1, 1, step)) {
    // could not get there: try another drop-off, and only stop after repeated failures
    o.miss = (o.miss ?? 0) + 1; u.path = null; u.gk = -1; u.fail = 0;
    const cut = exitTree(g, u, b.x + b.w / 2, b.y + b.h / 2);
    if (cut >= 0) { o.phase = 3; o.cut = cut; o.miss = 0; return; }
    o.bad = b.id; o.drop = 0;
    if (o.miss > 6) finish(u);
  }
}

/** A tree has been cut down: leave a stump that regrows after 5-10 game minutes. */
export function fellTree(g: Game, i: number) {
  const sp = g.s.settings.regen.trees;
  g.setTree(i, 2, 0);
  g.s.treeRegrow[i] = sp > 0 ? g.s.time + (REGEN.treeRegrowMin + g.rand() * (REGEN.treeRegrowMax - REGEN.treeRegrowMin)) / sp : 0;
  if (sp > 0) g.s.stumps.push(i);
}

/** An unfinished foundation of the unit's owner within 12 tiles, nearest first. */
function nearbyFoundation(g: Game, u: Unit): Building | null {
  let next: Building | null = null, bd = 12;
  for (const c of g.buildingsNear(u.x, u.y, 12)) {
    if (c.owner !== u.owner || c.progress >= 1 || c.dead) continue;
    const d = distRect(u.x, u.y, c);
    if (d < bd) { bd = d; next = c; }
  }
  return next;
}

/**
 * A builder's job is over (the building is finished or gone). Queued orders come first; then
 * the work it left; then, for a builder who had nothing else, the obvious use of what it built
 * (work the farm, gather by the camp or mill) or a foundation nearby that still needs hands.
 * Computer players and wall builders move straight on to the next foundation, as before.
 */
function afterBuilding(g: Game, u: Unit, b: Building | undefined) {
  finish(u);
  if (u.queue.length) return; // the unit system takes the next queued order
  const next = nearbyFoundation(g, u);
  if (next && (u.owner !== 0 || (b && BUILDINGS[b.type].wall))) { u.order = { t: 'build', id: next.id }; return; }
  if (u.resume) { u.order = u.resume; u.resume = undefined; return; }
  if (b && !b.dead) autoWork(g, u, b);
  if (!u.order && next) u.order = { t: 'build', id: next.id };
}

export function doBuild(g: Game, u: Unit, o: Extract<Order, { t: 'build' }>, dt: number, st: UStats) {
  const b = g.buildings.get(o.id);
  if (!b || b.dead || b.progress >= 1) { afterBuilding(g, u, b); return; }
  if (touching(u, b) || distRect(u.x, u.y, b) <= 1.35) {
    u.path = null;
    const cx = b.x + b.w / 2;
    if (cx !== u.x) u.face = cx > u.x ? 1 : -1;
    const cfg = BUILDINGS[b.type];
    const s = g.s.settings;
    const frac = s.dev.instantBuild ? 1 : (dt * g.mods[u.owner].buildSpeed * s.buildSpeed) / cfg.buildTime;
    const max = buildingMaxHp(g, b);
    b.progress = Math.min(1, b.progress + frac);
    b.hp = Math.min(max, b.hp + frac * max);
    if (b.progress >= 1) completeBuilding(g, b);
  } else if (approach(g, u, b.x, b.y, b.x + b.w - 1, b.y + b.h - 1, 1, st.speed * dt)) finish(u);
}

/** Repairs done: back to the work the villager left, unless orders are queued. */
function afterRepair(u: Unit) {
  finish(u);
  if (!u.queue.length && u.resume) { u.order = u.resume; u.resume = undefined; }
}

/** After finishing an economic building, start using it. */
function autoWork(g: Game, u: Unit, b: Building) {
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
  let o: Order | null = null;
  if (b.type === 'farm') o = gatherOrderFor(g, { farm: b });
  else if (b.type === 'lumberCamp') { const t = findTreeNear(g, cx, cy, 12, null, true); if (t) o = gatherOrderFor(g, { tree: t }); }
  else if (b.type === 'miningCamp') { const n = findNodeNear(g, cx, cy, ['gold', 'stone'], 10, null, true); if (n) o = gatherOrderFor(g, { node: n }); }
  else if (b.type === 'mill') { const n = findNodeNear(g, cx, cy, ['berries'], 10, null, true); if (n) o = gatherOrderFor(g, { node: n }); }
  if (o) { u.order = o; noteGather(g, o); }
}

export function doRepair(g: Game, u: Unit, o: Extract<Order, { t: 'repair' }>, dt: number, st: UStats) {
  const b = g.buildings.get(o.id);
  if (!b || b.dead) { afterRepair(u); return; }
  if (b.progress < 1) { u.order = { t: 'build', id: b.id }; return; }
  const max = buildingMaxHp(g, b);
  if (b.hp >= max) { afterRepair(u); return; }
  if (touching(u, b) || distRect(u.x, u.y, b) <= 1.35) {
    u.path = null;
    const cfg = BUILDINGS[b.type];
    const p = g.s.players[u.owner];
    const amt = Math.min(max - b.hp, ECONOMY.repairRate * dt * g.mods[u.owner].buildSpeed * g.s.settings.buildSpeed);
    let main: Res = 'wood', total = 0, top = 0;
    for (const r of ['wood', 'stone', 'gold', 'food'] as Res[]) { const v = cfg.cost[r] ?? 0; total += v; if (v > top) { top = v; main = r; } }
    b.repairAcc += (amt * ECONOMY.repairCostFraction * total) / cfg.hp;
    if (b.repairAcc >= 1) {
      const c = Math.floor(b.repairAcc);
      if (p.res[main] < c) { if (u.owner === 0) g.note(`Not enough ${main} to continue repairs.`, 'bad'); finish(u); return; }
      g.pay(p, { [main]: c });
      b.repairAcc -= c;
    }
    b.hp += amt;
  } else if (approach(g, u, b.x, b.y, b.x + b.w - 1, b.y + b.h - 1, 1, st.speed * dt)) finish(u);
}

export function canPlantAt(g: Game, tx: number, ty: number): boolean {
  return g.tileBuildable(tx, ty) && g.s.treeKind[ty * W + tx] === 0 && g.map.terrain[ty * W + tx] === 0;
}

export function doPlant(g: Game, u: Unit, o: Extract<Order, { t: 'plant' }>, dt: number, st: UStats) {
  if (!canPlantAt(g, o.tx, o.ty)) { finish(u); return; }
  const near = Math.abs(u.x - (o.tx + 0.5)) <= 1.3 && Math.abs(u.y - (o.ty + 0.5)) <= 1.3;
  if (!near) { if (approach(g, u, o.tx, o.ty, o.tx, o.ty, 1, st.speed * dt)) finish(u); return; }
  o.timer += dt;
  if (o.timer < 2.5) return;
  const p = g.s.players[u.owner];
  if (p.res.wood < REGEN.plantCost) { if (u.owner === 0) g.note('Not enough wood to plant a tree.', 'bad'); finish(u); return; }
  g.pay(p, { wood: REGEN.plantCost });
  const i = o.ty * W + o.tx;
  g.setTree(i, 3, 0);
  g.s.treeRegrow[i] = g.s.time + REGEN.saplingGrow / Math.max(0.25, g.s.settings.regen.trees);
  g.s.stumps.push(i);
  finish(u);
}
