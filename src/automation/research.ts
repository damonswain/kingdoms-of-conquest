// Research and age-advancement advisors.
import type { Game } from '../core/game';
import { RES } from '../core/types';
import { TECHS, AGES, AGE_NAMES } from '../config/technologies';
import { BUILDINGS } from '../config/buildings';
import { research, ageUp } from '../core/commands';
import { techProblem, techCost } from '../systems/buildings';
import type { PCtx } from './context';
import type { TechKind } from './state';

const ECO_BUILDINGS = ['lumberCamp', 'miningCamp', 'mill'];
const ECO_TC = ['carry1', 'carry2', 'build1'];

/** Which research advisor a technology belongs to. */
export function techKind(id: string): TechKind {
  const t = TECHS[id];
  if (ECO_BUILDINGS.includes(t.building) || ECO_TC.includes(id)) return 'eco';
  if (t.building === 'blacksmith' || t.fx.upgrade) return 'military';
  return 'defensive';
}

const sumCost = (c: Record<string, number>) => Object.values(c).reduce((a, b) => a + b, 0);

/**
 * Start affordable technologies of the given kinds (cheapest first, one per idle building).
 * Unit-line upgrades change what an army is made of, so they need explicit permission.
 * Returns the names of what was started, or what it is waiting for.
 */
export function researchKinds(g: Game, c: PCtx, kinds: TechKind[], upgrades: boolean): { started: string[]; waiting: string } {
  const p = c.p;
  const started: string[] = [];
  let waiting = '';
  let held = false;
  for (const kind of kinds) {
    const ids = Object.keys(TECHS).filter((id) => techKind(id) === kind && (upgrades || !TECHS[id].fx.upgrade) && techProblem(g, p.id, id) === '')
      .sort((a, b) => sumCost(techCost(g, p.id, a)) - sumCost(techCost(g, p.id, b)));
    for (const id of ids) {
      const t = TECHS[id];
      const b = (c.B[t.building] ?? []).find((x) => x.progress >= 1 && x.queue.length === 0);
      if (!b) continue;
      const cost = techCost(g, p.id, id);
      if (!c.afford(cost, 'research', !held)) { held = true; if (!waiting) waiting = t.name; continue; }
      if (research(g, b, id) === '') started.push(t.name);
    }
  }
  return { started, waiting };
}

export function runResearch(g: Game, c: PCtx) {
  const R = c.A.research, st = c.A.status.research;
  const kinds = R.order.filter((k) => R[k]);
  if (!kinds.length) { st.text = 'Nothing permitted'; st.objective = 'Tick at least one kind of technology.'; return; }
  const { started, waiting } = researchKinds(g, c, kinds, c.A.army.autoUpgrades);
  const busy: string[] = [];
  for (const b of g.s.buildings) if (b.owner === c.p.id) for (const q of b.queue) if (q.kind === 'tech') busy.push(TECHS[q.id].name);
  const left = Object.keys(TECHS).filter((id) => kinds.includes(techKind(id)) && !c.p.techs[id] && !TECHS[id].fx.upgrade).length - busy.length;
  if (started.length) st.text = `Researching ${started[0]}`;
  else if (busy.length) st.text = `Researching ${busy[0]}`;
  else if (waiting) st.text = 'Waiting for sufficient resources';
  else if (left <= 0) st.text = 'Everything permitted is researched';
  else st.text = 'Waiting for a later age or a free building';
  st.objective = waiting ? `Next: ${waiting}` : busy.length ? `${busy.length} in progress` : `${Math.max(0, left)} technologies remaining`;
  st.units = busy.length;
}

export function runAge(g: Game, c: PCtx) {
  const G = c.A.age, st = c.A.status.age, p = c.p;
  st.units = 0;
  // never beyond the Castle Age
  if (p.age >= 2) { st.text = 'Castle Age reached'; st.objective = 'This is the final age.'; return; }
  const next = p.age + 1;
  if ((next === 1 && !G.feudal) || (next === 2 && !G.castle)) { st.text = `Not permitted to advance to the ${AGE_NAMES[next]}`; st.objective = ''; return; }
  if (g.s.buildings.some((b) => b.owner === p.id && b.queue.some((q) => q.kind === 'age'))) { st.text = `Advancing to the ${AGE_NAMES[next]}`; st.objective = ''; return; }
  const tc = c.tcs[0];
  if (!tc) { st.text = 'No Town Center'; st.objective = ''; return; }
  const cost = AGES[next].cost;
  if (c.afford(cost, 'age') && ageUp(g, tc) === '') { st.text = `Advancing to the ${AGE_NAMES[next]}`; st.objective = ''; return; }
  st.text = `Saving for the ${AGE_NAMES[next]}`;
  st.objective = RES.filter((r) => (cost[r] ?? 0) > 0).map((r) => `${r} ${Math.min(Math.floor(p.res[r]), cost[r] ?? 0)}/${cost[r]}`).join(' · ');
}

export const buildingName = (t: string) => BUILDINGS[t]?.name ?? t;
