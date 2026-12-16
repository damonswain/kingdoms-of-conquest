// Defensive volleys: how many arrows a stronghold looses per attack, and at whom.
//
// A building always fires its base arrow. Fortresses and castles add one arrow for every
// occupancy threshold reached by the eligible archers garrisoned inside (archers divided by
// the building's real garrison capacity). Nothing here is stored: the count is worked out
// from the garrison each time it is needed, so it is right the instant an archer enters,
// leaves, dies or is upgraded, and the instant the capacity changes.
import type { Game } from '../core/game';
import type { Building, Unit } from '../core/types';
import { UNITS } from '../config/units';
import { BUILDINGS } from '../config/buildings';
import type { VolleySettings } from '../config/garrison';
import { buildingAttack, garrisonCapacity, unitStats } from '../entities/stats';

const EPS = 1e-9;

/** Base and maximum arrows per attack for a building type. */
export function arrowLimits(v: VolleySettings, type: string): { base: number; max: number } {
  const base = Math.max(1, Math.floor(v.baseArrows[type] ?? 1));
  return { base, max: Math.max(base, Math.floor(v.maxArrows[type] ?? base)) };
}

/** Archers needed inside to reach each occupancy threshold, for a given capacity. */
export function archerSteps(v: VolleySettings, capacity: number): number[] {
  return v.thresholds.map((t) => Math.max(1, Math.ceil(t * capacity - EPS)));
}

/** Villagers needed inside for one extra arrow, for buildings crewed by villagers (0 = this building is crewed by archers). */
export const villagersPer = (v: VolleySettings, type: string) => Math.max(0, Math.floor(v.villagersPerArrow?.[type] ?? 0));

/**
 * Arrows per attack for `crew` eligible occupants. For archer-crewed buildings, with the
 * default thresholds (25/50/75/100%), this is exactly 1 + floor(4 x archers / capacity).
 * For villager-crewed buildings (the Town Center) it is 1 + floor(villagers / 5). Both are
 * clamped to the building's base and maximum.
 */
export function arrowCount(v: VolleySettings, type: string, crew: number, capacity: number): number {
  const { base, max } = arrowLimits(v, type);
  if (max <= base || capacity <= 0 || crew <= 0) return base;
  const per = villagersPer(v, type);
  if (per > 0) return Math.min(max, base + Math.floor(crew / per + EPS));
  let extra = 0;
  for (const t of v.thresholds) if (crew >= t * capacity - EPS) extra++;
  return Math.min(max, base + extra);
}

/** Does this unit type man the arrow slits when garrisoned? */
export const mansWalls = (g: Game, type: string) => g.s.settings.garrison.volley.eligible.includes(type);

/** Eligible archers inside a building. Every archer counts once, whatever its rank. */
export function garrisonArchers(g: Game, b: Building): number {
  if (!b.garrison.length) return 0;
  const ok = g.s.settings.garrison.volley.eligible;
  let n = 0;
  for (const id of b.garrison) { const u = g.units.get(id); if (u && !u.dead && ok.includes(u.type)) n++; }
  return n;
}
/** Villagers inside a building. */
export function garrisonVillagers(g: Game, b: Building): number {
  let n = 0;
  for (const id of b.garrison) { const u = g.units.get(id); if (u && !u.dead && u.type === 'villager') n++; }
  return n;
}
/** The occupants that add arrows to this building: villagers in a Town Center, archers elsewhere. */
export function volleyCrew(g: Game, b: Building): number {
  return villagersPer(g.s.settings.garrison.volley, b.type) > 0 ? garrisonVillagers(g, b) : garrisonArchers(g, b);
}

/** Can garrisoned ARCHERS add arrows to this building? (False for the Town Center, which villagers crew.) */
export function volleyCapable(g: Game, b: Building): boolean {
  if (!BUILDINGS[b.type].attack) return false;
  const v = g.s.settings.garrison.volley, l = arrowLimits(v, b.type);
  return l.max > l.base && villagersPer(v, b.type) === 0 && garrisonCapacity(g, b) > 0;
}

export function buildingArrows(g: Game, b: Building): number {
  return arrowCount(g.s.settings.garrison.volley, b.type, volleyCrew(g, b), garrisonCapacity(g, b));
}

export interface VolleyInfo {
  garrison: number;
  /** Who adds arrows here. */
  crew: 'archer' | 'villager';
  /** Occupants that count towards arrows (archers, or villagers in a Town Center). */
  archers: number;
  capacity: number;
  /** crew / capacity, 0..1 */
  occupancy: number;
  arrows: number;
  base: number;
  max: number;
  /** Damage of one normal arrow, before the target's armour. */
  damage: number;
  /** Damage of the whole volley now, and with every arrow unlocked. */
  volleyDamage: number;
  maxDamage: number;
  /** Crew needed inside for the next arrow (0 when there is none to unlock, or no room for that many). */
  nextAt: number;
  need: number;
  /** Crew needed for each extra arrow this building can actually reach. */
  steps: number[];
}

/** Rank damage multipliers behind each extra arrow (best archers first); empty unless the option is on. */
function rankMults(g: Game, b: Building): number[] {
  const set = g.s.settings;
  if (!set.garrison.volley.veteranDamage || villagersPer(set.garrison.volley, b.type) > 0) return [];
  const ok = set.garrison.volley.eligible, out: number[] = [];
  for (const id of b.garrison) { const u = g.units.get(id); if (u && !u.dead && ok.includes(u.type)) out.push(set.veteran.atkMult[u.rank] ?? 1); }
  return out.sort((x, y) => y - x);
}

/** Everything the interface shows about a building's volley. */
export function volleyInfo(g: Game, b: Building): VolleyInfo {
  const v = g.s.settings.garrison.volley;
  const per = villagersPer(v, b.type);
  const capacity = garrisonCapacity(g, b), archers = volleyCrew(g, b);
  const { base, max } = arrowLimits(v, b.type);
  const arrows = arrowCount(v, b.type, archers, capacity);
  const damage = buildingAttack(g, b);
  let steps: number[] = [];
  if (max > base && capacity > 0) {
    steps = per > 0 ? Array.from({ length: max - base }, (_x, i) => (i + 1) * per).filter((n) => n <= capacity) : archerSteps(v, capacity).slice(0, max - base);
  }
  const nextAt = steps[arrows - base] ?? 0;
  const ranks = rankMults(g, b);
  let volleyDamage = 0;
  for (let i = 0; i < arrows; i++) volleyDamage += i < base ? damage : damage * v.extraDamageMult * (ranks[i - base] ?? 1);
  const reach = base + steps.length; // the most arrows this building can reach with the room it has
  return {
    garrison: b.garrison.length, crew: per > 0 ? 'villager' : 'archer', archers, capacity, occupancy: capacity > 0 ? Math.min(1, archers / capacity) : 0,
    arrows, base, max: Math.max(arrows, Math.min(max, reach)), damage, volleyDamage, maxDamage: damage * (base + (Math.max(arrows, Math.min(max, reach)) - base) * v.extraDamageMult),
    nextAt, need: nextAt ? Math.max(0, nextAt - archers) : 0, steps,
  };
}

// Where each arrow of a volley leaves the building, as fractions of half the footprint from
// the centre: the keep first, then the two front towers, then the two rear ones.
const OX = [0, -0.8, 0.8, -0.45, 0.45];
const OY = [0, -0.1, -0.1, -0.6, -0.6];
const SPEED = [13, 11.8, 13.9, 12.4, 13.5];

/**
 * Choose a target for every arrow. Soldiers come before villagers and near before far; the
 * arrows go round the nearest targets one each, and skip anyone the arrows already assigned
 * are expected to kill. With one enemy in reach every arrow goes to that enemy.
 */
export function volleyTargets(g: Game, b: Building, n: number, primary: Unit, atk: number[]): Unit[] {
  const cfg = BUILDINGS[b.type];
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2, reach = (cfg.attack?.range ?? 0) + 1;
  const cand: { u: Unit; d: number; mil: boolean; left: number }[] = [];
  g.forNear(cx, cy, reach, (t) => {
    if (t.owner < 0 || t.dead || t.inside || !g.hostile(b.owner, t.owner)) return;
    const d = (t.x - cx) ** 2 + (t.y - cy) ** 2;
    if (d <= reach * reach) cand.push({ u: t, d, mil: UNITS[t.type].military, left: t.hp });
  });
  if (cand.length <= 1) return Array<Unit>(n).fill(cand[0]?.u ?? primary);
  cand.sort((p, q) => (p.mil === q.mil ? p.d - q.d || p.u.id - q.u.id : p.mil ? -1 : 1));
  const soldiers = cand.filter((c) => c.mil).length;
  let window = soldiers || cand.length, k = 0;
  const out: Unit[] = [];
  for (let i = 0; i < n; i++) {
    let pick = -1;
    for (let pass = 0; pass < 2 && pick < 0; pass++) {
      for (let j = 0; j < window; j++) { const c = (k + j) % window; if (cand[c].left > 0) { pick = c; break; } }
      // every soldier in reach is already accounted for: spend the rest on the others
      if (pick < 0 && window < cand.length) { window = cand.length; k = soldiers; } else break;
    }
    if (pick < 0) pick = k % window;
    const c = cand[pick];
    c.left -= Math.max(1, atk[i] - unitStats(g, c.u).pierceArmor);
    out.push(c.u);
    k = pick + 1;
  }
  return out;
}

/** Loose one volley at the building's current target. Returns the number of arrows fired. */
export function fireVolley(g: Game, b: Building, primary: Unit): number {
  const v = g.s.settings.garrison.volley;
  const { base } = arrowLimits(v, b.type);
  const n = buildingArrows(g, b);
  const dmg = buildingAttack(g, b);
  const ranks = n > base ? rankMults(g, b) : [];
  const atk: number[] = [];
  for (let i = 0; i < n; i++) atk.push(i < base ? dmg : dmg * v.extraDamageMult * (ranks[i - base] ?? 1));
  const targets = n > 1 && v.multiTarget ? volleyTargets(g, b, n, primary, atk) : null;
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
  for (let i = 0; i < n; i++) {
    const t = targets ? targets[i] : primary;
    const s = i % OX.length, lap = (i / OX.length) | 0;
    const x = cx + OX[s] * (b.w / 2) + lap * 0.25, y = cy - 0.5 + OY[s] * (b.h / 2);
    // kills by building fire are never credited to the soldiers inside (fromBuilding)
    g.s.projectiles.push({ x, y, px: x, py: y, tx: t.x, ty: t.y, targetId: t.id, speed: SPEED[s], atk: atk[i], srcId: b.id, srcOwner: b.owner, srcType: '', fromBuilding: true, splash: 0, kind: 'arrow' });
  }
  g.sfx(n > 1 ? 'volley' : 'bow', cx, cy);
  return n;
}
