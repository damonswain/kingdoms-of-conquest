// Renewable resources. All times are GAME seconds and are divided by the
// regeneration speed multiplier of the chosen preset.
export const REGEN = {
  treeRegrowMin: 300, // 5 game minutes
  treeRegrowMax: 600, // 10 game minutes
  saplingGrow: 150, // planted trees
  plantCost: 10, // wood to plant a tree
  treeRefill: 0.02, // wood per second regained by partially cut trees
  forestSpreadPerMin: 12, // new trees sprouting inside original forest areas
  goldIntervalMin: 180,
  goldIntervalMax: 420,
  goldMinTotal: 12000, // below this a deposit appears immediately
  goldMaxTotal: 60000, // above this no new deposits appear
  stoneIntervalMin: 180,
  stoneIntervalMax: 420,
  stoneMinTotal: 9000,
  stoneMaxTotal: 45000,
  animalInterval: 90,
  deerTarget: 44,
  boarTarget: 16,
  berryDelay: 180, // seconds after depletion before a bush starts to regrow
  berryRate: 0.6, // food per second while regrowing
  settlementClearance: 14, // tiles away from any building for new deposits / animals
};

export const REGEN_PRESETS: Record<string, number> = { disabled: 0, slow: 0.5, normal: 1, fast: 2, veryfast: 4 };
