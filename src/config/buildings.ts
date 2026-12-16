// Building statistics. Healing rates and garrison capacities live in healing.ts / garrison.ts;
// `attack` is one arrow — how many arrows a building fires per attack is in garrison.ts (volley).
import type { Cost, Res } from '../core/types';

export interface BuildingCfg {
  name: string;
  w: number;
  h: number;
  hp: number;
  cost: Cost;
  buildTime: number; // seconds for one villager
  age: number;
  armor: number;
  pierceArmor: number;
  sight: number;
  cat: 'eco' | 'mil' | 'def';
  trains?: string[];
  drop?: Res[];
  attack?: { dmg: number; range: number; reload: number };
  wall?: boolean;
  gate?: boolean;
  walkable?: boolean;
  desc: string;
}

const b = (c: Partial<BuildingCfg> & Pick<BuildingCfg, 'name' | 'w' | 'h' | 'hp' | 'cost' | 'buildTime' | 'age' | 'cat' | 'desc'>): BuildingCfg => ({
  armor: 2, pierceArmor: 7, sight: 6, ...c,
});

export const BUILDINGS: Record<string, BuildingCfg> = {
  townCenter: b({ name: 'Town Center', w: 4, h: 4, hp: 2400, cost: { wood: 275, stone: 100 }, buildTime: 120, age: 2, cat: 'eco', sight: 9, armor: 3, pierceArmor: 8, trains: ['villager', 'scout'], drop: ['food', 'wood', 'gold', 'stone'], attack: { dmg: 6, range: 6, reload: 2 }, desc: 'Trains villagers, accepts all resources, advances ages and heals garrisoned soldiers. Ring its bell to call nearby villagers inside: every five of them add an arrow. Additional Town Centers unlock in the Castle Age.' }),
  house: b({ name: 'House', w: 2, h: 2, hp: 550, cost: { wood: 30 }, buildTime: 18, age: 0, cat: 'eco', sight: 3, desc: 'Not required for population. Each house (up to 10) gives villagers +1% gathering speed.' }),
  farm: b({ name: 'Farm', w: 3, h: 3, hp: 400, cost: { wood: 60 }, buildTime: 12, age: 0, cat: 'eco', sight: 2, walkable: true, desc: 'Renewable food. One villager per farm. Reseeds automatically.' }),
  mill: b({ name: 'Mill', w: 2, h: 2, hp: 800, cost: { wood: 100 }, buildTime: 25, age: 0, cat: 'eco', drop: ['food'], desc: 'Food drop-off. Researches farming technologies.' }),
  lumberCamp: b({ name: 'Lumber Camp', w: 2, h: 2, hp: 800, cost: { wood: 100 }, buildTime: 25, age: 0, cat: 'eco', drop: ['wood'], desc: 'Wood drop-off. Researches woodcutting technologies.' }),
  miningCamp: b({ name: 'Mining Camp', w: 2, h: 2, hp: 800, cost: { wood: 100 }, buildTime: 25, age: 0, cat: 'eco', drop: ['gold', 'stone'], desc: 'Gold and stone drop-off. Researches mining technologies.' }),
  barracks: b({ name: 'Barracks', w: 3, h: 3, hp: 1200, cost: { wood: 175 }, buildTime: 40, age: 0, cat: 'mil', trains: ['militia', 'swordsman', 'heavySwordsman', 'spearman', 'pikeman'], desc: 'Trains infantry.' }),
  archeryRange: b({ name: 'Archery Range', w: 3, h: 3, hp: 1200, cost: { wood: 175 }, buildTime: 40, age: 1, cat: 'mil', trains: ['archer', 'crossbowman'], desc: 'Trains archers.' }),
  stable: b({ name: 'Stable', w: 3, h: 3, hp: 1200, cost: { wood: 175 }, buildTime: 40, age: 1, cat: 'mil', trains: ['lightCavalry', 'knight'], desc: 'Trains cavalry.' }),
  blacksmith: b({ name: 'Blacksmith', w: 3, h: 3, hp: 1400, cost: { wood: 150 }, buildTime: 35, age: 1, cat: 'mil', desc: 'Researches attack and armour upgrades.' }),
  market: b({ name: 'Market', w: 3, h: 3, hp: 1400, cost: { wood: 175 }, buildTime: 40, age: 1, cat: 'eco', desc: 'Buy and sell resources. Required for trade agreements.' }),
  monastery: b({ name: 'Monastery', w: 3, h: 3, hp: 1400, cost: { wood: 175 }, buildTime: 40, age: 2, cat: 'mil', trains: ['monk'], desc: 'Trains monks. Researches healing technologies.' }),
  siegeWorkshop: b({ name: 'Siege Workshop', w: 3, h: 3, hp: 1400, cost: { wood: 200 }, buildTime: 45, age: 2, cat: 'mil', trains: ['ram', 'catapult'], desc: 'Builds battering rams and catapults.' }),
  watchtower: b({ name: 'Watchtower', w: 2, h: 2, hp: 600, cost: { wood: 100, stone: 125 }, buildTime: 45, age: 1, cat: 'def', sight: 9, armor: 3, pierceArmor: 9, attack: { dmg: 7, range: 7, reload: 1.6 }, desc: 'Defensive tower. Garrison 5, heals 0.5% per second. Always fires one arrow.' }),
  fortress: b({ name: 'Fortress', w: 3, h: 3, hp: 1800, cost: { wood: 200, stone: 350 }, buildTime: 90, age: 2, cat: 'def', sight: 10, armor: 5, pierceArmor: 10, attack: { dmg: 10, range: 8, reload: 1.2 }, desc: 'Intermediate stronghold. Garrison 20, heals 1.5% per second. Archers inside add arrows: up to five per attack.' }),
  castle: b({ name: 'Castle', w: 4, h: 4, hp: 4000, cost: { wood: 200, stone: 650 }, buildTime: 150, age: 2, cat: 'def', sight: 11, armor: 6, pierceArmor: 11, attack: { dmg: 14, range: 9, reload: 0.8 }, trains: ['longbowman', 'royalKnight', 'imperialSwordsman', 'berserker'], desc: 'Mighty stronghold. Trains your unique unit. Garrison 30, heals 2% per second. Archers inside add arrows: up to five per attack.' }),
  palisade: b({ name: 'Palisade Wall', w: 1, h: 1, hp: 150, cost: { wood: 3 }, buildTime: 5, age: 0, cat: 'def', sight: 2, armor: 2, pierceArmor: 6, wall: true, desc: 'Cheap wooden wall. Click and drag to build a line.' }),
  stoneWall: b({ name: 'Stone Wall', w: 1, h: 1, hp: 900, cost: { stone: 5 }, buildTime: 9, age: 2, cat: 'def', sight: 2, armor: 8, pierceArmor: 12, wall: true, desc: 'Strong stone wall. Click and drag to build a line.' }),
  gate: b({ name: 'Gate', w: 1, h: 1, hp: 700, cost: { wood: 30 }, buildTime: 15, age: 0, cat: 'def', sight: 3, armor: 5, pierceArmor: 10, wall: true, gate: true, desc: 'Lets you and your allies pass through walls. Blocks everyone else.' }),
};

/** Buildings that can garrison and heal soldiers. */
export const STRONGHOLDS = ['castle', 'fortress', 'townCenter', 'watchtower'];
