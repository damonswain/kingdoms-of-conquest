// The command API. Both the user interface and the AI issue every action through here.
import type { Game } from './game';
import { W, H, type Unit, type Building, type Order, type ResNode, type Stance, type Formation, type Cost, type QItem } from './types';
import { UNITS, unitRadius } from '../config/units';
import { BUILDINGS } from '../config/buildings';
import { AGES, TECHS, AGE_NAMES } from '../config/technologies';
import { canPlace, spawnBuilding } from '../entities/factory';
import { unitStats, buildingMaxHp, isStronghold, garrisonCapacity } from '../entities/stats';
import { bellRelease } from '../healing/garrison';
import { distRect } from './game';
import { gatherOrderFor, findTreeNear, canPlantAt } from '../resources/gathering';
import { startRetreat } from '../healing/retreat';
import { trainProblem, techProblem, techCost, trainTime, completeBuilding } from '../systems/buildings';
import { killUnit, destroyBuilding } from '../combat/combat';

export interface ClickTarget { unit?: Unit; building?: Building; node?: ResNode; tree?: { x: number; y: number } }

/**
 * Who is issuing commands right now. The player's advisors (src/automation) wrap their
 * work in asAutomation(); everything else counts as a manual order when it concerns the
 * human player's units, and manual orders always take priority over automation.
 */
export const actor = { auto: false };
export function asAutomation<T>(fn: () => T): T {
  const was = actor.auto;
  actor.auto = true;
  try { return fn(); } finally { actor.auto = was; }
}

/** A manual order to an automated unit puts it into "temporarily overridden" mode. */
export function manualTouch(g: Game, u: Unit) {
  if (actor.auto || u.owner !== 0) return;
  const A = g.s.auto;
  if (u.auto || (u.type === 'villager' && A.eco.on && A.eco.manageAll && !u.manual)) u.ovr = true;
  if (u.job) u.job = undefined;
  if (u.station) u.station = undefined;
  if (u.bell) u.bell = undefined;
}

/** Give an order to one unit. Any manual order overrides an automatic retreat. */
/** A copy of a work order that can be picked up again later: a gatherer starts from the walk to its source, or the delivery if it was carrying a load home. */
export function resumable(o: Order | null): Order | null {
  if (!o || o.t === 'garrison') return null;
  return o.t === 'gather' ? { ...o, phase: o.phase === 2 || o.phase === 3 ? 2 : 0, miss: 0, bad: 0, cut: undefined } : { ...o };
}

export function give(g: Game, u: Unit, o: Order, queue = false) {
  if (u.inside || u.dead) return;
  if (!queue || !(u.order || u.queue.length)) {
    // a villager pulled off gathering to build or repair goes back to it afterwards; any other order forgets it
    if ((o.t === 'build' || o.t === 'repair') && u.type === 'villager') { if (u.order?.t === 'gather' || u.order?.t === 'plant') u.resume = resumable(u.order) ?? undefined; }
    else u.resume = undefined;
  }
  const advisor = actor.auto && u.owner === 0;
  if (!advisor) {
    manualTouch(g, u);
    if (u.retreating) u.retreating = false;
    if (u.owner >= 0) u.noRetreat = u.hp / unitStats(g, u).maxHp < g.s.players[u.owner].retreat.thresholds[u.rank];
  }
  if (queue && (u.order || u.queue.length)) { u.queue.push(o); return; }
  u.order = o; u.queue = []; u.path = null; u.gk = -1; u.target = 0; u.los = undefined; u.fail = 0;
}

const live = (g: Game, ids: number[]) => ids.map((id) => g.units.get(id)).filter((u): u is Unit => !!u && !u.dead && !u.inside);

/**
 * Rank of a unit type in a formation, front to back: melee infantry, cavalry, ranged, support
 * (monks and anyone unarmed), siege.
 */
export function formationRole(type: string): number {
  const c = UNITS[type];
  if (c.cls === 'siege') return 4;
  if (c.cls === 'monk' || !c.military) return 3;
  if (c.range > 0) return 2;
  return c.cls === 'cavalry' ? 1 : 0;
}

/**
 * Offsets for each unit of a group in the chosen formation, facing (dx,dy). With `roles` (one
 * per unit, in the same order, ascending) every role starts a rank of its own, so melee stands in
 * front, ranged behind and siege at the back instead of being mixed along a row.
 */
export function formationSlots(n: number, f: Formation, dx: number, dy: number, roles?: number[]): { x: number; y: number }[] {
  const sp = f === 'spread' ? 2.2 : 0.95;
  const cols = f === 'line' ? Math.min(n, Math.max(4, Math.ceil(n / 2))) : f === 'column' ? Math.min(n, 3) : Math.ceil(Math.sqrt(n));
  const d = Math.hypot(dx, dy) || 1;
  const fx = dx / d, fy = dy / d, px = -fy, py = fx;
  // split into ranks: full rows, and a new row wherever the role changes
  const rowOf: number[] = [], colOf: number[] = [], rowLen: number[] = [];
  let r = 0, c = 0;
  for (let i = 0; i < n; i++) {
    if (i > 0 && (c >= cols || (roles && roles[i] !== roles[i - 1]))) { r++; c = 0; }
    rowOf.push(r); colOf.push(c); rowLen[r] = ++c;
  }
  const rows = r + 1;
  const out: { x: number; y: number }[] = [];
  for (let i = 0; i < n; i++) {
    const side = (colOf[i] - (rowLen[rowOf[i]] - 1) / 2) * sp, back = (rowOf[i] - (rows - 1) / 2) * sp;
    out.push({ x: px * side - fx * back, y: py * side - fy * back });
  }
  return out;
}

/** Share of a group that sets its marching pace: the group moves as fast as its slowest unit among the fastest three quarters. */
export const PACE_SHARE = 0.75;

/**
 * Move a group. Units take formation slots around (x,y) facing the way they travel, in ranks by
 * role. An attack-move (`attack`) also keeps the group together on the march: nobody walks
 * faster than the main body's pace (see PACE_SHARE), units that start further back go faster to
 * catch up, and units slower than the main body (a lone ram) follow at their own speed rather
 * than holding everyone back. A plain move lets everyone walk at full speed. `pace` = false turns
 * the shared pace off for an attack-move too.
 */
export function orderMove(g: Game, ids: number[], x: number, y: number, queue = false, attack = false, formation: Formation = 'box', pace = attack) {
  const us = live(g, ids);
  if (!us.length) return;
  x = Math.max(0.5, Math.min(W - 0.5, x)); y = Math.max(0.5, Math.min(H - 0.5, y));
  let cx = 0, cy = 0;
  for (const u of us) { cx += u.x; cy += u.y; }
  cx /= us.length; cy /= us.length;
  // melee to the front, ranged and support behind, siege at the back
  us.sort((a, b) => formationRole(a.type) - formationRole(b.type) || UNITS[a.type].range - UNITS[b.type].range || unitRadius(b.type) - unitRadius(a.type) || a.id - b.id);
  const slots = formationSlots(us.length, formation, x - cx, y - cy, us.map((u) => formationRole(u.type)));
  const face = Math.abs(x - cx) > 0.5 ? (x > cx ? 1 : -1) : 0;
  const pts = us.map((u, i) => {
    let sx = x + slots[i].x, sy = y + slots[i].y;
    if (us.length > 1 && !g.canStand(sx, sy, u.owner)) { const f = g.nearestFree(sx, sy, u.owner, 2); if (f) { sx = f.x; sy = f.y; } }
    if (us.length === 1 || !g.canStand(sx, sy, u.owner)) { sx = x; sy = y; }
    return { sx, sy };
  });
  const caps = pace && us.length > 1 ? groupPace(g, us, pts) : null;
  us.forEach((u, i) => {
    const { sx, sy } = pts[i];
    const o: Order = attack ? { t: 'amove', x: sx, y: sy, gx: x, gy: y } : { t: 'move', x: sx, y: sy, gx: x, gy: y };
    if (face) o.face = face;
    if (caps && caps[i] > 0 && o.t === 'amove') o.pace = caps[i];
    give(g, u, o, queue);
  });
}

/** Each unit's speed limit for marching together (0 = none). See orderMove. */
export function groupPace(g: Game, us: Unit[], pts: { sx: number; sy: number }[]): number[] {
  const speed = us.map((u) => unitStats(g, u).speed);
  const sorted = speed.slice().sort((a, b) => b - a);
  const pace = sorted[Math.max(0, Math.ceil(sorted.length * PACE_SHARE) - 1)];
  const dist = us.map((u, i) => Math.hypot(pts[i].sx - u.x, pts[i].sy - u.y));
  const ref = dist.slice().sort((a, b) => a - b)[dist.length >> 1];
  return us.map((_, i) => {
    // further back than most: hurry to arrive with the main body
    const cap = ref > 1 ? Math.max(pace, (pace * dist[i]) / ref) : pace;
    return cap < speed[i] - 1e-6 ? cap : 0;
  });
}

export function orderAttack(g: Game, ids: number[], targetId: number, queue = false) {
  for (const u of live(g, ids)) if (UNITS[u.type].attack > 0) give(g, u, { t: 'attack', id: targetId }, queue);
}

export function orderStop(g: Game, ids: number[]) {
  for (const u of live(g, ids)) { manualTouch(g, u); u.order = null; u.queue = []; u.resume = undefined; u.path = null; u.gk = -1; u.target = 0; u.retreating = false; u.hx = u.x; u.hy = u.y; }
}
export function orderHold(g: Game, ids: number[]) { orderStop(g, ids); setStance(g, ids, 'stand'); }
export function setStance(g: Game, ids: number[], s: Stance) { for (const u of live(g, ids)) if (UNITS[u.type].military) u.stance = s; }

export function orderPatrol(g: Game, ids: number[], x: number, y: number) {
  for (const u of live(g, ids)) give(g, u, { t: 'patrol', x1: x, y1: y, x2: u.x, y2: u.y, leg: 0 });
}
export function orderGuard(g: Game, ids: number[], targetId: number) {
  for (const u of live(g, ids)) if (u.id !== targetId) give(g, u, { t: 'guard', id: targetId });
}
export function orderGarrison(g: Game, ids: number[], b: Building, queue = false) {
  for (const u of live(g, ids)) give(g, u, { t: 'garrison', id: b.id }, queue);
}
/** What a bell did: how many villagers answered, how many were within reach, and how many found no room. */
export interface BellResult { called: number; near: number; noRoom: number }

/**
 * Ring a Town Center's bell: the owner's villagers within the bell's radius drop what they
 * are doing and run inside (the nearest other stronghold with room takes any overflow).
 * Each remembers its work so `allClear` can send it back. The Town Center is marked rung
 * only when somebody answers.
 */
export function ringBellInfo(g: Game, tc: Building): BellResult {
  const res: BellResult = { called: 0, near: 0, noRoom: 0 };
  if (tc.type !== 'townCenter' || tc.dead || tc.progress < 1) return res;
  const R = g.s.settings.garrison.bellRadius;
  const holds = g.s.buildings.filter((b) => b.owner === tc.owner && !b.dead && b.progress >= 1 && isStronghold(b.type) && (b === tc || distRect(tc.x + tc.w / 2, tc.y + tc.h / 2, b) <= R));
  const room = new Map<number, number>();
  for (const b of holds) room.set(b.id, garrisonCapacity(g, b) - b.garrison.length);
  const near: { u: Unit; d: number }[] = [];
  for (const u of g.s.units) {
    if (u.owner !== tc.owner || u.type !== 'villager' || u.dead || u.inside) continue;
    // someone already on the way in takes up a place
    if (u.order?.t === 'garrison' && room.has(u.order.id)) { room.set(u.order.id, room.get(u.order.id)! - 1); continue; }
    const d = distRect(u.x, u.y, tc);
    if (d <= R) near.push({ u, d });
  }
  near.sort((a, b) => a.d - b.d || a.u.id - b.u.id);
  res.near = near.length;
  for (const { u } of near) {
    let to: Building | null = (room.get(tc.id) ?? 0) > 0 ? tc : null;
    if (!to) { let bd = 1e9; for (const b of holds) if (b !== tc && (room.get(b.id) ?? 0) > 0) { const dd = distRect(u.x, u.y, b); if (dd < bd) { bd = dd; to = b; } } }
    if (!to) break;
    room.set(to.id, room.get(to.id)! - 1);
    const saved = resumable(u.order);
    // an earlier call keeps what the villager was doing before it, but this Town Center now holds it
    const old = u.bell && g.buildings.get(u.bell.tc);
    const memo = u.bell && old && !old.dead ? { ...u.bell, tc: tc.id } : { tc: tc.id, order: saved, queue: u.queue.slice(), ovr: !!u.ovr };
    give(g, u, { t: 'garrison', id: to.id });
    u.bell = memo;
    res.called++;
  }
  res.noRoom = res.near - res.called;
  if (res.called) tc.bell = true;
  g.sfx('bell', tc.x + tc.w / 2, tc.y + tc.h / 2);
  return res;
}
/** Ring a Town Center's bell (see ringBellInfo). Returns how many villagers answered. */
export function ringBell(g: Game, tc: Building): number { return ringBellInfo(g, tc).called; }

/** Sound the all clear: everyone this bell called in comes out and goes back to what they were doing. Returns how many. */
export function allClear(g: Game, tc: Building): number {
  tc.bell = undefined;
  return bellRelease(g, tc);
}

export function orderRetreat(g: Game, ids: number[]) {
  let any = false;
  for (const u of live(g, ids)) { manualTouch(g, u); u.noRetreat = false; if (startRetreat(g, u)) any = true; }
  return any;
}
export function orderPlant(g: Game, ids: number[], tx: number, ty: number, queue = false): boolean {
  if (!canPlantAt(g, tx, ty)) return false;
  const vs = live(g, ids).filter((u) => u.type === 'villager');
  if (!vs.length) return false;
  // one villager per sapling: the least busy one
  const v = vs.sort((a, b) => a.queue.length - b.queue.length || Math.hypot(a.x - tx, a.y - ty) - Math.hypot(b.x - tx, b.y - ty))[0];
  give(g, v, { t: 'plant', tx, ty, timer: 0 }, queue);
  return true;
}

/** Context-sensitive right click. Returns a short label of what happened (for feedback). */
export function smartOrder(g: Game, ids: number[], x: number, y: number, t: ClickTarget, queue = false, formation: Formation = 'box'): string {
  const us = live(g, ids);
  const movers: number[] = [];
  let label = 'move';
  for (const u of us) {
    const cfg = UNITS[u.type];
    const vil = u.type === 'villager';
    if (t.unit && t.unit !== u) {
      const v = t.unit;
      if (v.owner < 0) { if (vil) { give(g, u, { t: 'hunt', id: v.id }, queue); label = 'gather'; continue; } }
      else if (g.hostile(u.owner, v.owner)) { if (cfg.attack > 0 && !cfg.onlyBuildings) { give(g, u, { t: 'attack', id: v.id }, queue); label = 'attack'; continue; } }
      else if (cfg.cls === 'monk' && g.allied(u.owner, v.owner)) { give(g, u, { t: 'heal', id: v.id }, queue); label = 'heal'; continue; }
    } else if (t.building) {
      const b = t.building;
      if (g.hostile(u.owner, b.owner)) { if (cfg.attack > 0) { give(g, u, { t: 'attack', id: b.id }, queue); label = 'attack'; continue; } }
      else if (b.owner === u.owner || g.allied(u.owner, b.owner)) {
        if (vil && b.owner === u.owner) {
          if (b.progress < 1) { give(g, u, { t: 'build', id: b.id }, queue); label = 'build'; continue; }
          if (b.type === 'farm') { const o = gatherOrderFor(g, { farm: b }); if (o) { give(g, u, o, queue); label = 'gather'; continue; } }
          if (b.hp < buildingMaxHp(g, b) - 0.5) { give(g, u, { t: 'repair', id: b.id }, queue); label = 'build'; continue; }
        }
        if (isStronghold(b.type) && b.progress >= 1 && cfg.cls !== 'siege') { give(g, u, { t: 'garrison', id: b.id }, queue); label = 'garrison'; continue; }
      }
    } else if (t.node && vil) {
      const o = gatherOrderFor(g, { node: t.node });
      if (o) { give(g, u, o, queue); label = 'gather'; continue; }
    } else if (t.tree && vil) {
      const tr = findTreeNear(g, t.tree.x, t.tree.y, 3) ?? t.tree;
      give(g, u, { t: 'gather', kind: 'wood', node: 0, tx: tr.x, ty: tr.y, phase: 0, drop: 0 }, queue); label = 'gather'; continue;
    }
    movers.push(u.id);
  }
  if (movers.length) orderMove(g, movers, x, y, queue, false, formation);
  return label;
}

/** Place a foundation. Returns the building, or a string explaining why not. */
export function placeBuilding(g: Game, owner: number, type: string, x: number, y: number, builders: number[] = [], queue = false, free = false): Building | string {
  const cfg = BUILDINGS[type], p = g.s.players[owner];
  if (!free) {
    const rebuilding = type === 'townCenter' && !g.s.buildings.some((b) => b.owner === owner && b.type === 'townCenter');
    if (cfg.age > p.age && !rebuilding) return `Requires the ${AGE_NAMES[cfg.age]}.`;
    if (!canPlace(g, type, x, y, owner, true)) return 'Cannot build there.';
    if (!g.canAfford(p, cfg.cost)) return 'Not enough resources.';
    g.pay(p, cfg.cost);
  } else if (!canPlace(g, type, x, y, owner)) return 'Cannot build there.';
  const b = spawnBuilding(g, type, owner, x, y, false);
  if (g.s.settings.dev.instantBuild || free) { b.hp = buildingMaxHp(g, b); completeBuilding(g, b); if (free) g.s.players[owner].stats.built--; }
  else for (const u of live(g, builders)) if (u.type === 'villager') give(g, u, { t: 'build', id: b.id }, queue);
  return b;
}

export function unitCost(type: string): Cost { return UNITS[type].cost; }

export function orderRepair(g: Game, ids: number[], b: Building, queue = false): boolean {
  const vs = live(g, ids).filter((u) => u.type === 'villager');
  if (!vs.length) return false;
  for (const u of vs) give(g, u, b.progress < 1 ? { t: 'build', id: b.id } : { t: 'repair', id: b.id }, queue);
  return true;
}

export function train(g: Game, b: Building, type: string, auto = false): string {
  const p = g.s.players[b.owner];
  const prob = trainProblem(g, b.owner, b.type, type);
  if (prob) return prob;
  if (b.progress < 1) return 'Still under construction.';
  if (b.queue.length >= 30) return 'The queue is full.';
  const cost = UNITS[type].cost;
  if (!g.canAfford(p, cost)) return 'Not enough resources.';
  g.pay(p, cost);
  const q: QItem = { kind: 'unit', id: type, t: 0, total: trainTime(g, b.owner, type), cost };
  if (auto) q.auto = true;
  b.queue.push(q);
  if (b.repeat) b.repeatId = type;
  return '';
}

export function research(g: Game, b: Building, id: string): string {
  const p = g.s.players[b.owner];
  const t = TECHS[id];
  if (!t || t.building !== b.type) return 'Not researched here.';
  const prob = techProblem(g, b.owner, id);
  if (prob) return prob;
  if (b.progress < 1) return 'Still under construction.';
  const cost = techCost(g, b.owner, id);
  if (!g.canAfford(p, cost)) return 'Not enough resources.';
  g.pay(p, cost);
  b.queue.push({ kind: 'tech', id, t: 0, total: t.time, cost });
  return '';
}

export function ageUp(g: Game, b: Building): string {
  const p = g.s.players[b.owner];
  if (b.type !== 'townCenter' || b.progress < 1) return 'Advance at a Town Center.';
  if (p.age >= 2) return 'The Castle Age is the final age.';
  for (const x of g.s.buildings) if (x.owner === b.owner && x.queue.some((q) => q.kind === 'age')) return 'Already advancing.';
  const a = AGES[p.age + 1];
  if (!g.canAfford(p, a.cost)) return 'Not enough resources.';
  g.pay(p, a.cost);
  b.queue.push({ kind: 'age', id: String(p.age + 1), t: 0, total: a.time, cost: a.cost });
  return '';
}

export function cancelQueue(g: Game, b: Building, idx: number) {
  const q = b.queue[idx];
  if (!q) return;
  g.refund(g.s.players[b.owner], q.cost);
  b.queue.splice(idx, 1);
}

export function setRally(g: Game, b: Building, x: number, y: number) { b.rallyX = x; b.rallyY = y; }

/** Extra behaviour for units leaving a production building: join the automated army, the defense, or a control group. */
export function setRallyMode(b: Building, mode: Building['rallyMode'], group = 0) { b.rallyMode = mode || undefined; b.rallyGroup = mode === 'group' ? group : undefined; }

/** Keep producing the same unit for as long as it can be paid for. */
export function setRepeat(b: Building, on: boolean) {
  b.repeat = on || undefined;
  if (!on) { b.repeatId = undefined; return; }
  for (let i = b.queue.length - 1; i >= 0; i--) if (b.queue[i].kind === 'unit') { b.repeatId = b.queue[i].id; break; }
}

/** Queue `count` units across several buildings, always choosing the shortest queue. Returns how many were queued and the last problem. */
export function trainSpread(g: Game, bs: Building[], type: string, count: number): { n: number; err: string } {
  let n = 0, err = '';
  const able = bs.filter((b) => b.progress >= 1 && trainProblem(g, b.owner, b.type, type) === '');
  if (!able.length) return { n, err: bs.length ? trainProblem(g, bs[0].owner, bs[0].type, type) || 'Still under construction.' : 'No building selected.' };
  for (let i = 0; i < count; i++) {
    able.sort((a, b) => a.queue.length - b.queue.length);
    const r = train(g, able[0], type);
    if (r) { err = r; break; }
    n++;
  }
  return { n, err };
}

export function deleteEntity(g: Game, id: number) {
  const u = g.units.get(id);
  if (u && !u.dead) { killUnit(g, u, null); return; }
  const b = g.buildings.get(id);
  if (b) {
    // an unfinished foundation refunds what has not been built yet
    if (b.progress < 1) { const c = BUILDINGS[b.type].cost, p = g.s.players[b.owner]; const r: Cost = {}; for (const k of Object.keys(c) as (keyof Cost)[]) r[k] = Math.floor((c[k] ?? 0) * (1 - b.progress)); g.refund(p, r); }
    destroyBuilding(g, b, true);
  }
}
