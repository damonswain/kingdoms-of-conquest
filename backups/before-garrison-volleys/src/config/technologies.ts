// Technologies and age advancement. Effects are data-driven; see core/mods.ts for how they apply.
import type { Cost } from '../core/types';

export const AGE_NAMES = ['Dark Age', 'Feudal Age', 'Castle Age'];

/** AGES[i] = requirements to advance INTO age i. */
export const AGES: { cost: Cost; time: number }[] = [
  { cost: {}, time: 0 },
  { cost: { food: 500, gold: 100 }, time: 80 },
  { cost: { food: 800, gold: 300 }, time: 110 },
];

export interface TechEffect {
  gather?: Partial<Record<'food' | 'wood' | 'gold' | 'stone' | 'farm', number>>; // additive fraction
  carry?: number;
  vilSpeed?: number;
  buildSpeed?: number;
  attack?: Record<string, number>; // flat, by unit class
  armor?: Record<string, number>; // flat melee + pierce, by unit class
  wallHp?: number;
  buildingHp?: number;
  buildingAttack?: number;
  garrisonHeal?: number;
  garrisonCap?: number;
  farmFood?: number;
  upgrade?: { from: string; to: string }; // converts existing units, preserving identity
}

export interface TechCfg {
  name: string;
  building: string;
  age: number;
  cost: Cost;
  time: number;
  requires?: string;
  tag?: string;
  fx: TechEffect;
  desc: string;
}

export const TECHS: Record<string, TechCfg> = {
  // ---- economy ----
  wood1: { name: 'Double-Bit Axe', building: 'lumberCamp', age: 1, cost: { food: 100, wood: 50 }, time: 25, fx: { gather: { wood: 0.2 } }, desc: 'Villagers gather wood 20% faster.' },
  wood2: { name: 'Bow Saw', building: 'lumberCamp', age: 2, cost: { food: 150, wood: 100 }, time: 40, requires: 'wood1', fx: { gather: { wood: 0.2 } }, desc: 'Villagers gather wood a further 20% faster.' },
  mine1: { name: 'Iron Picks', building: 'miningCamp', age: 1, cost: { food: 100, wood: 75 }, time: 30, fx: { gather: { gold: 0.15, stone: 0.15 } }, desc: 'Villagers mine gold and stone 15% faster.' },
  mine2: { name: 'Shaft Mining', building: 'miningCamp', age: 2, cost: { food: 200, wood: 150 }, time: 45, requires: 'mine1', fx: { gather: { gold: 0.15, stone: 0.15 } }, desc: 'Villagers mine a further 15% faster.' },
  farm1: { name: 'Horse Collar', building: 'mill', age: 1, cost: { food: 75, wood: 75 }, time: 25, fx: { gather: { farm: 0.15 }, farmFood: 75 }, desc: 'Farmers work 15% faster and farms hold +75 food.' },
  farm2: { name: 'Heavy Plough', building: 'mill', age: 2, cost: { food: 125, wood: 125 }, time: 40, requires: 'farm1', fx: { gather: { farm: 0.15 }, farmFood: 125 }, desc: 'Farmers work a further 15% faster and farms hold +125 food.' },
  carry1: { name: 'Wheelbarrow', building: 'townCenter', age: 1, cost: { food: 175, wood: 50 }, time: 45, fx: { carry: 5, vilSpeed: 0.1 }, desc: 'Villagers carry +5 resources and move 10% faster.' },
  carry2: { name: 'Hand Cart', building: 'townCenter', age: 2, cost: { food: 300, wood: 200 }, time: 55, requires: 'carry1', fx: { carry: 5, vilSpeed: 0.1 }, desc: 'Villagers carry a further +5 and move 10% faster.' },
  build1: { name: 'Treadmill Crane', building: 'townCenter', age: 1, cost: { food: 150, wood: 150 }, time: 40, fx: { buildSpeed: 0.3 }, desc: 'Villagers construct buildings 30% faster.' },
  // ---- military (blacksmith) ----
  infAtk1: { name: 'Forging', building: 'blacksmith', age: 1, cost: { food: 150 }, time: 35, fx: { attack: { infantry: 1 } }, desc: 'Infantry +1 attack.' },
  infAtk2: { name: 'Iron Casting', building: 'blacksmith', age: 2, cost: { food: 220, gold: 120 }, time: 50, requires: 'infAtk1', fx: { attack: { infantry: 2 } }, desc: 'Infantry +2 attack.' },
  arcAtk1: { name: 'Fletching', building: 'blacksmith', age: 1, cost: { food: 100, gold: 50 }, time: 35, fx: { attack: { archer: 1 } }, desc: 'Archers +1 attack.' },
  arcAtk2: { name: 'Bodkin Arrow', building: 'blacksmith', age: 2, cost: { food: 200, gold: 100 }, time: 50, requires: 'arcAtk1', fx: { attack: { archer: 2 } }, desc: 'Archers +2 attack.' },
  cavAtk1: { name: 'Lances', building: 'blacksmith', age: 1, cost: { food: 150, gold: 50 }, time: 35, tag: 'cavalry', fx: { attack: { cavalry: 1 } }, desc: 'Cavalry +1 attack.' },
  cavAtk2: { name: 'Tempered Steel', building: 'blacksmith', age: 2, cost: { food: 250, gold: 150 }, time: 50, requires: 'cavAtk1', tag: 'cavalry', fx: { attack: { cavalry: 2 } }, desc: 'Cavalry +2 attack.' },
  infArm1: { name: 'Scale Mail', building: 'blacksmith', age: 1, cost: { food: 100 }, time: 35, fx: { armor: { infantry: 1 } }, desc: 'Infantry +1 armour.' },
  infArm2: { name: 'Chain Mail', building: 'blacksmith', age: 2, cost: { food: 200, gold: 100 }, time: 50, requires: 'infArm1', fx: { armor: { infantry: 1 } }, desc: 'Infantry +1 armour.' },
  arcArm1: { name: 'Padded Armour', building: 'blacksmith', age: 1, cost: { food: 100 }, time: 35, fx: { armor: { archer: 1 } }, desc: 'Archers +1 armour.' },
  arcArm2: { name: 'Leather Armour', building: 'blacksmith', age: 2, cost: { food: 150, gold: 150 }, time: 50, requires: 'arcArm1', fx: { armor: { archer: 1 } }, desc: 'Archers +1 armour.' },
  cavArm1: { name: 'Barding', building: 'blacksmith', age: 1, cost: { food: 150 }, time: 35, tag: 'cavalry', fx: { armor: { cavalry: 1 } }, desc: 'Cavalry +1 armour.' },
  cavArm2: { name: 'Plate Barding', building: 'blacksmith', age: 2, cost: { food: 250, gold: 150 }, time: 50, requires: 'cavArm1', tag: 'cavalry', fx: { armor: { cavalry: 1 } }, desc: 'Cavalry +1 armour.' },
  // ---- unit line upgrades (identity, name, kills and rank are preserved) ----
  upSwordsman: { name: 'Upgrade: Swordsmen', building: 'barracks', age: 1, cost: { food: 100, gold: 40 }, time: 40, fx: { upgrade: { from: 'militia', to: 'swordsman' } }, desc: 'All Militia become Swordsmen, keeping their names, kills and ranks.' },
  upHeavySwordsman: { name: 'Upgrade: Heavy Swordsmen', building: 'barracks', age: 2, cost: { food: 200, gold: 120 }, time: 55, requires: 'upSwordsman', fx: { upgrade: { from: 'swordsman', to: 'heavySwordsman' } }, desc: 'All Swordsmen become Heavy Swordsmen, keeping their names, kills and ranks.' },
  upPikeman: { name: 'Upgrade: Pikemen', building: 'barracks', age: 2, cost: { food: 180, gold: 90 }, time: 50, fx: { upgrade: { from: 'spearman', to: 'pikeman' } }, desc: 'All Spearmen become Pikemen, keeping their names, kills and ranks.' },
  upCrossbowman: { name: 'Upgrade: Crossbowmen', building: 'archeryRange', age: 2, cost: { food: 150, gold: 125 }, time: 50, fx: { upgrade: { from: 'archer', to: 'crossbowman' } }, desc: 'All Archers become Crossbowmen, keeping their names, kills and ranks.' },
  // ---- defensive ----
  masonry: { name: 'Masonry', building: 'townCenter', age: 1, cost: { wood: 150, stone: 100 }, time: 45, fx: { buildingHp: 0.15, wallHp: 0.2 }, desc: 'Buildings +15% health, walls +20% health.' },
  fortified: { name: 'Fortified Walls', building: 'fortress', age: 2, cost: { wood: 200, stone: 200 }, time: 55, fx: { wallHp: 0.3, buildingHp: 0.1 }, desc: 'Walls +30% health, buildings +10% health.' },
  arrowslits: { name: 'Arrowslits', building: 'fortress', age: 2, cost: { food: 200, wood: 200 }, time: 50, fx: { buildingAttack: 0.25 }, desc: 'Defensive buildings deal +25% damage.' },
  herbal: { name: 'Herbal Medicine', building: 'monastery', age: 2, cost: { gold: 200 }, time: 45, fx: { garrisonHeal: 0.5 }, desc: 'Garrisoned soldiers heal 50% faster.' },
  quarters: { name: 'Great Halls', building: 'castle', age: 2, cost: { wood: 250, stone: 150 }, time: 50, fx: { garrisonCap: 0.5 }, desc: 'Strongholds hold 50% more garrisoned units.' },
};
