// Veteran progression — the signature feature.
// Ranks are LINEAR multipliers of base strength (Gold is 4x base, never 8x).
export const RANK_NAMES = ['Standard', 'Bronze', 'Silver', 'Gold'];
export const RANK_COLORS = ['#9aa0a6', '#c98a4b', '#d5dbe3', '#f5c542'];

export const VETERAN_DEFAULTS = {
  enabled: true,
  /** Lifetime kills needed for Bronze, Silver, Gold. */
  thresholds: [25, 50, 100],
  /** Health multiplier per rank (Standard, Bronze, Silver, Gold). */
  hpMult: [1, 2, 3, 4],
  /** Attack multiplier per rank. */
  atkMult: [1, 2, 3, 4],
  /** Do enemy villager kills count? */
  villagersCount: false,
  /** Do destroyed buildings count? */
  buildingsCount: false,
  /** Do AI soldiers earn ranks? */
  aiRanks: true,
  /** Optional extra bonuses PER RANK STEP (all 0 by default). */
  extraSpeed: 0, // fraction of movement speed
  extraRange: 0, // tiles (ranged units only)
  extraArmor: 0, // flat armour
  /** Generate medieval names for soldiers. */
  autoNames: true,
};
export type VeteranSettings = typeof VETERAN_DEFAULTS;
