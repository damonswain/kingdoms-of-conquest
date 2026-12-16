// Default custom-game settings, presets and validation.
import { VETERAN_DEFAULTS, type VeteranSettings } from './veterans';
import { HEALING_DEFAULTS, type HealingSettings } from './healing';
import { GARRISON_DEFAULTS, type GarrisonSettings } from './garrison';
import { RETREAT_DEFAULTS } from './retreat';
import { CIVS, CIV_IDS, PLAYER_COLORS } from './civilizations';
import { PERSONALITIES } from './aiPersonalities';
import { DIFFICULTIES } from './aiDifficulty';
import type { Res } from '../core/types';
import { BUILDINGS } from './buildings';

export interface RetreatSettings {
  enabled: boolean;
  thresholds: number[];
  ranks: boolean[];
  types: Record<string, boolean>;
}

export interface PlayerSetup {
  civ: string;
  color: string;
  personality: string;
  difficulty: string;
  team: number; // 0 = no team; equal non-zero numbers start allied
}

export interface GameSettings {
  mode: 'conquest' | 'sandbox' | 'battlefield';
  preset: string;
  players: PlayerSetup[]; // players[0] is the human
  startRes: Record<Res, number>;
  startVillagers: number;
  startAge: number;
  // economy
  gatherSpeed: number;
  buildSpeed: number;
  trainSpeed: number;
  researchSpeed: number;
  regenPreset: string;
  regen: { trees: number; gold: number; stone: number; animals: number; berries: number };
  freeReseed: boolean;
  // combat
  healthMult: number;
  damageMult: number;
  moveSpeedMult: number;
  attackSpeedMult: number;
  fog: boolean;
  friendlyFire: boolean;
  aiAggression: number; // 0 = passive, 1 = normal, 2 = relentless
  maxPursuit: number; // tiles soldiers will chase from their post
  veteran: VeteranSettings;
  healing: HealingSettings;
  garrison: GarrisonSettings;
  retreat: RetreatSettings;
  diplomacy: { locked: boolean; aiAlliances: boolean; sharedVision: boolean; trading: boolean; alliedVictory: boolean };
  /** Optional, clearly disclosed AI gathering bonus. 1 = none. */
  aiResourceBonus: number;
  respawnDefeated: boolean;
  respawnDelay: number;
  omniscientStats: boolean;
  devMode: boolean;
  dev: { noAiAttacks: boolean; instantBuild: boolean; revealed: boolean; noAi: boolean };
}

const clone = <T>(o: T): T => JSON.parse(JSON.stringify(o));

export function defaultSettings(): GameSettings {
  return {
    mode: 'conquest',
    preset: 'classic',
    players: [
      { civ: 'english', color: CIVS.english.color, personality: 'balanced', difficulty: 'normal', team: 0 },
      { civ: 'french', color: CIVS.french.color, personality: 'balanced', difficulty: 'normal', team: 0 },
      { civ: 'hre', color: CIVS.hre.color, personality: 'defensive', difficulty: 'normal', team: 0 },
      { civ: 'vikings', color: CIVS.vikings.color, personality: 'aggressive', difficulty: 'normal', team: 0 },
    ],
    startRes: { food: 400, wood: 300, gold: 150, stone: 200 },
    startVillagers: 5,
    startAge: 0,
    gatherSpeed: 1,
    buildSpeed: 1,
    trainSpeed: 1,
    researchSpeed: 1,
    regenPreset: 'normal',
    regen: { trees: 1, gold: 1, stone: 1, animals: 1, berries: 1 },
    freeReseed: false,
    healthMult: 1,
    damageMult: 1,
    moveSpeedMult: 1,
    attackSpeedMult: 1,
    fog: true,
    friendlyFire: false,
    aiAggression: 1,
    maxPursuit: 12,
    veteran: clone(VETERAN_DEFAULTS),
    healing: clone(HEALING_DEFAULTS),
    garrison: clone(GARRISON_DEFAULTS),
    retreat: clone(RETREAT_DEFAULTS),
    diplomacy: { locked: false, aiAlliances: true, sharedVision: true, trading: true, alliedVictory: true },
    aiResourceBonus: 1,
    respawnDefeated: false,
    respawnDelay: 600,
    omniscientStats: false,
    devMode: false,
    dev: { noAiAttacks: false, instantBuild: false, revealed: false, noAi: false },
  };
}

/** Presets only override what differs from the defaults. Player setup is preserved. */
export const PRESETS: Record<string, { name: string; desc: string; apply: (s: GameSettings) => void }> = {
  classic: { name: 'Classic', desc: 'Normal resources, balanced AI and standard rank progression.', apply: () => {} },
  epic: {
    name: 'Epic Wars', desc: 'Faster resources, faster training and massive armies.',
    apply: (s) => { s.gatherSpeed = 2; s.trainSpeed = 2.5; s.buildSpeed = 1.5; s.researchSpeed = 1.5; s.regenPreset = 'fast'; s.startRes = { food: 1000, wood: 800, gold: 500, stone: 400 }; s.startVillagers = 10; },
  },
  heroic: {
    name: 'Heroic Kingdoms', desc: 'Lower veteran kill thresholds and stronger healing.',
    apply: (s) => { s.veteran.thresholds = [8, 20, 40]; s.healing.rates = { castle: 0.04, fortress: 0.03, townCenter: 0.02, watchtower: 0.01 }; s.healing.monkRate = 0.025; s.retreat.enabled = true; },
  },
  peaceful: {
    name: 'Peaceful Builder', desc: 'Passive AI, plentiful resources and an emphasis on construction.',
    apply: (s) => { s.mode = 'sandbox'; s.aiAggression = 0; s.startRes = { food: 2000, wood: 2000, gold: 1500, stone: 1500 }; s.regenPreset = 'veryfast'; s.buildSpeed = 2; s.freeReseed = true; s.startVillagers = 10; },
  },
  hardcore: {
    name: 'Hardcore', desc: 'Slow resources, slower healing and aggressive AI.',
    apply: (s) => { s.gatherSpeed = 0.75; s.regenPreset = 'slow'; s.aiAggression = 1.6; s.healing.rates = { castle: 0.01, fortress: 0.0075, townCenter: 0.005, watchtower: 0.0025 }; s.healing.monkRate = 0.006; s.startRes = { food: 250, wood: 200, gold: 50, stone: 100 }; for (let i = 1; i < s.players.length; i++) { s.players[i].difficulty = 'hard'; s.players[i].personality = 'aggressive'; } },
  },
};

export function applyPreset(current: GameSettings, id: string): GameSettings {
  const s = defaultSettings();
  s.players = clone(current.players);
  s.devMode = current.devMode;
  if (current.mode !== 'battlefield') s.mode = current.mode;
  s.preset = id;
  PRESETS[id]?.apply(s);
  return s;
}

/** Returns a list of human-readable problems; empty = valid. Also clamps obvious ranges. */
/** A problem with the settings: a readable message and, when it concerns one field, that field's path (e.g. `startRes.food`). */
export interface SettingsProblem { msg: string; path?: string }

const SPEED_LABELS: Record<string, string> = {
  gatherSpeed: 'Gathering speed', buildSpeed: 'Construction speed', trainSpeed: 'Training speed', researchSpeed: 'Research speed',
  healthMult: 'Global health', damageMult: 'Global damage', moveSpeedMult: 'Movement speed', attackSpeedMult: 'Attack speed',
};
const REGEN_LABELS: Record<string, string> = { trees: 'Tree regrowth', gold: 'Gold regeneration', stone: 'Stone regeneration', animals: 'Animal respawn', berries: 'Berry regrowth' };
const RANKS = ['Standard', 'Bronze', 'Silver', 'Gold'];
const bname = (k: string) => BUILDINGS[k]?.name ?? k;

/** Every problem with the settings, with readable labels and the path of the field at fault. */
export function settingsProblems(s: GameSettings): SettingsProblem[] {
  const err: SettingsProblem[] = [];
  const num = (v: unknown, lo: number, hi: number, label: string, path: string) => {
    if (typeof v !== 'number' || !isFinite(v) || v < lo || v > hi) err.push({ msg: `${label} must be between ${lo} and ${hi}.`, path });
  };
  if (s.players.length < 1 || s.players.length > 4) err.push({ msg: 'A match needs 1 to 4 players.' });
  s.players.forEach((p, i) => {
    if (!CIV_IDS.includes(p.civ)) err.push({ msg: `Player ${i + 1} has an unknown civilization.`, path: `p${i}.civ` });
    if (i > 0 && !PERSONALITIES[p.personality]) err.push({ msg: `Player ${i + 1} has an unknown AI personality.`, path: `p${i}.personality` });
    if (i > 0 && !DIFFICULTIES[p.difficulty]) err.push({ msg: `Player ${i + 1} has an unknown difficulty.`, path: `p${i}.difficulty` });
  });
  const colors = new Set(s.players.map((p) => p.color.toLowerCase()));
  if (colors.size !== s.players.length) err.push({ msg: 'Every player needs a different colour.' });
  for (const r of ['food', 'wood', 'gold', 'stone'] as Res[]) num(s.startRes[r], 0, 1e6, `Starting ${r}`, `startRes.${r}`);
  num(s.startVillagers, 1, 200, 'Starting villagers', 'startVillagers');
  num(s.startAge, 0, 2, 'Starting age', 'startAge');
  for (const k of ['gatherSpeed', 'buildSpeed', 'trainSpeed', 'researchSpeed', 'healthMult', 'damageMult', 'moveSpeedMult', 'attackSpeedMult'] as const) num(s[k], 0.1, 20, SPEED_LABELS[k], k);
  num(s.aiAggression, 0, 3, 'AI aggression', 'aiAggression');
  num(s.maxPursuit, 1, 100, 'Pursuit distance', 'maxPursuit');
  num(s.aiResourceBonus, 0.25, 5, 'AI gathering bonus', 'aiResourceBonus');
  const t = s.veteran.thresholds;
  t.forEach((v, i) => num(v, 1, 100000, `${RANKS[i + 1]} rank (kills needed)`, `veteran.thresholds.${i}`));
  if (!(t[0] < t[1] && t[1] < t[2])) err.push({ msg: 'Rank thresholds must increase: Bronze < Silver < Gold.', path: 'veteran.thresholds.1' });
  s.veteran.hpMult.forEach((v, i) => num(v, 0.1, 100, `${RANKS[i]} health multiplier`, `veteran.hpMult.${i}`));
  s.veteran.atkMult.forEach((v, i) => num(v, 0.1, 100, `${RANKS[i]} damage multiplier`, `veteran.atkMult.${i}`));
  for (const k of Object.keys(s.healing.rates)) num(s.healing.rates[k], 0, 1, `${bname(k)} healing rate`, `healing.rates.${k}`);
  num(s.healing.monkRate, 0, 1, 'Monk healing rate', 'healing.monkRate');
  num(s.garrison.capacityMult, 0.1, 20, 'Garrison capacity multiplier', 'garrison.capacityMult');
  const v = s.garrison.volley;
  for (const k of Object.keys(v.baseArrows)) num(v.baseArrows[k], 1, 20, `${bname(k)}: arrows per attack`, `garrison.volley.baseArrows.${k}`);
  for (const k of Object.keys(v.maxArrows)) num(v.maxArrows[k], 1, 20, `${bname(k)}: most arrows per attack`, `garrison.volley.maxArrows.${k}`);
  v.thresholds.forEach((t, i) => num(t, 0.01, 1, `Archer occupancy threshold ${i + 1}`, `garrison.volley.thresholds.${i}`));
  if (v.thresholds.some((t, i) => i > 0 && t <= v.thresholds[i - 1])) err.push({ msg: 'Archer occupancy thresholds must increase.' });
  num(v.extraDamageMult, 0, 10, 'Damage of each extra arrow', 'garrison.volley.extraDamageMult');
  for (const k of Object.keys(v.villagersPerArrow)) num(v.villagersPerArrow[k], 1, 1000, `${bname(k)}: villagers per extra arrow`, `garrison.volley.villagersPerArrow.${k}`);
  num(s.garrison.bellRadius, 1, 300, 'Town bell reach', 'garrison.bellRadius');
  s.retreat.thresholds.forEach((v, i) => num(v, 0, 0.95, `${RANKS[i]} retreat threshold`, `retreat.thresholds.${i}`));
  for (const k of Object.keys(s.regen) as (keyof GameSettings['regen'])[]) num(s.regen[k], 0, 50, REGEN_LABELS[k] ?? k, `regen.${k}`);
  return err;
}

/** The settings' problems as messages ([] when the settings are valid). */
export function validateSettings(s: GameSettings): string[] { return settingsProblems(s).map((p) => p.msg); }

export { PLAYER_COLORS };
