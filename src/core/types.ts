// Shared type definitions for the simulation. Everything in GameState must be
// serialisable (plain objects, arrays and typed arrays) so saving is trivial.
import type { GameSettings, RetreatSettings } from '../config/gameDefaults';
import type { AutoState } from '../automation/state';

/** Which of the player's advisors a unit is assigned to. */
export type AutoRole = 'eco' | 'army' | 'def';

export type Res = 'food' | 'wood' | 'gold' | 'stone';
export const RES: Res[] = ['food', 'wood', 'gold', 'stone'];
export type Cost = Partial<Record<Res, number>>;
export type Diplo = 'ally' | 'neutral' | 'war';
export type Stance = 'aggressive' | 'defensive' | 'stand' | 'passive';
export type Formation = 'line' | 'box' | 'column' | 'spread';

/** Fixed simulation timestep, in game seconds. */
export const TICK = 0.1;
export const W = 256;
export const H = 256;
export const N = W * H;

export type Order =
  | { t: 'move'; x: number; y: number; gx: number; gy: number; face?: number }
  /** pace: most tiles per second while marching with a group (attack-move keeps to the main body's pace); face: which way to face on arrival. */
  | { t: 'amove'; x: number; y: number; gx: number; gy: number; pace?: number; face?: number }
  | { t: 'attack'; id: number }
  | { t: 'hunt'; id: number }
  /** node = resource node id or farm building id (0 for a tree at tx,ty). phase 0 go, 1 work, 2 return */
  | { t: 'gather'; kind: Res; node: number; tx: number; ty: number; phase: number; drop: number; miss?: number; bad?: number; cut?: number; /** free tile beside the source to work from */ sx?: number; sy?: number }
  | { t: 'build'; id: number }
  | { t: 'repair'; id: number }
  | { t: 'garrison'; id: number }
  | { t: 'patrol'; x1: number; y1: number; x2: number; y2: number; leg: number }
  | { t: 'guard'; id: number }
  | { t: 'heal'; id: number }
  | { t: 'plant'; tx: number; ty: number; timer: number };

export interface Unit {
  id: number;
  type: string;
  owner: number; // -1 = wildlife
  x: number;
  y: number;
  px: number; // previous tick position (render interpolation)
  py: number;
  hp: number;
  // ---- persistent identity ----
  name: string;
  kills: number;
  rank: number; // 0 standard, 1 bronze, 2 silver, 3 gold
  born: number; // game time of creation
  dmgDealt: number;
  dmgTaken: number;
  killsByType: Record<string, number>;
  // ---- orders ----
  order: Order | null;
  queue: Order[];
  stance: Stance;
  path: number[] | null;
  pi: number;
  gk: number; // goal key of the current path
  repathAt: number;
  cd: number; // attack cooldown
  target: number; // auto-acquired target id
  hx: number; // home / anchor position
  hy: number;
  carry: number;
  carryKind: Res | null;
  inside: number; // building id when garrisoned
  retreating: boolean;
  noRetreat: boolean; // player overrode the retreat; wait until healthy again
  autoRetreat: boolean | null; // individual override of retreat rules
  face: number;
  moving: boolean;
  anim: number; // attack animation timer
  stuck: number;
  fx: number; // time of last promotion (for animation)
  healT: number; // time of last heal received
  timer: number; // work timer (gather/build)
  dead?: boolean;
  los?: boolean;
  solo?: boolean;
  fail?: number;
  role?: string; // AI bookkeeping
  // ---- kingdom management (human player only) ----
  auto?: AutoRole | ''; // assigned advisor ('' / undefined = none)
  manual?: boolean; // the player has reserved this unit for manual control
  ovr?: boolean; // an automated unit temporarily following a manual order
  postX?: number; // defensive post
  postY?: number;
  job?: string; // automation bookkeeping (front, heal, resp, ...)
  /** Building this archer was stationed in by an advisor or the AI to add arrows (id). */
  station?: number;
  /** The work a villager left to build or repair, taken up again when that job is done (or dropped by any other order). */
  resume?: Order;
  /** Called in by a town bell: which Town Center rang, and what to go back to at the all clear. */
  bell?: { tc: number; order: Order | null; queue: Order[]; ovr: boolean };
}

export interface QItem {
  kind: 'unit' | 'tech' | 'age';
  id: string;
  t: number;
  total: number;
  cost: Cost;
  auto?: boolean; // queued by army automation
}

export interface Building {
  id: number;
  type: string;
  owner: number;
  x: number; // top-left tile
  y: number;
  w: number;
  h: number;
  hp: number;
  progress: number; // 0..1, 1 = complete
  queue: QItem[];
  rallyX: number; // -1 = none
  rallyY: number;
  rallyId: number; // entity the rally point refers to (resource / stronghold)
  garrison: number[];
  autoRelease: boolean;
  cd: number;
  target: number;
  food: number; // farms
  seen: number; // bitmask of players that have seen it
  repairAcc: number;
  lastHit: number;
  dead?: boolean;
  repeat?: boolean; // keep re-queueing the last trained unit
  repeatId?: string;
  rallyMode?: '' | 'army' | 'def' | 'group'; // what new units do besides walking to the rally point
  rallyGroup?: number;
  /** The player released stationed archers by hand: advisors leave this building unstaffed until this game time. */
  staffHold?: number;
  /** Town Center only: the bell has been rung and the all clear has not been sounded. */
  bell?: boolean;
}

export type NodeType = 'gold' | 'stone' | 'berries' | 'carcass';
export interface ResNode {
  id: number;
  type: NodeType;
  x: number; // tile coordinates
  y: number;
  amount: number;
  max: number;
  regrowAt: number; // berries: time when replenishing starts
}

export interface Projectile {
  x: number;
  y: number;
  px: number;
  py: number;
  tx: number;
  ty: number;
  targetId: number;
  speed: number;
  atk: number;
  srcId: number;
  srcOwner: number;
  srcType: string; // unit type for bonus lookup ('' for buildings)
  fromBuilding: boolean;
  splash: number;
  kind: 'arrow' | 'bolt' | 'rock';
}

export interface PlayerStats {
  gathered: Record<Res, number>;
  spent: Record<Res, number>;
  trained: number;
  kills: number;
  losses: number;
  built: number;
  razed: number;
  lostBuildings: number;
  healed: number;
  ageTimes: number[]; // game time when each age was reached
  topKills: number;
}

export interface Player {
  id: number;
  name: string;
  civ: string;
  color: string;
  isAI: boolean;
  personality: string;
  difficulty: string;
  team: number;
  res: Record<Res, number>;
  age: number;
  techs: Record<string, boolean>;
  alive: boolean;
  startX: number;
  startY: number;
  stats: PlayerStats;
  retreat: RetreatSettings;
  retreatX: number; // safe rally point when no stronghold available
  retreatY: number;
  diedAt: number;
}

export interface AIState {
  nextThink: number;
  nextDiplo: number;
  mode: 'build' | 'attack' | 'defend' | 'retreat';
  targetPlayer: number;
  attackAt: number;
  attackStartSize: number;
  opinion: number[];
  wallIdx: number;
  wallDone: boolean;
  helpUntil: number;
  lastRebalance: number;
  sheltering: boolean;
  log: string[];
  /** Attack in progress: marching to the staging point (x,y) until `until`, then the assault. Absent in old saves. */
  march?: { x: number; y: number; until: number } | null;
  /** Siege in progress (see besiege in ai/ai.ts): where the army waits out of arrow range, the wall being broken (0 = none, -1 = not looked for yet), when it began. Absent in old saves. */
  siege?: { x: number; y: number; wall: number; since: number; checked: number } | null;
  /** The last attack found the enemy too strongly held without siege engines: build rams before the next one. Absent in old saves. */
  wantSiege?: boolean;
}

export interface FallenHero {
  name: string;
  type: string;
  civ: string;
  rank: number;
  kills: number;
  lived: number;
  diedAt: number;
}

export interface GameState {
  version: number;
  seed: number;
  rng: number;
  time: number;
  tick: number;
  nextId: number;
  settings: GameSettings;
  players: Player[];
  diplo: Diplo[][];
  units: Unit[];
  buildings: Building[];
  nodes: ResNode[];
  projectiles: Projectile[];
  treeWood: Float32Array;
  treeKind: Uint8Array; // 0 none, 1 tree, 2 stump, 3 sapling
  treeRegrow: Float32Array;
  stumps: number[];
  explored: Uint8Array; // human player's explored tiles
  ai: (AIState | null)[];
  fallen: FallenHero[];
  trade: [number, number][];
  prices: Record<string, number>;
  regenT: { gold: number; stone: number; animals: number; tick: number };
  outcome: '' | 'won' | 'lost';
  outcomeShown: boolean;
  nextAutosave: number;
  groups: number[][];
  auto: AutoState;
  /**
   * The human player's visible tiles as of the last fog update (every 4 ticks). Saved so a
   * loaded game sees exactly what the original saw; old saves recompute it on load.
   */
  visible?: Uint8Array;
  /** Where and when the human player was last attacked, and by whom (the Defense advisor and campaign read it). */
  alarm?: { x: number; y: number; t: number; by: number } | null;
}

export type GEvent =
  | { t: 'note'; msg: string; kind: string; x?: number; y?: number; /** lets the HUD merge a run of these (ui/notes.ts) */ group?: string; rank?: number; who?: string }
  | { t: 'sfx'; name: string; x: number; y: number }
  | { t: 'fx'; kind: string; x: number; y: number; rank?: number; utype?: string; owner?: number; face?: number; /** the building that fell, for its ruin */ btype?: string }
  | { t: 'alert'; x: number; y: number }
  | { t: 'dialog'; kind: 'alliance' | 'peace'; from: number }
  | { t: 'gameover'; won: boolean }
  | { t: 'autosave' };
