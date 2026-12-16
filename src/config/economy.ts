// Economy tuning: gathering rates (resources per game second per villager) and amounts.
export const ECONOMY = {
  rates: { berries: 0.34, farm: 0.36, carcass: 0.42, wood: 0.39, gold: 0.38, stone: 0.36 },
  carry: 10,
  treeWood: 100,
  goldNode: 800,
  stoneNode: 700,
  berryBush: 150,
  farmFood: 250,
  farmReseedCost: 30, // wood
  houseBonus: 0.01, // gather bonus per house
  houseBonusMax: 10, // houses counted
  repairCostFraction: 0.5, // of the building cost for a full repair
  repairRate: 12, // hp per second per villager
  tradeGoldPerMinute: 30, // per market (max 3) for each partner in a trade agreement
  marketLot: 100,
  marketFee: 0.3,
  /** Villagers that work one tree, bush, carcass or deposit tile comfortably; more look for another source nearby. */
  crowd: { tree: 2, berries: 3, carcass: 4, gold: 3, stone: 3 } as Record<string, number>,
};
