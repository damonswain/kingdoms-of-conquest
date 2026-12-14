// Per-player modifiers derived from researched technologies (recomputed, never saved).
import type { Player } from './types';
import { TECHS } from '../config/technologies';

export interface Mods {
  gather: { food: number; wood: number; gold: number; stone: number; farm: number };
  carry: number;
  vilSpeed: number;
  buildSpeed: number;
  attack: Record<string, number>;
  armor: Record<string, number>;
  wallHp: number;
  buildingHp: number;
  buildingAttack: number;
  garrisonHeal: number;
  garrisonCap: number;
  farmFood: number;
}

export function computeMods(p: Player): Mods {
  const m: Mods = {
    gather: { food: 1, wood: 1, gold: 1, stone: 1, farm: 1 }, carry: 0, vilSpeed: 1, buildSpeed: 1,
    attack: {}, armor: {}, wallHp: 1, buildingHp: 1, buildingAttack: 1, garrisonHeal: 1, garrisonCap: 1, farmFood: 0,
  };
  for (const id of Object.keys(p.techs)) {
    const fx = TECHS[id]?.fx;
    if (!fx) continue;
    if (fx.gather) for (const k of Object.keys(fx.gather) as (keyof Mods['gather'])[]) m.gather[k] += fx.gather[k] ?? 0;
    m.carry += fx.carry ?? 0;
    m.vilSpeed += fx.vilSpeed ?? 0;
    m.buildSpeed += fx.buildSpeed ?? 0;
    if (fx.attack) for (const k of Object.keys(fx.attack)) m.attack[k] = (m.attack[k] ?? 0) + fx.attack[k];
    if (fx.armor) for (const k of Object.keys(fx.armor)) m.armor[k] = (m.armor[k] ?? 0) + fx.armor[k];
    m.wallHp += fx.wallHp ?? 0;
    m.buildingHp += fx.buildingHp ?? 0;
    m.buildingAttack += fx.buildingAttack ?? 0;
    m.garrisonHeal += fx.garrisonHeal ?? 0;
    m.garrisonCap += fx.garrisonCap ?? 0;
    m.farmFood += fx.farmFood ?? 0;
  }
  return m;
}
