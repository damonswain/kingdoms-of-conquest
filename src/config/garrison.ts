// Garrison capacities per stronghold type, and how garrisoned archers add to defensive fire.
import { GARRISON_ARCHERS } from './units';

export const GARRISON_DEFAULTS = {
  capacity: { castle: 30, fortress: 20, townCenter: 15, watchtower: 5 } as Record<string, number>,
  /** Global multiplier applied on top (custom game setting). */
  capacityMult: 1,
  /**
   * Arrow volleys. A defensive building always fires `baseArrows`; each occupancy threshold
   * reached by eligible garrisoned archers (archers / garrison capacity) adds one more, up to
   * `maxArrows`. Buildings not listed fire one arrow.
   */
  volley: {
    baseArrows: { watchtower: 1, fortress: 1, castle: 1, townCenter: 1 } as Record<string, number>,
    maxArrows: { watchtower: 1, fortress: 5, castle: 5, townCenter: 1 } as Record<string, number>,
    /** Fractions of the garrison capacity that must be filled with archers for each extra arrow. */
    thresholds: [0.25, 0.5, 0.75, 1],
    /** Unit types that count. Defaults to every unit with `garrisonFire` in units.ts. */
    eligible: GARRISON_ARCHERS.slice(),
    /** Damage of each extra arrow as a fraction of the building's normal arrow. */
    extraDamageMult: 1,
    /** Spread a volley over several enemies instead of firing every arrow at one. */
    multiTarget: true,
    /** Extra arrows take the rank damage multiplier of the archers behind them. Off: every arrow is a plain building arrow. */
    veteranDamage: false,
  },
};
export type GarrisonSettings = typeof GARRISON_DEFAULTS;
export type VolleySettings = GarrisonSettings['volley'];
