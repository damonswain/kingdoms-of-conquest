// Map settings. The terrain itself is built in src/maps/terrain.ts (fixed seed, so it is
// identical every match); the numbers here control what gets scattered on top each match.
export const MAP = {
  terrainSeed: 1337,
  starts: [ { x: 44, y: 44 }, { x: 212, y: 44 }, { x: 44, y: 212 }, { x: 212, y: 212 } ],
  startClear: 13, // forest-free radius around each start
  perStart: { berries: 6, goldNear: 5, goldFar: 4, stoneNear: 4, stoneFar: 3, deer: 4, boars: 2 },
  extra: { goldClusters: 12, stoneClusters: 8, berryClusters: 8, deerHerds: 8, boars: 8 },
  tilePx: 32,
};
