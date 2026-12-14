// Army production advisor: keeps the army at the composition the player asked for,
// replaces losses, and (when permitted) builds military buildings and researches upgrades.
import type { Game } from '../core/game';
import type { Player, Building } from '../core/types';
import { UNITS } from '../config/units';
import { BUILDINGS } from '../config/buildings';
import { TECHS, AGE_NAMES } from '../config/technologies';
import { train, research } from '../core/commands';
import { trainProblem, techProblem, techCost } from '../systems/buildings';
import { build, nearestVillager } from '../ai/ai';
import { needText } from './budget';
import { researchKinds } from './research';
import type { PCtx } from './context';
import type { ArmyAuto } from './state';

/** Follow researched unit-line upgrades: asking for Swordsmen after the upgrade means Heavy Swordsmen. */
export function resolveType(p: Player, type: string): string {
  for (let guard = 0; guard < 4; guard++) {
    let next = '';
    for (const id of Object.keys(p.techs)) { const up = TECHS[id]?.fx.upgrade; if (up && up.from === type) { next = up.to; break; } }
    if (!next) break;
    type = next;
  }
  return type;
}

/** The building type that trains a unit. */
export function trainerOf(type: string): string {
  for (const b of Object.keys(BUILDINGS)) if (BUILDINGS[b].trains?.includes(type)) return b;
  return '';
}

/** How many of each (resolved) unit type the player wants. Infinity = keep producing. */
export function wantedArmy(a: ArmyAuto, p: Player): Map<string, number> {
  const out = new Map<string, number>();
  const add = (t: string, n: number) => { if (n > 0 && UNITS[t]) { const r = resolveType(p, t); out.set(r, (out.get(r) ?? 0) + n); } };
  if (a.mode === 'target') for (const t of Object.keys(a.targets)) add(t, Math.floor(a.targets[t]));
  else {
    const keys = Object.keys(a.shares).filter((t) => a.shares[t] > 0 && UNITS[t]);
    const sum = keys.reduce((s, t) => s + a.shares[t], 0);
    for (const t of keys) add(t, a.mode === 'continuous' ? Infinity : Math.round((a.total * a.shares[t]) / sum));
  }
  return out;
}

/** Soldiers the player owns of each type, counting the wounded, the garrisoned and those in training. */
export function armyCounts(g: Game, pid: number): Map<string, number> {
  const have = new Map<string, number>();
  for (const u of g.s.units) if (u.owner === pid && !u.dead && UNITS[u.type].military) have.set(u.type, (have.get(u.type) ?? 0) + 1);
  for (const b of g.s.buildings) if (b.owner === pid) for (const q of b.queue) if (q.kind === 'unit') have.set(q.id, (have.get(q.id) ?? 0) + 1);
  return have;
}

export function runProduction(g: Game, c: PCtx) {
  const { A, p } = c, M = A.army, st = A.status.army;
  const want = wantedArmy(M, p);
  const have = armyCounts(g, p.id);
  st.units = 0;
  for (const [t] of want) st.units += have.get(t) ?? 0;
  if (!want.size) { st.text = 'No army configured'; st.objective = 'Choose a preset or set unit numbers.'; st.need = ''; return; }

  // a share-weighted measure of how complete each line is (continuous mode has no ceiling)
  const shareOf = (t: string) => { let s = 0; for (const k of Object.keys(M.shares)) if (resolveType(p, k) === t) s += M.shares[k]; return s || 1; };
  const prioOf = (t: string) => { let v = 1; for (const k of Object.keys(M.priority)) if (resolveType(p, k) === t) v = M.priority[k]; return v; };
  const fill = (t: string) => { const w = want.get(t)!; return isFinite(w) ? (have.get(t) ?? 0) / w : (have.get(t) ?? 0) / shareOf(t) / 1000; };
  const open = () => [...want.keys()].filter((t) => {
    if ((have.get(t) ?? 0) >= want.get(t)!) { if (!M.replace) M.done[t] = true; return false; }
    return M.replace || !M.done[t];
  }).sort((a, b) => prioOf(b) - prioOf(a) || fill(a) - fill(b));

  let queued = 0;
  const trainers: Building[] = [];
  for (const b of g.s.buildings) {
    if (b.owner !== p.id || !BUILDINGS[b.type].trains || b.type === 'townCenter') continue;
    for (const q of b.queue) if (q.kind === 'unit') queued++;
    if (b.progress >= 1) trainers.push(b);
  }

  let ordered = 0, waitRes = '', waitAge = '', noBuilding = '', building = '';
  let held = false;
  const blocked = new Set<string>();
  for (let guard = 0; guard < 40 && queued < M.maxQueue; guard++) {
    const t = open().find((x) => !blocked.has(x));
    if (!t) break;
    const bt = trainerOf(t);
    const prob = bt ? trainProblem(g, p.id, bt, t) : 'Not trainable.';
    if (prob) { blocked.add(t); if (!waitAge) waitAge = prob === 'hidden' ? `${UNITS[t].name} is not available to your civilization` : `${UNITS[t].name}: ${prob}`; continue; }
    // the least busy building that is not on manual repeat production
    const b = trainers.filter((x) => x.type === bt && !x.repeat && x.queue.length < 3).sort((x, y) => x.queue.length - y.queue.length)[0];
    if (!b) {
      blocked.add(t);
      const exists = (c.B[bt] ?? []).length > 0;
      if (!exists || (trainers.filter((x) => x.type === bt).length < 3 && (want.get(t)! - (have.get(t) ?? 0)) > 10 && !c.pending.some((x) => x.type === bt))) {
        if (!M.autoBuildings) { if (!exists && !noBuilding) noBuilding = BUILDINGS[bt].name; }
        else if (BUILDINGS[bt].age > p.age) { if (!waitAge) waitAge = `${BUILDINGS[bt].name} requires the ${AGE_NAMES[BUILDINGS[bt].age]}`; }
        else if (!c.vils.length) { if (!noBuilding) noBuilding = `${BUILDINGS[bt].name} (no managed villagers to build it)`; }
        else if (!c.pending.some((x) => x.type === bt)) {
          const n = bt === 'castle' ? 4 : 2;
          if (build(g, c, bt, c.home.x, c.home.y, 5, 22, nearestVillager(c, c.home.x, c.home.y, n), 1, 'military')) building = BUILDINGS[bt].name;
          else if (!waitRes) waitRes = BUILDINGS[bt].name;
        }
      }
      continue;
    }
    if (!c.afford(UNITS[t].cost, 'military', !held)) { held = true; blocked.add(t); if (!waitRes) waitRes = UNITS[t].name; continue; }
    if (train(g, b, t, true) !== '') { blocked.add(t); continue; }
    have.set(t, (have.get(t) ?? 0) + 1);
    queued++; ordered++;
  }

  if (M.autoResearch || M.autoUpgrades) {
    if (M.autoResearch && !(A.research.on && A.research.military)) researchKinds(g, c, ['military'], M.autoUpgrades);
    else if (M.autoUpgrades && !A.research.on) upgradesOnly(g, c);
  }

  // ---- status ----
  const left = open();
  const finite = [...want.values()].every((v) => isFinite(v));
  const goal = finite ? [...want.values()].reduce((a, b) => a + b, 0) : 0;
  if (!left.length) st.text = M.replace ? `Maintaining ${goal} soldiers` : 'Army complete (replacements are off)';
  else if (ordered || queued) st.text = `Training ${queued} unit${queued === 1 ? '' : 's'}`;
  else if (building) st.text = `Building a ${building}`;
  else if (waitRes) st.text = `Waiting for resources (${waitRes})`;
  else if (noBuilding) st.text = `Needs a ${noBuilding}`;
  else if (waitAge) st.text = `Waiting: ${waitAge}`;
  else st.text = 'Waiting for a free production building';
  st.objective = finite ? `${st.units}/${goal} soldiers` + (left.length ? ` · next: ${left.slice(0, 3).map((t) => UNITS[t].name).join(', ')}` : '') : `${st.units} soldiers · continuous production`;
  st.need = needText(A, p.res, ['military']);
}

/** Research only the unit-line upgrades for lines this army actually uses. */
function upgradesOnly(g: Game, c: PCtx) {
  const M = c.A.army;
  const lines = Object.keys(M.mode === 'target' ? M.targets : M.shares);
  for (const id of Object.keys(TECHS)) {
    const t = TECHS[id];
    if (!t.fx.upgrade || techProblem(g, c.p.id, id) !== '') continue;
    if (!lines.some((k) => resolveType(c.p, k) === t.fx.upgrade!.from)) continue;
    const b = (c.B[t.building] ?? []).find((x) => x.progress >= 1 && x.queue.length === 0);
    if (!b || !c.afford(techCost(g, c.p.id, id), 'research', false)) continue;
    research(g, b, id);
  }
}
