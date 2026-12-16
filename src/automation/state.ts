// Kingdom management ("automation") state: what the player has delegated to advisors.
// Everything here is plain data and lives in GameState.auto, so it is saved with the game.
// Automation plays by the same rules as the player: it issues ordinary commands and pays
// ordinary costs. Nothing in this folder creates resources or units.
import type { Res } from '../core/types';

/** Spending categories, used by the shared resource manager (see budget.ts). */
export type AutoCat = 'defense' | 'villagers' | 'economy' | 'age' | 'military' | 'research' | 'expansion';
export const AUTO_CATS: AutoCat[] = ['defense', 'villagers', 'economy', 'age', 'military', 'research', 'expansion'];
export const CAT_NAMES: Record<AutoCat, string> = {
  defense: 'Emergency defense', villagers: 'Villager production', economy: 'Economic development', age: 'Age advancement',
  military: 'Military production', research: 'Research', expansion: 'Optional expansion',
};

/** The independently switchable management systems shown on the dashboard. */
export type AutoSys = 'eco' | 'army' | 'campaign' | 'defense' | 'research' | 'age';
export const AUTO_SYS: AutoSys[] = ['eco', 'army', 'campaign', 'defense', 'research', 'age'];
export const SYS_NAMES: Record<AutoSys, string> = { eco: 'Economy', army: 'Army production', campaign: 'Military campaign', defense: 'Defense', research: 'Research', age: 'Age advancement' };

export type Strategy = 'balanced' | 'economic' | 'siege' | 'suppression' | 'counter' | 'conquest' | 'harass';
export const STRATEGIES: Record<Strategy, { name: string; desc: string }> = {
  balanced: { name: 'Balanced assault', desc: 'Attack enemy forces and strategically important buildings.' },
  economic: { name: 'Economic disruption', desc: 'Prioritise villagers, farms, camps, mills and markets.' },
  siege: { name: 'Siege campaign', desc: 'Prioritise walls, towers, fortresses, castles and Town Centers; infantry and cavalry escort the siege engines.' },
  suppression: { name: 'Military suppression', desc: 'Hunt enemy armies, then their military production buildings.' },
  counter: { name: 'Defensive counterattack', desc: 'Hold near home until the enemy attacks, then strike back for a limited time.' },
  conquest: { name: 'Full conquest', desc: 'Keep attacking until the enemy is defeated or you cancel the campaign.' },
  harass: { name: 'Harassment', desc: 'Small raids on exposed targets; pull out before being overwhelmed.' },
};
export type CampaignPhase = 'idle' | 'assemble' | 'march' | 'attack' | 'retreat' | 'recover' | 'defend';

export interface AutoStatus { text: string; objective: string; units: number; need: string }

type ResMap = Record<Res, number>;
const zero = (): ResMap => ({ food: 0, wood: 0, gold: 0, stone: 0 });

export interface EcoAuto {
  on: boolean;
  /** Manage every villager that is not set to manual (otherwise only villagers assigned to the economy). */
  manageAll: boolean;
  trainVillagers: boolean;
  vilTarget: number;
  /** Automation limit only — never a population cap. 0 = no limit. */
  vilMax: number;
  vilEndless: boolean;
  /** 1 steady, 2 fast, 3 as fast as possible (Town Center queue depth and parallel projects). */
  growth: number;
  reserve: ResMap;
  autoBuild: boolean;
  autoResearch: boolean;
  autoExpand: boolean;
  autoRepair: boolean;
  /** Send idle scouts to look for deposits when none are known. */
  scout: boolean;
  preset: string; // key of ECO_PRESETS
  alloc: ResMap; // percentages used by the "custom" preset
  lastRebalance: number;
}

export interface ArmyAuto {
  on: boolean;
  mode: 'target' | 'percent' | 'continuous';
  preset: string;
  /** target mode: wanted number of each unit type. */
  targets: Record<string, number>;
  /** percent / continuous mode: relative share of each unit type. */
  shares: Record<string, number>;
  total: number;
  /** 2 high, 1 normal, 0 low. */
  priority: Record<string, number>;
  reserve: ResMap;
  maxQueue: number;
  autoBuildings: boolean;
  autoResearch: boolean;
  autoUpgrades: boolean;
  replace: boolean;
  /** Types whose target was reached once (only used when `replace` is off). */
  done: Record<string, boolean>;
  rally: { x: number; y: number } | null;
  /** Newly trained units join the automated army. */
  joinArmy: boolean;
}

/** A campaign hunting for an enemy whose last buildings and people are out of sight. */
export interface CampaignSearch {
  /** Map cell (SEARCH_CELL tiles square) each search group is heading for, -1 = none. */
  cells: number[];
  /** Game time each group was given its cell. */
  at: number[];
  /** Game time by which each group must have reached its cell. */
  by?: number[];
  /** Game time the army last walked through each cell (0 = never). */
  swept: number[];
  /** Where the target's buildings or people were last seen, newest first. */
  seen: { x: number; y: number }[];
}
export const emptySearch = (): CampaignSearch => ({ cells: [], at: [], swept: [], seen: [] });

export interface CampaignAuto {
  on: boolean;
  paused: boolean;
  target: number; // player id, -1 = none
  strategy: Strategy;
  /** 0 cautious, 1 normal, 2 relentless. */
  aggression: number;
  minSize: number;
  reinforce: boolean;
  /** Break off when the army has shrunk to this fraction of its strength at launch. */
  retreatBelow: number;
  protectVets: boolean;
  /** Health fraction below which a soldier of each rank is pulled out to heal. */
  vetThresholds: number[];
  phase: CampaignPhase;
  startSize: number;
  objId: number;
  objX: number;
  objY: number;
  until: number;
  note: string;
  search: CampaignSearch;
}

export interface DefenseAuto {
  on: boolean;
  /** Also use idle soldiers that have no assignment (they return to where they stood). */
  useIdle: boolean;
  shelter: boolean;
  repair: boolean;
  garrisonInjured: boolean;
  radius: number;
  areas: { x: number; y: number; r: number }[];
  build: { watchtower: boolean; walls: boolean; fortress: boolean; castle: boolean };
  maxTowers: number;
  /** "Staff defensive buildings": station archers in fortresses and castles so they fire more arrows. Off by default. */
  staff: {
    on: boolean;
    /** Archer occupancy to aim for: 0.25, 0.5, 0.75 or 1. */
    target: number;
    prefer: 'castle' | 'fortress';
    /** Largest percentage of the player's archers that may be stationed. */
    maxShare: number;
    /** Send the archers out again when the threat has gone. Off: they stay as a standing garrison. */
    release: boolean;
  };
  wallIdx: number;
  wallDone: boolean;
  sheltering: boolean;
}

export type TechKind = 'eco' | 'military' | 'defensive';
export interface ResearchAuto { on: boolean; eco: boolean; military: boolean; defensive: boolean; order: TechKind[]; reserve: ResMap }
export interface AgeAuto { on: boolean; feudal: boolean; castle: boolean }

export interface AutoState {
  paused: boolean;
  /** An automated unit given a manual order returns to automation when that task is finished. */
  resumeAfterManual: boolean;
  priorities: AutoCat[];
  reserved: Record<AutoCat, ResMap>;
  reservedPrev: Record<AutoCat, ResMap>;
  status: Record<AutoSys, AutoStatus>;
  nextThink: number;
  eco: EcoAuto;
  army: ArmyAuto;
  campaign: CampaignAuto;
  defense: DefenseAuto;
  research: ResearchAuto;
  age: AgeAuto;
}

// ------------------------------------------------------------------ presets
export const ECO_PRESETS: Record<string, { name: string; desc: string; alloc: ResMap | null }> = {
  auto: { name: 'Automatic balancing', desc: 'Adapts to your age, stockpiles and what the other advisors are waiting for.', alloc: null },
  balanced: { name: 'Balanced economy', desc: 'Food 40 · wood 30 · gold 20 · stone 10', alloc: { food: 40, wood: 30, gold: 20, stone: 10 } },
  expansion: { name: 'Rapid expansion', desc: 'Food and wood for villagers, farms and buildings.', alloc: { food: 50, wood: 40, gold: 5, stone: 5 } },
  military: { name: 'Military production', desc: 'Food and gold for soldiers.', alloc: { food: 40, wood: 20, gold: 35, stone: 5 } },
  castle: { name: 'Castle construction', desc: 'Stone for strongholds and walls.', alloc: { food: 25, wood: 25, gold: 10, stone: 40 } },
  food: { name: 'Food priority', desc: 'Food 60 · wood 20 · gold 10 · stone 10', alloc: { food: 60, wood: 20, gold: 10, stone: 10 } },
  wood: { name: 'Wood priority', desc: 'Food 25 · wood 55 · gold 10 · stone 10', alloc: { food: 25, wood: 55, gold: 10, stone: 10 } },
  gold: { name: 'Gold priority', desc: 'Food 25 · wood 20 · gold 45 · stone 10', alloc: { food: 25, wood: 20, gold: 45, stone: 10 } },
  stone: { name: 'Stone priority', desc: 'Food 25 · wood 20 · gold 10 · stone 45', alloc: { food: 25, wood: 20, gold: 10, stone: 45 } },
  custom: { name: 'Custom allocation', desc: 'Your own percentages.', alloc: null },
};

/** Army compositions as percentages. Unit lines are followed automatically after an upgrade. */
export const ARMY_PRESETS: Record<string, { name: string; mix: Record<string, number> }> = {
  balanced: { name: 'Balanced army', mix: { swordsman: 30, spearman: 15, archer: 25, knight: 15, lightCavalry: 5, monk: 5, catapult: 5 } },
  archers: { name: 'Archer-heavy army', mix: { archer: 60, spearman: 20, swordsman: 10, lightCavalry: 5, monk: 5 } },
  cavalry: { name: 'Cavalry-heavy army', mix: { knight: 45, lightCavalry: 30, archer: 15, spearman: 5, monk: 5 } },
  infantry: { name: 'Infantry-heavy army', mix: { swordsman: 50, spearman: 25, archer: 15, monk: 5, ram: 5 } },
  defensive: { name: 'Defensive army', mix: { spearman: 35, archer: 40, swordsman: 20, monk: 5 } },
  siege: { name: 'Siege army', mix: { swordsman: 30, spearman: 15, archer: 20, ram: 15, catapult: 15, monk: 5 } },
  custom: { name: 'Custom army', mix: {} },
};

export const PROTECT_DEFAULTS = [0.15, 0.25, 0.35, 0.45];

const noStatus = (): AutoStatus => ({ text: 'Off', objective: '', units: 0, need: '' });
function byCat<T>(f: () => T): Record<AutoCat, T> {
  const o = {} as Record<AutoCat, T>;
  for (const c of AUTO_CATS) o[c] = f();
  return o;
}

/** Fresh automation state: every system is off in a new game. */
export function defaultAuto(): AutoState {
  const st = {} as Record<AutoSys, AutoStatus>;
  for (const s of AUTO_SYS) st[s] = noStatus();
  const a: AutoState = {
    paused: false, resumeAfterManual: true, priorities: AUTO_CATS.slice(), reserved: byCat(zero), reservedPrev: byCat(zero), status: st, nextThink: 0,
    eco: {
      on: false, manageAll: true, trainVillagers: true, vilTarget: 40, vilMax: 120, vilEndless: false, growth: 2, reserve: { food: 0, wood: 50, gold: 0, stone: 0 },
      autoBuild: true, autoResearch: false, autoExpand: true, autoRepair: true, scout: true, preset: 'auto', alloc: { food: 40, wood: 30, gold: 20, stone: 10 }, lastRebalance: 0,
    },
    army: {
      on: false, mode: 'target', preset: 'balanced', targets: {}, shares: { ...ARMY_PRESETS.balanced.mix }, total: 40, priority: {}, reserve: { food: 100, wood: 100, gold: 0, stone: 0 },
      maxQueue: 6, autoBuildings: false, autoResearch: false, autoUpgrades: false, replace: true, done: {}, rally: null, joinArmy: false,
    },
    campaign: {
      on: false, paused: false, target: -1, strategy: 'balanced', aggression: 1, minSize: 15, reinforce: true, retreatBelow: 0.4, protectVets: true, vetThresholds: PROTECT_DEFAULTS.slice(),
      phase: 'idle', startSize: 0, objId: 0, objX: 0, objY: 0, until: 0, note: '', search: emptySearch(),
    },
    defense: {
      on: false, useIdle: true, shelter: true, repair: true, garrisonInjured: true, radius: 16, areas: [], build: { watchtower: false, walls: false, fortress: false, castle: false },
      maxTowers: 2, staff: { on: false, target: 0.5, prefer: 'castle', maxShare: 50, release: true }, wallIdx: 0, wallDone: false, sheltering: false,
    },
    research: { on: false, eco: true, military: true, defensive: true, order: ['eco', 'military', 'defensive'], reserve: { food: 150, wood: 100, gold: 50, stone: 0 } },
    age: { on: false, feudal: true, castle: true },
  };
  applyArmyPreset(a.army, 'balanced', 40);
  return a;
}

/** Turn an army preset into explicit targets and shares for a given army size. */
export function applyArmyPreset(a: ArmyAuto, preset: string, total = a.total) {
  const mix = ARMY_PRESETS[preset]?.mix;
  a.preset = preset; a.total = total;
  if (!mix || preset === 'custom') return;
  a.shares = { ...mix };
  a.targets = {};
  const sum = Object.values(mix).reduce((x, y) => x + y, 0) || 1;
  for (const t of Object.keys(mix)) a.targets[t] = Math.max(1, Math.round((total * mix[t]) / sum));
  a.done = {};
}

/** Fill in anything missing from an older save (or a hand-edited preset file). */
export function normalizeAuto(a: Partial<AutoState> | undefined): AutoState {
  const d = defaultAuto() as unknown as Record<string, unknown>;
  if (!a) return d as unknown as AutoState;
  const src = a as unknown as Record<string, unknown>;
  for (const k of Object.keys(d)) {
    const dv = d[k], sv = src[k];
    if (sv === undefined || sv === null) continue;
    if (dv && typeof dv === 'object' && !Array.isArray(dv) && typeof sv === 'object' && !Array.isArray(sv)) {
      const out = dv as Record<string, unknown>, inn = sv as Record<string, unknown>;
      for (const kk of Object.keys(inn)) {
        const dvv = out[kk], svv = inn[kk];
        if (dvv && typeof dvv === 'object' && !Array.isArray(dvv) && svv && typeof svv === 'object' && !Array.isArray(svv) && !['targets', 'shares', 'priority', 'done'].includes(kk)) out[kk] = { ...(dvv as object), ...(svv as object) };
        else if (svv !== undefined) out[kk] = svv;
      }
    } else d[k] = sv;
  }
  const out = d as unknown as AutoState;
  // priorities must be a permutation of the known categories
  const pr = out.priorities.filter((c, i, arr) => AUTO_CATS.includes(c) && arr.indexOf(c) === i);
  for (const c of AUTO_CATS) if (!pr.includes(c)) pr.push(c);
  out.priorities = pr;
  const S = out.defense.staff;
  if (![0.25, 0.5, 0.75, 1].includes(S.target)) S.target = 0.5;
  if (S.prefer !== 'fortress') S.prefer = 'castle';
  S.maxShare = Math.max(0, Math.min(100, Number(S.maxShare) || 0));
  return out;
}

/** The part of the automation state a preset file carries (settings, not live progress). */
export function exportPreset(a: AutoState): string {
  const c = JSON.parse(JSON.stringify(a)) as AutoState;
  return JSON.stringify({ kind: 'koc-automation', version: 1, resumeAfterManual: c.resumeAfterManual, priorities: c.priorities, eco: c.eco, army: c.army, campaign: { ...c.campaign, on: false, phase: 'idle', target: -1, search: emptySearch() }, defense: { ...c.defense, areas: [], wallIdx: 0, wallDone: false, sheltering: false }, research: c.research, age: c.age });
}

/** Apply a preset. Returns an error message or ''. Live campaigns and protected areas are kept. */
export function importPreset(a: AutoState, json: string): string {
  let o: Record<string, unknown>;
  try { o = JSON.parse(json); } catch { return 'That is not a valid preset file.'; }
  if (!o || o.kind !== 'koc-automation') return 'That is not a Kingdoms of Conquest automation preset.';
  const live = { target: a.campaign.target, on: a.campaign.on, phase: a.campaign.phase, areas: a.defense.areas, wallIdx: a.defense.wallIdx, wallDone: a.defense.wallDone };
  const n = normalizeAuto(o as Partial<AutoState>);
  a.resumeAfterManual = n.resumeAfterManual; a.priorities = n.priorities;
  a.eco = n.eco; a.army = n.army; a.research = n.research; a.age = n.age;
  a.campaign = { ...n.campaign, target: live.target, on: live.on, phase: live.phase, search: a.campaign.search ?? emptySearch() };
  a.defense = { ...n.defense, areas: live.areas, wallIdx: live.wallIdx, wallDone: live.wallDone };
  return '';
}
