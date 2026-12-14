// Healing rates: fraction of MAXIMUM health restored per game second.
export const HEALING_DEFAULTS = {
  rates: { castle: 0.02, fortress: 0.015, townCenter: 0.01, watchtower: 0.005 } as Record<string, number>,
  /** Monk healing: fraction of the patient's maximum health per second. */
  monkRate: 0.012,
  monkRange: 3.5,
  /** When true monks prefer higher-ranked soldiers among the badly wounded. */
  monkRankPriority: true,
  /** Passive battlefield regeneration (fraction of max health per second). 0 = disabled. */
  passiveRegen: 0,
  /** Automatically release soldiers once fully healed. */
  autoRelease: false,
  /** Allies may garrison and heal inside each other's strongholds. */
  alliedStrongholds: false,
  /** Fraction of max health lost by garrisoned units when their stronghold is destroyed. */
  destructionDamage: 0,
};
export type HealingSettings = typeof HEALING_DEFAULTS;
