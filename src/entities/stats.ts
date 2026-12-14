// Effective statistics. ALWAYS derived from base config + civ + tech + rank — the rank
// multiplier is applied exactly once to base values, so it can never compound.
import type { Game } from '../core/game';
import type { Unit, Building } from '../core/types';
import { UNITS } from '../config/units';
import { BUILDINGS, STRONGHOLDS } from '../config/buildings';
import { CIVS } from '../config/civilizations';
import type { GameSettings } from '../config/gameDefaults';

export interface UStats {
  maxHp: number;
  attack: number;
  armor: number;
  pierceArmor: number;
  range: number;
  minRange: number;
  speed: number;
  reload: number;
  sight: number;
}

const pick = (m: Record<string, number>, type: string, cls: string) => m[type] ?? m[cls] ?? 1;

/** Rank (0..3) for a lifetime kill count. */
export function rankFor(kills: number, s: GameSettings): number {
  if (!s.veteran.enabled) return 0;
  const t = s.veteran.thresholds;
  return kills >= t[2] ? 3 : kills >= t[1] ? 2 : kills >= t[0] ? 1 : 0;
}

export function unitStats(g: Game, u: { type: string; owner: number; rank: number }): UStats {
  const key = u.owner + '|' + u.type + '|' + u.rank;
  let st = g.statCache.get(key);
  if (st) return st;
  const cfg = UNITS[u.type];
  const s = g.s.settings;
  const v = s.veteran;
  if (u.owner < 0) {
    st = { maxHp: cfg.hp, attack: cfg.attack, armor: cfg.armor, pierceArmor: cfg.pierceArmor, range: cfg.range, minRange: 0, speed: cfg.speed, reload: cfg.reload, sight: cfg.sight };
  } else {
    const civ = CIVS[g.s.players[u.owner].civ];
    const m = g.mods[u.owner];
    const r = u.rank;
    const baseHp = cfg.hp * pick(civ.hpMult, u.type, cfg.cls);
    const baseAtk = cfg.attack * pick(civ.attackMult, u.type, cfg.cls) + (cfg.attack > 0 ? m.attack[cfg.cls] ?? 0 : 0);
    const arm = m.armor[cfg.cls] ?? 0;
    st = {
      maxHp: Math.round(baseHp * v.hpMult[r] * s.healthMult),
      attack: Math.round(baseAtk * v.atkMult[r] * s.damageMult * 100) / 100,
      armor: cfg.armor + arm + v.extraArmor * r,
      pierceArmor: cfg.pierceArmor + arm + v.extraArmor * r,
      range: cfg.range > 0 ? cfg.range * pick(civ.rangeMult, u.type, cfg.cls) + v.extraRange * r : 0,
      minRange: cfg.minRange ?? 0,
      speed: cfg.speed * s.moveSpeedMult * (cfg.cls === 'villager' ? m.vilSpeed : 1) * (1 + v.extraSpeed * r),
      reload: cfg.reload / s.attackSpeedMult,
      sight: cfg.sight,
    };
  }
  g.statCache.set(key, st);
  return st;
}

export function buildingMaxHp(g: Game, b: { type: string; owner: number }): number {
  const cfg = BUILDINGS[b.type];
  const m = g.mods[b.owner];
  const civ = CIVS[g.s.players[b.owner].civ];
  return Math.round(cfg.hp * (cfg.wall ? m.wallHp * civ.wallHp : m.buildingHp));
}

export function buildingAttack(g: Game, b: Building): number {
  const cfg = BUILDINGS[b.type];
  if (!cfg.attack) return 0;
  return cfg.attack.dmg * g.mods[b.owner].buildingAttack * CIVS[g.s.players[b.owner].civ].buildingAttack * g.s.settings.damageMult;
}

export function garrisonCapacity(g: Game, b: Building): number {
  const base = g.s.settings.garrison.capacity[b.type] ?? 0;
  return Math.floor(base * g.s.settings.garrison.capacityMult * g.mods[b.owner].garrisonCap);
}

/** Fraction of max health restored per second inside this building. */
export function healRate(g: Game, b: Building): number {
  return (g.s.settings.healing.rates[b.type] ?? 0) * g.mods[b.owner].garrisonHeal;
}

export const isStronghold = (type: string) => STRONGHOLDS.includes(type);
export const isMilitary = (u: Unit) => UNITS[u.type].military;
export const isVillager = (u: Unit) => u.type === 'villager';
