// Unit statistics. Edit freely — every number here is read at runtime.
// speed: tiles / game second. range: tiles (0 = melee). reload: seconds between attacks.
// bonus: damage multipliers against a target class or tag (keeps counters meaningful
// against veterans, because the multiplier scales with the attacker's damage).
import type { Cost } from '../core/types';

export type UnitClass = 'villager' | 'infantry' | 'archer' | 'cavalry' | 'siege' | 'monk' | 'animal';

export interface UnitCfg {
  name: string;
  cls: UnitClass;
  tags: string[]; // extra counter tags: light, heavy, spear
  hp: number;
  attack: number;
  range: number;
  minRange?: number;
  reload: number;
  speed: number;
  armor: number; // vs melee
  pierceArmor: number; // vs arrows / bolts / building fire
  sight: number;
  cost: Cost;
  trainTime: number;
  age: number; // 0 dark, 1 feudal, 2 castle
  military: boolean;
  bonus: Record<string, number>;
  projectile?: 'arrow' | 'bolt' | 'rock';
  splash?: number;
  onlyBuildings?: boolean;
  unique?: string; // civ id
  /** Mans the arrow slits when garrisoned: counts towards a fortress's or castle's extra arrows. */
  garrisonFire?: boolean;
  food?: number; // animals: food left as carcass
  desc: string;
}

const u = (c: Partial<UnitCfg> & Pick<UnitCfg, 'name' | 'cls' | 'hp' | 'attack' | 'speed' | 'cost' | 'trainTime' | 'age' | 'desc'>): UnitCfg => ({
  tags: [], range: 0, reload: 1.6, armor: 0, pierceArmor: 0, sight: 6, military: true, bonus: {}, ...c,
});

export const UNITS: Record<string, UnitCfg> = {
  villager: u({ name: 'Villager', cls: 'villager', hp: 40, attack: 3, reload: 1.5, speed: 2.0, sight: 5, cost: { food: 50 }, trainTime: 20, age: 0, military: false, bonus: { animal: 3 }, desc: 'Gathers resources, constructs and repairs buildings, plants trees.' }),
  scout: u({ name: 'Scout', cls: 'cavalry', tags: ['light'], hp: 45, attack: 4, reload: 1.5, speed: 3.6, pierceArmor: 2, sight: 10, cost: { food: 60 }, trainTime: 22, age: 0, desc: 'Fast explorer with a long line of sight. Weak in combat.' }),
  militia: u({ name: 'Militia', cls: 'infantry', tags: ['light'], hp: 40, attack: 5, speed: 2.0, cost: { food: 60, gold: 20 }, trainTime: 18, age: 0, desc: 'Basic Dark Age infantry.' }),
  swordsman: u({ name: 'Swordsman', cls: 'infantry', hp: 60, attack: 8, speed: 2.0, armor: 1, pierceArmor: 1, cost: { food: 60, gold: 20 }, trainTime: 20, age: 1, bonus: { light: 1.2 }, desc: 'Solid all-round infantry.' }),
  heavySwordsman: u({ name: 'Heavy Swordsman', cls: 'infantry', tags: ['heavy'], hp: 85, attack: 11, speed: 1.9, armor: 3, pierceArmor: 2, cost: { food: 70, gold: 30 }, trainTime: 24, age: 2, bonus: { light: 1.5 }, desc: 'Armoured infantry. Strong against ordinary infantry.' }),
  spearman: u({ name: 'Spearman', cls: 'infantry', tags: ['light', 'spear'], hp: 45, attack: 6, reload: 1.8, speed: 2.1, cost: { food: 35, wood: 25 }, trainTime: 18, age: 1, bonus: { cavalry: 2.5 }, desc: 'Cheap infantry. Counters cavalry.' }),
  pikeman: u({ name: 'Pikeman', cls: 'infantry', tags: ['spear'], hp: 60, attack: 8, reload: 1.8, speed: 2.1, armor: 1, pierceArmor: 1, cost: { food: 35, wood: 35 }, trainTime: 20, age: 2, bonus: { cavalry: 3 }, desc: 'Improved spearman. Strongly counters cavalry.' }),
  archer: u({ name: 'Archer', cls: 'archer', hp: 35, attack: 5, range: 5, reload: 1.8, speed: 2.1, sight: 7, cost: { wood: 25, gold: 45 }, trainTime: 22, age: 1, bonus: { light: 1.5 }, projectile: 'arrow', garrisonFire: true, desc: 'Ranged unit. Counters lightly armoured infantry; weak to cavalry.' }),
  crossbowman: u({ name: 'Crossbowman', cls: 'archer', hp: 45, attack: 8, range: 6, reload: 2.0, speed: 2.0, pierceArmor: 1, sight: 8, cost: { wood: 30, gold: 50 }, trainTime: 25, age: 2, bonus: { light: 1.5 }, projectile: 'bolt', garrisonFire: true, desc: 'Stronger ranged unit with longer reach.' }),
  lightCavalry: u({ name: 'Light Cavalry', cls: 'cavalry', tags: ['light'], hp: 70, attack: 7, reload: 1.5, speed: 3.4, pierceArmor: 2, sight: 8, cost: { food: 80 }, trainTime: 25, age: 1, bonus: { archer: 1.75, siege: 1.5, monk: 1.5 }, desc: 'Fast cavalry. Runs down archers and siege.' }),
  knight: u({ name: 'Knight', cls: 'cavalry', tags: ['heavy'], hp: 100, attack: 12, speed: 3.0, armor: 2, pierceArmor: 2, cost: { food: 60, gold: 75 }, trainTime: 30, age: 2, bonus: { archer: 1.5 }, desc: 'Heavy cavalry. Powerful, but countered by spears and pikes.' }),
  monk: u({ name: 'Monk', cls: 'monk', hp: 35, attack: 0, speed: 1.6, sight: 7, cost: { gold: 100 }, trainTime: 40, age: 2, desc: 'Heals nearby friendly soldiers. Cannot heal himself.' }),
  ram: u({ name: 'Battering Ram', cls: 'siege', hp: 180, attack: 35, reload: 4, speed: 1.2, pierceArmor: 30, sight: 4, cost: { wood: 160, gold: 75 }, trainTime: 40, age: 2, bonus: { building: 3 }, onlyBuildings: true, desc: 'Destroys buildings and walls. Nearly immune to arrows.' }),
  catapult: u({ name: 'Catapult', cls: 'siege', hp: 100, attack: 25, range: 8, minRange: 2, reload: 5, speed: 1.1, pierceArmor: 5, sight: 9, cost: { wood: 160, gold: 100 }, trainTime: 45, age: 2, bonus: { building: 3 }, projectile: 'rock', splash: 1.5, desc: 'Long-range siege with splash damage.' }),
  // ---- civilization unique units (trained at the Castle) ----
  longbowman: u({ name: 'Longbowman', cls: 'archer', hp: 45, attack: 8, range: 7, reload: 1.8, speed: 2.1, pierceArmor: 1, sight: 9, cost: { wood: 35, gold: 45 }, trainTime: 24, age: 2, bonus: { light: 1.5 }, projectile: 'arrow', garrisonFire: true, unique: 'english', desc: 'English unique unit. Outranges every other archer.' }),
  royalKnight: u({ name: 'Royal Knight', cls: 'cavalry', tags: ['heavy'], hp: 130, attack: 15, speed: 3.0, armor: 3, pierceArmor: 3, cost: { food: 75, gold: 90 }, trainTime: 32, age: 2, bonus: { archer: 1.5 }, unique: 'french', desc: 'French unique unit. The finest heavy cavalry.' }),
  imperialSwordsman: u({ name: 'Imperial Swordsman', cls: 'infantry', tags: ['heavy'], hp: 100, attack: 13, speed: 1.9, armor: 4, pierceArmor: 3, cost: { food: 75, gold: 40 }, trainTime: 26, age: 2, bonus: { light: 1.5 }, unique: 'hre', desc: 'Holy Roman unique unit. Heavily armoured line infantry.' }),
  berserker: u({ name: 'Berserker', cls: 'infantry', hp: 80, attack: 13, reload: 1.2, speed: 2.5, armor: 1, pierceArmor: 1, cost: { food: 70, gold: 35 }, trainTime: 22, age: 2, bonus: { light: 1.3 }, unique: 'vikings', desc: 'Viking unique unit. Fast, ferocious shock infantry.' }),
  // ---- wildlife ----
  deer: u({ name: 'Deer', cls: 'animal', hp: 20, attack: 0, speed: 2.6, cost: {}, trainTime: 0, age: 0, military: false, food: 140, desc: 'Wild deer. Hunt for food.' }),
  boar: u({ name: 'Wild Boar', cls: 'animal', hp: 60, attack: 5, reload: 1.8, speed: 2.4, cost: {}, trainTime: 0, age: 0, military: false, food: 300, desc: 'Dangerous when attacked. Yields a lot of food.' }),
};

/** Unit types that add arrows to a stronghold's volley when garrisoned (the default for new games). */
export const GARRISON_ARCHERS = Object.keys(UNITS).filter((t) => UNITS[t].garrisonFire);

/** Unit collision radius in tiles. */
export function unitRadius(type: string): number {
  const c = UNITS[type].cls;
  return c === 'siege' ? 0.48 : c === 'cavalry' ? 0.36 : 0.28;
}
