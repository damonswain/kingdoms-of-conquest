// Garrison capacities per stronghold type.
export const GARRISON_DEFAULTS = {
  capacity: { castle: 30, fortress: 20, townCenter: 15, watchtower: 5 } as Record<string, number>,
  /** Global multiplier applied on top (custom game setting). */
  capacityMult: 1,
};
export type GarrisonSettings = typeof GARRISON_DEFAULTS;
