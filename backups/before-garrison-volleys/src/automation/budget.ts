// The shared resource manager for the player's advisors.
//
// Several automation systems may want the same wood or gold at the same time. Each
// spending request names a category; categories are ranked by the player. A request is
// granted only if, after paying, the stockpile still covers
//   - the requesting system's own minimum reserve (its "floor"), and
//   - everything that higher-ranked categories are currently waiting for.
// A refused request may be recorded as a reservation so that lower-ranked categories
// leave those resources alone until the higher-ranked purchase has been made.
//
// Reservations are rebuilt every think cycle; the previous cycle's reservations stay in
// force until then, so priority holds no matter which system happens to run first.
import { RES, type Cost, type Res } from '../core/types';
import { AUTO_CATS, type AutoCat, type AutoState } from './state';

type ResMap = Record<Res, number>;

/** Start a new think cycle: last cycle's wants become the standing reservations. */
export function rotateReservations(A: AutoState) {
  A.reservedPrev = A.reserved;
  const fresh = {} as Record<AutoCat, ResMap>;
  for (const c of AUTO_CATS) fresh[c] = { food: 0, wood: 0, gold: 0, stone: 0 };
  A.reserved = fresh;
}

/** Resources held back for categories ranked above `cat`. */
export function reservedAbove(A: AutoState, cat: AutoCat): ResMap {
  const out: ResMap = { food: 0, wood: 0, gold: 0, stone: 0 };
  for (const c of A.priorities) {
    if (c === cat) break;
    for (const r of RES) out[r] += Math.max(A.reserved[c]?.[r] ?? 0, A.reservedPrev[c]?.[r] ?? 0);
  }
  return out;
}

/** What a category could spend right now. */
export function spendable(A: AutoState, res: ResMap, cat: AutoCat, floor?: Partial<ResMap>): ResMap {
  const held = reservedAbove(A, cat);
  const out: ResMap = { food: 0, wood: 0, gold: 0, stone: 0 };
  for (const r of RES) out[r] = Math.max(0, res[r] - held[r] - (floor?.[r] ?? 0));
  return out;
}

/**
 * May `cat` spend `cost`? Does not pay — the caller issues the normal command, which pays.
 * When refused and `hold` is set, the cost is reserved against lower-ranked categories.
 */
export function claim(A: AutoState, res: ResMap, cat: AutoCat, cost: Cost, floor?: Partial<ResMap>, hold = true): boolean {
  const can = spendable(A, res, cat, floor);
  let ok = true;
  for (const r of RES) if ((cost[r] ?? 0) > 0 && can[r] + 1e-6 < (cost[r] ?? 0)) { ok = false; break; }
  if (ok) return true;
  if (hold) for (const r of RES) A.reserved[cat][r] += cost[r] ?? 0;
  return false;
}

/** Drop a category's reservations (its system was switched off or paused). */
export function release(A: AutoState, cats: AutoCat[]) {
  for (const c of cats) { A.reserved[c] = { food: 0, wood: 0, gold: 0, stone: 0 }; A.reservedPrev[c] = { food: 0, wood: 0, gold: 0, stone: 0 }; }
}

/** Human-readable summary of what a set of categories is waiting for. */
export function needText(A: AutoState, res: ResMap, cats: AutoCat[]): string {
  const parts: string[] = [];
  for (const r of RES) {
    let want = 0;
    for (const c of cats) want += Math.max(A.reserved[c][r], A.reservedPrev[c][r]);
    if (want > 0) parts.push(`${Math.round(want)} ${r}${res[r] < want ? ` (have ${Math.floor(res[r])})` : ''}`);
  }
  return parts.join(', ');
}
