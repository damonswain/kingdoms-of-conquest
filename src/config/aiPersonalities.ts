// AI personalities. Multipliers are relative to the difficulty baseline.
export interface PersonalityCfg {
  name: string;
  desc: string;
  vilMult: number; // villager target
  armyMult: number; // army size target
  attackSize: number; // soldiers needed before attacking (scaled by difficulty)
  firstAttack: number; // earliest attack, game seconds
  attackCooldown: number; // seconds between attacks
  towers: number;
  castles: number;
  fortresses: number;
  walls: boolean;
  extraTCs: number;
  techWeight: number; // how eagerly it researches (0..1)
  friendliness: number; // opinion offset in diplomacy
  /** Largest share of its archers the AI will station inside threatened strongholds. */
  archerShare: number;
  /** Soldiers trained in the Dark Age before the savings for the next age come first (0 = none). Scaled by difficulty. */
  rush: number;
  /** Small early attacks go for the enemy's workers away from its towers instead of its Town Center. */
  raid: boolean;
}
export const PERSONALITIES: Record<string, PersonalityCfg> = {
  balanced: { name: 'Balanced', desc: 'Develops economy and military at similar rates.', vilMult: 1, armyMult: 1, attackSize: 14, firstAttack: 600, attackCooldown: 240, towers: 1, castles: 1, fortresses: 0, walls: false, extraTCs: 1, techWeight: 0.6, friendliness: 0, archerShare: 0.5, rush: 0, raid: false },
  aggressive: { name: 'Aggressive', desc: 'Attacks early and frequently.', vilMult: 0.95, armyMult: 1.3, attackSize: 6, firstAttack: 360, attackCooldown: 150, towers: 0, castles: 1, fortresses: 0, walls: false, extraTCs: 0, techWeight: 0.4, friendliness: -25, archerShare: 0.3, rush: 6, raid: true },
  defensive: { name: 'Defensive', desc: 'Builds walls, towers, fortresses and castles.', vilMult: 1, armyMult: 0.9, attackSize: 22, firstAttack: 960, attackCooldown: 360, towers: 4, castles: 2, fortresses: 2, walls: true, extraTCs: 0, techWeight: 0.7, friendliness: 10, archerShare: 0.8, rush: 0, raid: false },
  economic: { name: 'Economic', desc: 'Prioritises resources, villagers, technologies and trade.', vilMult: 1.35, armyMult: 0.8, attackSize: 20, firstAttack: 900, attackCooldown: 330, towers: 1, castles: 1, fortresses: 0, walls: false, extraTCs: 1, techWeight: 1, friendliness: 20, archerShare: 0.5, rush: 0, raid: false },
  expansionist: { name: 'Expansionist', desc: 'Builds multiple settlements and expands territory.', vilMult: 1.2, armyMult: 1, attackSize: 16, firstAttack: 720, attackCooldown: 270, towers: 2, castles: 1, fortresses: 1, walls: false, extraTCs: 3, techWeight: 0.5, friendliness: -5, archerShare: 0.4, rush: 0, raid: false },
};
