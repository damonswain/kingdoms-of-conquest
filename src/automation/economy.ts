// Economy advisor: villager production, workforce allocation, farms, drop-off camps,
// mills, houses, repairs, expansion and scouting for new deposits. It reuses the
// computer opponents' planner (src/ai/ai.ts) with the player's settings and budget.
import { type Game, distRect } from '../core/game';
import { W, H, RES, type Res } from '../core/types';
import { UNITS } from '../config/units';
import { BUILDINGS } from '../config/buildings';
import { train, give, orderMove } from '../core/commands';
import { marketTrade, hasMarket } from '../diplomacy/diplomacy';
import { ECONOMY } from '../config/economy';
import { allocate, build, nearestVillager, staffFoundations, repairOne, findDeposit } from '../ai/ai';
import { findNodeNear } from '../resources/gathering';
import { isLand } from '../maps/terrain';
import { needText } from './budget';
import { researchKinds } from './research';
import { ECO_PRESETS, AUTO_CATS } from './state';
import type { PCtx } from './context';

/** What every advisor together is waiting for, per resource. */
function wanted(c: PCtx): Record<Res, number> {
  const out: Record<Res, number> = { food: 0, wood: 0, gold: 0, stone: 0 };
  for (const r of RES) for (const cat of AUTO_CATS) out[r] += Math.max(c.A.reserved[cat][r], c.A.reservedPrev[cat][r]);
  return out;
}

/** The wanted split of the workforce, as positive weights. */
export function ecoWeights(c: PCtx): Record<Res, number> {
  const { A, p } = c, E = A.eco;
  let w: Record<Res, number>;
  const preset = ECO_PRESETS[E.preset];
  if (E.preset === 'custom') w = { ...E.alloc };
  else if (preset?.alloc) w = { ...preset.alloc };
  else {
    // automatic: sensible for the age, then lean towards whatever the advisors are short of
    w = p.age === 0 ? { food: 56, wood: 36, gold: 8, stone: 0 } : p.age === 1 ? { food: 44, wood: 30, gold: 21, stone: 5 } : { food: 37, wood: 26, gold: 29, stone: 8 };
    const want = wanted(c);
    for (const r of RES) {
      if (want[r] > p.res[r]) w[r] = Math.max(w[r], 8) * 1.7;
      // a stockpile nobody is waiting for loses hands smoothly: half at 1,200 spare, a fifth at 3,600
      else w[r] *= Math.min(1, Math.max(0.15, 800 / (p.res[r] - want[r] + 400)));
    }
  }
  // a stockpile below its minimum reserve always gets extra hands
  for (const r of RES) { w[r] = Math.max(0, Number(w[r]) || 0); if (p.res[r] < E.reserve[r]) w[r] = Math.max(w[r], 6) * 1.5; }
  if (w.food + w.wood + w.gold + w.stone <= 0) w.food = 1;
  return w;
}

function ecoBuildings(g: Game, c: PCtx) {
  const { A, p, home } = c, E = A.eco;
  const projects = c.pending.filter((b) => !BUILDINGS[b.type].wall && b.type !== 'farm').length;
  if (projects >= E.growth) return;
  const have = (t: string) => (c.B[t] ?? []).length;
  const drop = (kinds: string[], x: number, y: number) => { let bd = 1e9; for (const t of kinds) for (const b of c.B[t] ?? []) bd = Math.min(bd, distRect(x, y, b)); return bd; };
  // a mill beside berries that are a long walk from the Town Center, or beside the fields
  const berries = findNodeNear(g, home.x, home.y, ['berries'], 17, c.seen);
  if (berries && drop(['mill', 'townCenter'], berries.x, berries.y) > 5 && !c.pending.some((b) => b.type === 'mill') && c.counts.food >= 3) {
    if (build(g, c, 'mill', berries.x, berries.y, 2, 5, nearestVillager(c, berries.x, berries.y, 1), 0, 'economy')) return;
  }
  if (have('farm') >= 4 && have('mill') === 0 && build(g, c, 'mill', home.x, home.y, 4, 12, nearestVillager(c, home.x, home.y, 1), 1, 'economy')) return;
  // houses: each of the first ten adds 1% gathering speed
  const wantHouses = Math.min(10, Math.floor(c.allVils.length / 5));
  if (have('house') < wantHouses && p.res.wood > 150 && c.afford(BUILDINGS.house.cost, 'expansion', false)) {
    if (build(g, c, 'house', home.x, home.y, 5, 16, nearestVillager(c, home.x, home.y, 1), 1, 'expansion')) return;
  }
  // a new Town Center beside distant deposits once the first settlement is thriving
  if (E.autoExpand && p.age >= 2 && c.allVils.length >= 30 && have('townCenter') < 1 + Math.floor(c.allVils.length / 45)) {
    const a = g.rand() * 6.283, r = 30 + g.rand() * 25;
    const n = findNodeNear(g, home.x + Math.cos(a) * r, home.y + Math.sin(a) * r, ['gold', 'stone'], 30, c.seen);
    if (n && !(c.B.townCenter ?? []).some((b) => distRect(n.x, n.y, b) < 22) && !g.s.buildings.some((b) => b.owner !== p.id && b.type === 'townCenter' && (b.seen & 1) && distRect(n.x, n.y, b) < 28)) {
      build(g, c, 'townCenter', n.x, n.y, 4, 9, nearestVillager(c, home.x, home.y, 4), 1, 'expansion');
    }
  }
}

/** Keep this much of a resource beyond what the advisors want before calling it surplus. */
export const SURPLUS = 1000;

/**
 * Last resort for a resource nobody can gather (no reachable, safe deposit) that the advisors
 * are waiting for: trade a large surplus for it at a Market, building one if needed. Only
 * stock beyond every advisor's wants, the reserves and SURPLUS is ever sold, one lot a second,
 * at the normal market price and fee. Returns a status line, or ''.
 */
function tradeForShortfall(g: Game, c: PCtx, failed: Res[]): string {
  const { A, p } = c, E = A.eco;
  if (p.age < 1) return '';
  const want = wanted(c);
  // short: wanted, and no villager can get any (gold and stone: no reachable, safe deposit known)
  const none = (r: Res) => failed.includes(r) || ((r === 'gold' || r === 'stone') && !findDeposit(g, c, r));
  const short = RES.filter((r) => (want[r] > p.res[r] || p.res[r] < E.reserve[r]) && none(r));
  if (!short.length) return '';
  const spare = (r: Res) => p.res[r] - want[r] - E.reserve[r] - SURPLUS;
  const surplus = RES.filter((r) => !short.includes(r) && spare(r) >= ECONOMY.marketLot).sort((a, b) => spare(b) - spare(a));
  if (!surplus.length) return '';
  if (!hasMarket(g, p.id)) {
    if (!E.autoBuild || c.pending.some((b) => b.type === 'market')) return '';
    return build(g, c, 'market', c.home.x, c.home.y, 4, 16, nearestVillager(c, c.home.x, c.home.y, 2), 1, 'economy') ? 'Building a market to trade surplus' : '';
  }
  const need = short[0], from = surplus[0];
  // gold comes straight from a sale; anything else is bought with gold (from a sale if needed)
  if (from !== 'gold' && (need === 'gold' || p.res.gold < Math.round(g.s.prices[need] * (1 + ECONOMY.marketFee)))) {
    if (!c.afford({ [from]: ECONOMY.marketLot }, 'economy', false) || !marketTrade(g, p.id, from, false)) return '';
  }
  if (need !== 'gold') {
    const cost = Math.round(g.s.prices[need] * (1 + ECONOMY.marketFee));
    if (p.res.gold - want.gold < cost && from !== 'gold') return `Selling surplus ${from} for gold`;
    if (!c.afford({ gold: cost }, 'economy', false) || !marketTrade(g, p.id, need, true)) return '';
    return `Buying ${need} with surplus ${from}`;
  }
  return `Trading surplus ${from} for gold`;
}

/** Send an idle, unassigned scout towards unexplored land. */
function explore(g: Game, c: PCtx): boolean {
  const scout = g.s.units.find((u) => u.owner === 0 && u.type === 'scout' && !u.dead && !u.inside && !u.manual && !u.ovr && !u.auto && !u.order && !u.target);
  if (!scout) return false;
  for (let k = 0; k < 30; k++) {
    const a = g.rand() * 6.283, r = 18 + g.rand() * 80;
    const x = Math.round(c.home.x + Math.cos(a) * r), y = Math.round(c.home.y + Math.sin(a) * r);
    if (x < 3 || y < 3 || x >= W - 3 || y >= H - 3) continue;
    const i = y * W + x;
    if (g.s.explored[i] || !isLand(g.map.terrain[i])) continue;
    const f = g.nearestFree(x, y, 0, 4);
    if (!f) continue;
    orderMove(g, [scout.id], f.x, f.y);
    return true;
  }
  return false;
}

export function runEconomy(g: Game, c: PCtx) {
  const { A, p } = c, E = A.eco, st = A.status.eco;
  const housed = c.garrisoned.filter((u) => u.type === 'villager').length;
  const total = c.allVils.length + housed;

  // ---- villagers (the limits are advisor limits, never a population cap) ----
  let queued = 0;
  for (const tc of c.tcs) queued += tc.queue.filter((q) => q.kind === 'unit' && q.id === 'villager').length;
  const cap = E.vilMax > 0 ? E.vilMax : Infinity;
  const limit = E.vilEndless ? cap : Math.min(E.vilTarget, cap);
  let trained = false, short = false;
  if (E.trainVillagers) {
    for (const tc of c.tcs) {
      while (tc.queue.filter((q) => q.kind === 'unit').length < E.growth && total + queued < limit) {
        if (!c.afford(UNITS.villager.cost, 'villagers')) { short = true; break; }
        if (train(g, tc, 'villager', true) !== '') break;
        queued++; trained = true;
      }
    }
  }

  // ---- no Town Center left: rebuild one ----
  if (!c.tc && c.vils.length && !c.pending.some((b) => b.type === 'townCenter')) build(g, c, 'townCenter', c.home.x, c.home.y, 0, 14, c.vils.slice(0, 5), 1, 'economy');
  for (const b of c.pending) if (b.type === 'townCenter') for (const v of c.vils) if (!v.order) give(g, v, { t: 'build', id: b.id });

  staffFoundations(g, c);
  const w = ecoWeights(c);
  const failed = allocate(g, c, w, E, 10, Math.max(2, Math.round(c.vils.length * 0.06)));
  if (E.autoBuild) ecoBuildings(g, c);
  if (E.autoRepair) repairOne(g, c, (b) => BUILDINGS[b.type].cat === 'eco' || BUILDINGS[b.type].cat === 'mil');
  if (E.autoResearch && !A.research.on) researchKinds(g, c, ['eco'], false);
  const trading = tradeForShortfall(g, c, failed);

  // ---- status ----
  const searching = failed.filter((r) => r === 'gold' || r === 'stone');
  let exploring = false;
  if (searching.length && E.scout) exploring = explore(g, c);
  const idle = c.vils.filter((v) => !v.order && !v.queue.length).length;
  if (!c.vils.length && !c.tcs.length) st.text = 'No villagers and no Town Center';
  else if (trading) st.text = trading;
  else if (searching.length) st.text = `Searching for new ${searching.join(' and ')} deposits${exploring ? ' (scout sent)' : ''}`;
  else if (trained || queued) st.text = 'Training villagers';
  else if (short) st.text = 'Waiting for food to train villagers';
  else if (idle) st.text = `${idle} villager${idle === 1 ? '' : 's'} without work — no reachable ${failed.join(' / ') || 'resources'}`;
  else st.text = 'Balancing the workforce';
  const cnt = c.counts;
  st.objective = `${total}${isFinite(limit) ? '/' + limit : ''} villagers · food ${cnt.food} · wood ${cnt.wood} · gold ${cnt.gold} · stone ${cnt.stone}`;
  st.units = c.vils.length;
  st.need = needText(A, p.res, ['villagers', 'economy', 'expansion']);
}
