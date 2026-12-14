// Automatic retreat rules. Disabled until the player switches it on.
export const RETREAT_DEFAULTS = {
  enabled: false,
  /** Retreat when health falls below this fraction, per rank (Standard..Gold). */
  thresholds: [0.1, 0.15, 0.2, 0.25],
  /** Which ranks obey the rule. */
  ranks: [true, true, true, true],
  /** Per unit type opt-out, e.g. { ram: false }. Missing = follows the rule. */
  types: {} as Record<string, boolean>,
};
