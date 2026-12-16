// AI difficulty. No level receives free resources: `ecoRate` below 1 is a HANDICAP on Easy.
// (A separate, clearly labelled "AI resource bonus" custom setting exists and defaults to none.)
export interface DifficultyCfg {
  name: string;
  think: number; // seconds between decisions (reaction time)
  ecoRate: number; // gathering efficiency
  vilTarget: number[]; // villagers per age
  maxArmy: number; // army size the AI aims for at most (not a population cap)
  attackSizeMult: number;
  retreats: boolean; // uses veteran retreat + stronghold healing
  shelters: boolean; // garrisons villagers when raided
  /** Archer occupancy the AI aims for in a threatened fortress or castle (0 = never mans them). */
  staffTarget: number;
  target: 'random' | 'nearest' | 'weakest';
  counters: boolean; // composes armies to counter the enemy
  regroup: number; // retreat home when army falls below this fraction
  /** Keeps the Town Centers training villagers while it saves for the next age (Easy stops and waits). */
  boom: boolean;
  /** Most barracks, archery ranges and stables it will run (more are built only while all are busy). */
  prod: number;
  /** Extra Town Centers beyond the personality's, once in the Castle Age. */
  extraTCs: number;
}
export const DIFFICULTIES: Record<string, DifficultyCfg> = {
  easy: { name: 'Easy', think: 4, ecoRate: 0.8, vilTarget: [12, 20, 26], maxArmy: 25, attackSizeMult: 0.7, retreats: false, shelters: false, staffTarget: 0, target: 'random', counters: false, regroup: 0.15, boom: false, prod: 3, extraTCs: 0 },
  normal: { name: 'Normal', think: 2.5, ecoRate: 1, vilTarget: [16, 28, 38], maxArmy: 50, attackSizeMult: 1, retreats: true, shelters: false, staffTarget: 0.5, target: 'nearest', counters: false, regroup: 0.25, boom: true, prod: 4, extraTCs: 0 },
  hard: { name: 'Hard', think: 1.5, ecoRate: 1, vilTarget: [20, 36, 50], maxArmy: 90, attackSizeMult: 1.4, retreats: true, shelters: true, staffTarget: 0.75, target: 'weakest', counters: true, regroup: 0.3, boom: true, prod: 6, extraTCs: 0 },
  expert: { name: 'Expert', think: 1, ecoRate: 1, vilTarget: [22, 42, 64], maxArmy: 140, attackSizeMult: 1.8, retreats: true, shelters: true, staffTarget: 1, target: 'weakest', counters: true, regroup: 0.35, boom: true, prod: 8, extraTCs: 1 },
};
