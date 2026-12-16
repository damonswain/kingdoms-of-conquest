// Military campaign advisor: assembles the automated army, marches it as one body against
// ONE authorised enemy, fights according to the chosen strategy, pulls out when overwhelmed,
// heals in friendly strongholds and returns once reinforced. Also home of veteran protection.
import { type Game, distRect } from '../core/game';
import { W, type Unit, type Building, type Player } from '../core/types';
import { UNITS } from '../config/units';
import { BUILDINGS } from '../config/buildings';
import { orderMove, give, orderStop } from '../core/commands';
import { unitStats, isStronghold } from '../entities/stats';
import { startRetreat } from '../healing/retreat';
import { releaseUnit } from '../healing/garrison';
import { soldierFree, type PCtx } from './context';
import { STRATEGIES, emptySearch, type AutoState, type Strategy, type CampaignAuto } from './state';
import { isWalkable } from '../maps/terrain';

export const unitWorth = (g: Game, u: Unit) => {
  const c = UNITS[u.type];
  return ((c.cost.food ?? 0) + (c.cost.wood ?? 0) + (c.cost.gold ?? 0) * 1.5) * (1 + u.rank) * Math.max(0.2, u.hp / unitStats(g, u).maxHp);
};
export function centroid(us: Unit[]): { x: number; y: number } {
  let x = 0, y = 0;
  for (const u of us) { x += u.x; y += u.y; }
  return us.length ? { x: x / us.length, y: y / us.length } : { x: 0, y: 0 };
}
const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

/** Health fraction below which this soldier is pulled out of the line to heal (0 = never). */
export function protectAt(A: AutoState, u: Unit): number {
  return A.campaign.protectVets ? A.campaign.vetThresholds[u.rank] ?? 0 : 0;
}

/**
 * Veteran protection for automated soldiers: the badly hurt walk to the nearest friendly
 * stronghold with room (or the rally point), heal, and are released to rejoin their army.
 */
export function careFor(g: Game, A: AutoState, role: 'army' | 'def') {
  for (const u of g.s.units) {
    if (u.owner !== 0 || u.auto !== role || u.dead || u.manual || u.ovr) continue;
    const max = unitStats(g, u).maxHp, f = u.hp / max;
    if (u.inside) {
      if (u.job === 'heal' && f >= 0.98) { const b = g.buildings.get(u.inside); if (b) { releaseUnit(g, b, u, false); u.job = undefined; } }
      continue;
    }
    const thr = protectAt(A, u);
    if (u.job === 'heal') {
      // waiting outside (no stronghold had room): rejoin once clearly above the threshold
      if (!u.retreating && f >= Math.min(0.95, thr + 0.3)) u.job = undefined;
      else if (!u.retreating && !u.order && (g.s.tick + u.id) % 50 === 0) startRetreat(g, u);
      continue;
    }
    if (thr > 0 && f < thr && !u.retreating && UNITS[u.type].cls !== 'siege') { u.noRetreat = false; startRetreat(g, u); u.job = 'heal'; }
  }
}

/** Order units to a point unless they are already heading there or are busy fighting. */
function sendTo(g: Game, us: Unit[], x: number, y: number, attack: boolean, force = false) {
  const ids: number[] = [];
  for (const u of us) {
    if (!force && u.target) continue;
    const o = u.order;
    if (o && (o.t === 'amove' || o.t === 'move') && (o.t === 'amove') === attack && Math.hypot(o.gx - x, o.gy - y) < 3) continue;
    if (!force && o && o.t === 'attack') continue;
    if (!o && Math.hypot(u.x - x, u.y - y) < 4) continue;
    ids.push(u.id);
  }
  if (ids.length) orderMove(g, ids, x, y, false, attack, 'line');
}

const DEFENSIVE = ['watchtower', 'fortress', 'castle'];
const ECO = ['farm', 'mill', 'lumberCamp', 'miningCamp', 'market'];
function weight(s: Strategy, b: Building): number {
  const cfg = BUILDINGS[b.type];
  const wall = cfg.wall, def = DEFENSIVE.includes(b.type), tc = b.type === 'townCenter', eco = ECO.includes(b.type), mil = cfg.cat === 'mil';
  switch (s) {
    case 'economic': case 'harass': return wall ? 4 : eco ? 0.5 : b.type === 'house' ? 0.8 : tc ? 1.1 : mil ? 1.6 : def ? 2.5 : 1;
    case 'siege': return cfg.gate ? 0.7 : wall ? 0.9 : def ? 0.5 : tc ? 0.6 : mil ? 1 : 1.4;
    case 'suppression': case 'counter': return wall ? 3 : mil ? 0.5 : tc ? 1 : def ? 1.2 : 1.5;
    default: return wall ? 3 : tc ? 0.7 : mil ? 0.8 : def ? 1.1 : 1;
  }
}

/**
 * The next thing to march on: the best-scoring building of the target that the player has seen,
 * else any of their people in view, else their homeland (`search` is then true: nothing is known).
 */
export function pickObjective(g: Game, s: Strategy, tp: Player, cx: number, cy: number): { id: number; x: number; y: number; name: string; search?: boolean } {
  const fog = g.s.settings.fog && !g.s.settings.dev.revealed;
  let best: Building | null = null, bs = 1e9;
  const guards = s === 'harass' ? g.s.buildings.filter((b) => b.owner === tp.id && (DEFENSIVE.includes(b.type) || b.type === 'townCenter') && (!fog || b.seen & 1)) : [];
  for (const b of g.s.buildings) {
    if (b.owner !== tp.id || (fog && !(b.seen & 1))) continue;
    let sc = (distRect(cx, cy, b) + 4) * weight(s, b);
    if (guards.some((d) => d !== b && distRect(b.x + b.w / 2, b.y + b.h / 2, d) < 9)) sc *= 4;
    if (sc < bs) { bs = sc; best = b; }
  }
  if (best) return { id: best.id, x: best.x + best.w / 2, y: best.y + best.h / 2, name: BUILDINGS[best.type].name };
  // nothing of theirs has been seen yet: any soldier or villager in view, otherwise scout their homeland in force
  let near: Unit | null = null, nd = 1e9;
  for (const u of g.s.units) {
    if (u.owner !== tp.id || u.dead || u.inside || (fog && !g.visible[(u.y | 0) * W + (u.x | 0)])) continue;
    const d = Math.hypot(u.x - cx, u.y - cy);
    if (d < nd) { nd = d; near = u; }
  }
  if (near) return { id: 0, x: near.x, y: near.y, name: 'enemy forces' };
  return { id: 0, x: tp.startX, y: tp.startY, name: 'their homeland', search: true };
}

// ------------------------------------------------------------------ searching
/** Side of a search cell, in tiles. */
export const SEARCH_CELL = 16;
const SG = Math.ceil(W / SEARCH_CELL);
/** A cell walked through this recently is not searched again. */
const RESWEEP = 300;
/** A group that has not reached its cell gives it up (it may be out of reach): this long, plus time for the walk at a slow march. */
const GIVE_UP = 60, MARCH = 1.2;

/** Remember where the target was last seen (newest first, a few places far enough apart). */
export function noteSighting(C: CampaignAuto, x: number, y: number) {
  const S = (C.search ??= emptySearch());
  S.seen = [{ x, y }, ...S.seen.filter((p) => Math.hypot(p.x - x, p.y - y) > SEARCH_CELL)].slice(0, 4);
}

/** Land cells sampled on a 4×4 grid: how much of the cell is walkable land and how much is unexplored. */
function cellInfo(g: Game, c: number): { land: number; unexplored: number; visible: number; x: number; y: number } {
  const cx = (c % SG) * SEARCH_CELL, cy = ((c / SG) | 0) * SEARCH_CELL;
  let land = 0, unexplored = 0, visible = 0, sx = 0, sy = 0;
  const fog = g.s.settings.fog && !g.s.settings.dev.revealed;
  for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) {
    const x = cx + 2 + i * 4, y = cy + 2 + j * 4, k = y * W + x;
    if (x >= W || y >= W || !isWalkable(g.map.terrain[k])) continue;
    land++; sx += x; sy += y;
    if (fog && !g.s.explored[k]) unexplored++;
    if (!fog || g.visible[k]) visible++;
  }
  return { land, unexplored, visible, x: land ? sx / land + 0.5 : cx + SEARCH_CELL / 2, y: land ? sy / land + 0.5 : cy + SEARCH_CELL / 2 };
}

/**
 * Nothing of the target is known any more: split the army into a few groups and sweep the map
 * cell by cell — unexplored ground near their homeland and the places they were last seen
 * first, then outwards. Only what the player can see is ever used. Returns the number of groups.
 */
export function searchFor(g: Game, C: CampaignAuto, tp: Player, front: Unit[]): number {
  const S = (C.search ??= emptySearch());
  const now = g.s.time;
  if (S.swept.length !== SG * SG) S.swept = new Array(SG * SG).fill(0);
  // a cell counts as searched once someone has stood near its middle, or has crossed it when most of it is known ground
  const info = new Map<number, ReturnType<typeof cellInfo>>();
  for (const u of front) {
    const c = ((u.y / SEARCH_CELL) | 0) * SG + ((u.x / SEARCH_CELL) | 0);
    if (c < 0 || c >= S.swept.length) continue;
    let q = info.get(c);
    if (!q) info.set(c, q = cellInfo(g, c));
    if (Math.hypot(u.x - q.x, u.y - q.y) < 5 || q.unexplored <= q.land * 0.2) S.swept[c] = now;
  }
  const k = front.length >= 18 ? 3 : front.length >= 10 ? 2 : 1;
  const groups: Unit[][] = [];
  for (let i = 0; i < k; i++) groups.push([]);
  front.slice().sort((a, b) => a.id - b.id).forEach((u, i) => groups[i % k].push(u));
  S.cells.length = k; S.at.length = k;
  const origins = [{ x: tp.startX, y: tp.startY }, ...S.seen];
  for (let gi = 0; gi < k; gi++) {
    const us = groups[gi];
    let c = S.cells[gi] ?? -1;
    const done = c < 0 || S.swept[c] >= (S.at[gi] ?? 0) + 1 || now > (S.by?.[gi] ?? (S.at[gi] ?? 0) + GIVE_UP);
    if (done) {
      if (c >= 0) S.swept[c] = Math.max(S.swept[c], now); // reached or given up: either way not again soon
      const cen = centroid(us);
      const taken = S.cells.filter((x, j) => j !== gi && x >= 0);
      let best = -1, bs = 1e9;
      for (let cell = 0; cell < SG * SG; cell++) {
        const inf = cellInfo(g, cell), dark = inf.land ? inf.unexplored / inf.land : 0;
        if (inf.land < 3 || inf.visible >= inf.land) continue; // water, or in plain view already
        // someone who only brushed the edge of a cell has not searched it: go back soon while much of it is still dark
        if (S.swept[cell] && now - S.swept[cell] < (dark > 0.3 ? 60 : RESWEEP)) continue;
        if (taken.some((t) => { const o = cellInfo(g, t); return Math.hypot(o.x - inf.x, o.y - inf.y) < SEARCH_CELL * 2; })) continue;
        const d0 = Math.min(...origins.map((o) => Math.hypot(o.x - inf.x, o.y - inf.y)));
        // ground nobody has walked yet always comes before a second look, so the sweep reaches the far corners;
        // after that, what is still mostly dark, then whatever was searched longest ago
        const sc = S.swept[cell] ? 1e4 + S.swept[cell] - 3000 * dark + 4 * Math.hypot(cen.x - inf.x, cen.y - inf.y) : d0 + 0.5 * Math.hypot(cen.x - inf.x, cen.y - inf.y) - 40 * dark;
        if (sc < bs) { bs = sc; best = cell; }
      }
      if (best < 0) { // the whole map has been searched lately: start again
        for (let cell = 0; cell < S.swept.length; cell++) S.swept[cell] = 0;
        best = -1;
      }
      c = best; S.cells[gi] = c; S.at[gi] = now;
      const to = c >= 0 ? cellInfo(g, c) : cen;
      (S.by ??= [])[gi] = now + GIVE_UP + Math.hypot(cen.x - to.x, cen.y - to.y) / MARCH;
    }
    if (c < 0) continue;
    const inf = cellInfo(g, c);
    const to = g.nearestFree(inf.x, inf.y, 0, SEARCH_CELL / 2) ?? { x: inf.x, y: inf.y };
    sendTo(g, us.filter((u) => !u.target && u.order?.t !== 'attack'), to.x, to.y, true);
  }
  return k;
}
export function endSearch(C: CampaignAuto) { const S = (C.search ??= emptySearch()); S.cells = []; S.at = []; S.by = undefined; }

/** Strength of the target's forces the player can see around a point. */
function enemyNear(g: Game, tp: Player, x: number, y: number, r: number): { worth: number; units: Unit[] } {
  const fog = g.s.settings.fog && !g.s.settings.dev.revealed;
  let worth = 0;
  const units: Unit[] = [];
  g.forNear(x, y, r, (u) => {
    if (u.owner !== tp.id || Math.hypot(u.x - x, u.y - y) > r) return;
    if (fog && !g.visible[(u.y | 0) * W + (u.x | 0)]) return;
    units.push(u);
    if (UNITS[u.type].military) worth += unitWorth(g, u);
  });
  for (const b of g.buildingsNear(x, y, 9)) if (b.owner === tp.id && b.progress >= 1 && BUILDINGS[b.type].attack) worth += BUILDINGS[b.type].attack!.dmg * 28;
  return { worth, units };
}

export function rallyPoint(g: Game, c: PCtx, tp: Player | undefined): { x: number; y: number } {
  const r = c.A.army.rally;
  if (r) return r;
  const tx = tp ? tp.startX : W / 2, ty = tp ? tp.startY : W / 2;
  const a = Math.atan2(ty - c.home.y, tx - c.home.x);
  return g.nearestFree(c.home.x + Math.cos(a) * 10, c.home.y + Math.sin(a) * 10, 0, 8) ?? c.home;
}

/** Stand the army down: clear front-line duties and (optionally) walk everyone home. */
export function standDown(g: Game, c: PCtx | null, home?: { x: number; y: number }) {
  const us = g.s.units.filter((u) => u.owner === 0 && u.auto === 'army' && !u.dead);
  const ids: number[] = [];
  for (const u of us) { if (u.job === 'front') { u.job = undefined; if (soldierFree(u)) ids.push(u.id); } }
  if (!ids.length) return;
  orderStop(g, ids);
  if (home) orderMove(g, ids, home.x, home.y, false, false, 'box');
  void c;
}

export function runCampaign(g: Game, c: PCtx) {
  const { A } = c, C = A.campaign, st = A.status.campaign;
  const mine = g.s.units.filter((u) => u.owner === 0 && u.auto === 'army' && !u.dead);
  st.units = mine.length; st.need = '';
  const tp: Player | undefined = g.s.players[C.target];
  const rally = rallyPoint(g, c, tp);
  if (!tp || tp.id === 0) { st.text = 'No target selected'; st.objective = 'Choose an enemy civilization.'; return; }
  if (!tp.alive) {
    C.on = false; C.phase = 'idle'; C.note = `${tp.name} has been defeated.`;
    standDown(g, c, rally);
    g.note(`Campaign complete: ${tp.name} has been defeated.`, 'good');
    st.text = 'Campaign complete'; st.objective = C.note;
    return;
  }
  // diplomacy rules everything: no attacks on anyone who is not an enemy
  if (!g.hostile(0, tp.id)) {
    if (!C.paused || C.phase !== 'idle') {
      C.paused = true; C.phase = 'idle'; C.note = `Halted: ${tp.name} is no longer an enemy.`;
      standDown(g, c, rally);
      g.note(`Campaign halted: ${tp.name} is no longer an enemy.`, 'info');
    }
    st.text = 'Halted by diplomacy'; st.objective = C.note;
    return;
  }
  if (C.paused) { st.text = 'Paused'; st.objective = C.note || `Target: ${tp.name}`; return; }
  C.note = '';
  careFor(g, A, 'army');

  const field = mine.filter(soldierFree);
  const fit = field.filter((u) => u.job !== 'heal');
  const front = fit.filter((u) => u.job === 'front');
  const reserve = fit.filter((u) => u.job !== 'front');
  const healing = mine.length - fit.length;
  const nearRally = reserve.filter((u) => dist(u, rally) < 12);
  const cautious = C.aggression <= 0, relentless = C.aggression >= 2;
  const name = STRATEGIES[C.strategy].name;
  const launch = (us: Unit[]) => {
    for (const u of us) u.job = 'front';
    C.startSize = us.length;
    const cen = centroid(us);
    const o = pickObjective(g, C.strategy, tp, cen.x, cen.y);
    C.objId = o.id; C.objX = o.x; C.objY = o.y;
    C.search = { ...emptySearch(), seen: C.search?.seen ?? [] };
    C.phase = 'march';
    g.note(`Campaign: ${us.length} soldiers march on ${tp.name}.`, 'war', cen.x, cen.y);
  };
  const breakOff = (why: string) => {
    C.phase = 'retreat'; C.until = g.s.time + 20;
    orderMove(g, front.map((u) => u.id), rally.x, rally.y, false, false, 'box');
    g.note(`Campaign: ${why} — falling back to heal.`, 'info', rally.x, rally.y);
  };

  switch (C.phase) {
    case 'idle': C.phase = 'assemble'; // falls through
    case 'assemble': {
      sendTo(g, reserve.filter((u) => dist(u, rally) > 9 && !u.order), rally.x, rally.y, true);
      if (C.strategy === 'counter') { if (nearRally.length) C.phase = 'defend'; st.text = 'Assembling army'; st.objective = `${nearRally.length} soldiers at the rally point`; break; }
      if (nearRally.length >= Math.max(1, C.minSize)) { launch(nearRally); st.text = `Marching on ${tp.name}`; st.objective = name; break; }
      st.text = 'Assembling army';
      st.objective = `${nearRally.length}/${C.minSize} soldiers ready${healing ? ` · ${healing} healing` : ''}${fit.length < C.minSize ? ' · needs more soldiers assigned' : ''}`;
      break;
    }
    case 'defend': {
      sendTo(g, reserve.filter((u) => dist(u, rally) > 9 && !u.order), rally.x, rally.y, true);
      const al = g.alarm;
      if (al && al.by === tp.id && g.s.time - al.t < 6 && nearRally.length) {
        for (const u of nearRally) u.job = 'front';
        C.startSize = nearRally.length; C.objId = 0; C.objX = al.x; C.objY = al.y; C.until = g.s.time + 150; C.phase = 'attack';
        g.note(`Campaign: counterattacking ${tp.name}.`, 'war', al.x, al.y);
      }
      st.text = `Holding until ${tp.name} attacks`; st.objective = `${nearRally.length} soldiers standing by`;
      break;
    }
    case 'march': case 'attack': {
      if (!front.length) { C.phase = 'assemble'; st.text = 'Assembling army'; st.objective = 'The army in the field is gone.'; break; }
      const cen = centroid(front);
      // reinforcements walk out in groups rather than one at a time
      if (C.reinforce && nearRally.length >= Math.max(3, Math.ceil(C.minSize / 4))) {
        for (const u of nearRally) u.job = 'front';
        sendTo(g, nearRally, cen.x, cen.y, true, true);
      }
      // is the objective still there?
      let ob = C.objId ? g.buildings.get(C.objId) : undefined;
      if (C.objId && (!ob || ob.dead || ob.owner !== tp.id)) { if (ob) noteSighting(C, ob.x + ob.w / 2, ob.y + ob.h / 2); ob = undefined; C.objId = 0; }
      const arrived = dist(cen, { x: C.objX, y: C.objY }) < 6;
      let searching = false;
      if (!C.objId && C.phase === 'attack') {
        const o = pickObjective(g, C.strategy, tp, cen.x, cen.y);
        if (o.search && (arrived || front.every((u) => !u.order && !u.target) || C.search?.cells.length)) searching = true;
        else if (!o.search) {
          if (C.search?.cells.length) { endSearch(C); C.phase = 'march'; } // found them: regroup and march on it
          if (o.id || arrived || front.every((u) => !u.order && !u.target) || C.phase === 'march') { C.objId = o.id; C.objX = o.x; C.objY = o.y; }
        }
      }
      const en = enemyNear(g, tp, cen.x, cen.y, 16);
      if (en.units.length) { const ec = centroid(en.units); noteSighting(C, ec.x, ec.y); }
      let ours = 0;
      for (const u of front) if (dist(u, cen) < 22) ours += unitWorth(g, u);
      const ratio = ours / (en.worth + 1);
      // ---- when to break off ----
      const keep = C.strategy === 'conquest' ? C.retreatBelow * 0.6 : C.strategy === 'harass' ? Math.max(C.retreatBelow, 0.7) : C.retreatBelow;
      const minRatio = C.strategy === 'harass' ? 1.1 : cautious ? 0.85 : relentless ? 0.3 : 0.55;
      if (front.length < Math.max(1, C.startSize * keep)) { breakOff('too many losses'); st.text = 'Retreating to heal'; st.objective = ''; break; }
      if (en.worth > 0 && ratio < minRatio && C.phase === 'attack') { breakOff('the enemy is too strong here'); st.text = 'Retreating to heal'; st.objective = ''; break; }
      if (C.strategy === 'counter' && g.s.time > C.until) { breakOff('counterattack finished'); st.text = 'Returning home'; st.objective = ''; break; }

      if (C.phase === 'march') {
        // keep together: the vanguard waits whenever a quarter of the army has fallen behind
        const dObj = dist(cen, { x: C.objX, y: C.objY });
        const behind = front.filter((u) => dist(u, cen) > 10).length;
        if (behind > front.length * 0.25) {
          const van = front.filter((u) => Math.hypot(u.x - C.objX, u.y - C.objY) < dObj - 6);
          sendTo(g, van, cen.x, cen.y, true, true);
          sendTo(g, front.filter((u) => !van.includes(u)), C.objX, C.objY, true);
        } else sendTo(g, front, C.objX, C.objY, true);
        if (dObj < 14 || front.some((u) => u.target)) C.phase = 'attack';
        st.text = `Marching on ${tp.name}`; st.objective = `${name} · ${front.length} soldiers`;
        break;
      }
      // ---- nothing of theirs in sight: hunt for it ----
      if (searching) {
        const k = searchFor(g, C, tp, front);
        st.text = 'Searching for the last of the enemy';
        st.objective = `${name} · ${k > 1 ? `${k} search parties` : 'one search party'} · ${front.length} soldiers${healing ? ` · ${healing} healing` : ''}`;
        break;
      }
      // ---- fighting ----
      const siege = front.filter((u) => UNITS[u.type].cls === 'siege');
      const line = front.filter((u) => UNITS[u.type].cls !== 'siege');
      const idle = (u: Unit) => !u.order && !u.target;
      if (C.strategy === 'siege' && siege.length) {
        // a third of the melee line escorts the engines
        const escorts = line.filter((u) => UNITS[u.type].range === 0 && UNITS[u.type].cls !== 'monk');
        const want = Math.min(escorts.length, Math.max(2, Math.floor(escorts.length / 3)));
        let have = escorts.filter((u) => u.order?.t === 'guard').length;
        for (const u of escorts) { if (have >= want) break; if (idle(u)) { give(g, u, { t: 'guard', id: siege[have % siege.length].id }); have++; } }
      }
      if (C.strategy === 'economic' || C.strategy === 'harass') {
        const prey = en.units.filter((u) => u.type === 'villager');
        if (prey.length) for (const u of line) if (idle(u) && UNITS[u.type].attack > 0) { const v = prey.reduce((a, b) => (dist(a, u) < dist(b, u) ? a : b)); give(g, u, { t: 'attack', id: v.id }); }
      }
      if (C.strategy === 'suppression') {
        const foes = en.units.filter((u) => UNITS[u.type].military);
        if (foes.length) { const fc = centroid(foes); sendTo(g, line.filter(idle), fc.x, fc.y, true); }
      }
      for (const u of siege) if (idle(u)) { if (ob) give(g, u, { t: 'attack', id: ob.id }); else sendTo(g, [u], C.objX, C.objY, true); }
      sendTo(g, line.filter(idle), C.objX, C.objY, true);
      st.text = `Attacking ${tp.name}`;
      st.objective = `${name} · ${ob ? BUILDINGS[ob.type].name : 'advancing'} · ${front.length} soldiers${healing ? ` · ${healing} healing` : ''}`;
      break;
    }
    case 'retreat': {
      const stray = front.filter((u) => dist(u, rally) > 8 && !(u.order?.t === 'move'));
      if (stray.length) orderMove(g, stray.map((u) => u.id), rally.x, rally.y, false, false, 'box');
      const cen = front.length ? centroid(front) : rally;
      if (dist(cen, rally) < 12 || g.s.time > C.until + 90 || !front.length) { for (const u of front) u.job = undefined; C.phase = 'recover'; }
      st.text = 'Retreating to heal'; st.objective = `${front.length} soldiers falling back`;
      break;
    }
    case 'recover': {
      // the wounded heal inside strongholds; everyone else waits at the rally point
      for (const u of reserve) {
        if (u.hp / unitStats(g, u).maxHp < 0.65 && UNITS[u.type].cls !== 'siege' && g.s.buildings.some((b) => b.owner === 0 && b.progress >= 1 && isStronghold(b.type))) { u.noRetreat = false; if (startRetreat(g, u)) u.job = 'heal'; }
      }
      sendTo(g, reserve.filter((u) => dist(u, rally) > 9 && !u.order), rally.x, rally.y, true);
      const ready = nearRally.filter((u) => u.hp / unitStats(g, u).maxHp >= 0.7).length;
      const need = C.strategy === 'counter' ? 1 : C.minSize;
      if (ready >= need && healing <= mine.length * 0.2) C.phase = 'assemble';
      st.text = healing ? 'Recovering in strongholds' : 'Waiting for reinforcements';
      st.objective = `${ready}/${need} soldiers ready${healing ? ` · ${healing} healing` : ''}`;
      break;
    }
  }
}
