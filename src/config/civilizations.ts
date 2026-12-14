// Civilizations. To add one: add an entry here, a name list in names.ts, and
// (optionally) a unique unit in units.ts with `unique: '<civ id>'`.
// Multiplier keys may be a unit type ('knight') or a unit class ('infantry').

export interface CivCfg {
  name: string;
  color: string;
  specialty: string;
  unique: string;
  bonusText: string[];
  hpMult: Record<string, number>;
  attackMult: Record<string, number>;
  rangeMult: Record<string, number>;
  trainSpeed: Record<string, number>; // >1 = faster
  gather: Partial<Record<'food' | 'wood' | 'gold' | 'stone' | 'farm', number>>;
  techCost: Record<string, number>; // by tech tag
  wallHp: number;
  buildingAttack: number;
  /** Architectural style used by the building renderer. */
  style: { wall: string; roof: string; trim: string; roofShape: 'gable' | 'pointed' | 'steep' | 'turf' };
}

const base = { hpMult: {}, attackMult: {}, rangeMult: {}, trainSpeed: {}, gather: {}, techCost: {}, wallHp: 1, buildingAttack: 1 };

export const CIVS: Record<string, CivCfg> = {
  english: {
    ...base, name: 'English', color: '#c8372d', specialty: 'Archers and defensive warfare', unique: 'longbowman',
    bonusText: ['Archers have +15% range', 'Farms produce food 10% faster', 'Defensive buildings deal +10% damage', 'Unique unit: Longbowman'],
    rangeMult: { archer: 1.15 }, gather: { farm: 1.1 }, buildingAttack: 1.1,
    style: { wall: '#d9cdb4', roof: '#8a4a32', trim: '#5b3d28', roofShape: 'gable' },
  },
  french: {
    ...base, name: 'French', color: '#2f62c9', specialty: 'Heavy cavalry', unique: 'royalKnight',
    bonusText: ['Knights have +15% health', 'Cavalry trains 15% faster', 'Cavalry technologies cost 10% less', 'Unique unit: Royal Knight'],
    hpMult: { knight: 1.15, royalKnight: 1.15 }, trainSpeed: { cavalry: 1.15 }, techCost: { cavalry: 0.9 },
    style: { wall: '#e4dccb', roof: '#46597a', trim: '#6a6a72', roofShape: 'pointed' },
  },
  hre: {
    ...base, name: 'Holy Roman Empire', color: '#d9b021', specialty: 'Heavy infantry, mining and fortifications', unique: 'imperialSwordsman',
    bonusText: ['Infantry has +15% health', 'Villagers gather gold and stone 10% faster', 'Walls have +20% health', 'Unique unit: Imperial Swordsman'],
    hpMult: { infantry: 1.15 }, gather: { gold: 1.1, stone: 1.1 }, wallHp: 1.2,
    style: { wall: '#b9b3a6', roof: '#4a3b33', trim: '#3a332e', roofShape: 'steep' },
  },
  vikings: {
    ...base, name: 'Vikings', color: '#2f9a4a', specialty: 'Aggressive infantry and wood gathering', unique: 'berserker',
    bonusText: ['Infantry deals +10% damage', 'Villagers gather wood 15% faster', 'Infantry trains 10% faster', 'Unique unit: Berserker'],
    attackMult: { infantry: 1.1 }, gather: { wood: 1.15 }, trainSpeed: { infantry: 1.1 },
    style: { wall: '#9a7850', roof: '#6f7f43', trim: '#4f3b24', roofShape: 'turf' },
  },
};

export const CIV_IDS = Object.keys(CIVS);
export const PLAYER_COLORS = ['#c8372d', '#2f62c9', '#d9b021', '#2f9a4a', '#8e44ad', '#e67e22', '#17a2a2', '#d6d6d6'];
