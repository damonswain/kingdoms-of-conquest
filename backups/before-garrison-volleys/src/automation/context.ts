// The working context handed to every advisor during one think cycle.
import type { Game } from '../core/game';
import type { Unit, Building, Player, Cost, Res } from '../core/types';
import { UNITS } from '../config/units';
import { collect, type Base } from '../ai/ai';
import { claim } from './budget';
import type { AutoCat, AutoState } from './state';

export interface PCtx extends Base {
  g: Game;
  A: AutoState;
  /** Every villager on the field, managed or not. */
  allVils: Unit[];
  /** Every soldier on the field. */
  army: Unit[];
  garrisoned: Unit[];
  tc: Building | undefined;
  tcs: Building[];
}

/** May the advisors give this villager orders? */
export function vilManaged(A: AutoState, u: Unit): boolean {
  if (u.manual || u.ovr || u.retreating || u.inside || u.dead) return false;
  return (A.eco.on && A.eco.manageAll) || u.auto === 'eco';
}

/** A soldier the army / defense advisors may command right now. */
export const soldierFree = (u: Unit) => !u.manual && !u.ovr && !u.dead && !u.inside && !u.retreating;

export type UnitMode = 'manual' | 'auto' | 'override' | 'none';
/** The control mode shown to the player for one of their units. */
export function unitMode(g: Game, u: Unit): UnitMode {
  if (u.owner !== 0) return 'none';
  if (u.manual) return 'manual';
  const A = g.s.auto;
  const managed = !!u.auto || (u.type === 'villager' && A.eco.on && A.eco.manageAll);
  if (!managed) return 'none';
  return u.ovr ? 'override' : 'auto';
}

const FLOOR_OF: Record<AutoCat, (A: AutoState) => Record<Res, number> | undefined> = {
  defense: () => undefined,
  villagers: (A) => A.eco.reserve,
  economy: (A) => A.eco.reserve,
  expansion: (A) => A.eco.reserve,
  age: (A) => A.research.reserve,
  research: (A) => A.research.reserve,
  military: (A) => A.army.reserve,
};

export function makeCtx(g: Game, p: Player): PCtx {
  const A = g.s.auto;
  const base = collect(g, p);
  const seen = g.s.settings.fog && !g.s.settings.dev.revealed ? g.s.explored : null;
  const c: PCtx = {
    g, A, p,
    vils: base.vils.filter((v) => vilManaged(A, v)),
    allVils: base.vils,
    army: base.army, garrisoned: base.garrisoned,
    B: base.B, pending: base.pending, home: base.home, counts: base.counts,
    tc: base.tc, tcs: (base.B.townCenter ?? []).filter((b) => b.progress >= 1),
    seen, hunt: true, far: A.eco.autoExpand, canBuild: A.eco.on && A.eco.autoBuild,
    afford: (cost: Cost, cat: AutoCat, hold = true) => claim(A, p.res, cat, cost, FLOOR_OF[cat](A), hold),
    log: () => {},
  };
  return c;
}

export const isSoldier = (u: Unit) => UNITS[u.type].military;
