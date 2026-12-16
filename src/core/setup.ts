// New-game creation: players, bases, and the per-match scattering of resources and wildlife.
import { Game } from './game';
import { W, H, N, type GameState, type Player, type Diplo, type AIState } from './types';
import type { GameSettings } from '../config/gameDefaults';
import { REGEN_PRESETS } from '../config/regen';
import { buildMap } from '../maps/terrain';
import { CIVS } from '../config/civilizations';
import { MAP } from '../config/map';
import { ECONOMY } from '../config/economy';
import { DIFFICULTIES } from '../config/aiDifficulty';
import { spawnBuilding, spawnUnit } from '../entities/factory';
import { placeCluster, spawnAnimals, scheduleRegen, findWildSpot } from '../resources/regen';
import { fellTree } from '../resources/gathering';
import { defaultAuto } from '../automation/state';

export const SAVE_VERSION = 2;

export function newAIState(n: number, time = 0): AIState {
  return { nextThink: time + 1, nextDiplo: time + 30, mode: 'build', targetPlayer: -1, attackAt: 0, attackStartSize: 0, opinion: new Array(n).fill(0), wallIdx: 0, wallDone: false, helpUntil: 0, lastRebalance: 0, sheltering: false, log: [] };
}

/** Place a Town Center, villagers and a scout for a player around (x,y). */
export function setupBase(g: Game, p: Player, x: number, y: number) {
  const s = g.s.settings;
  // clear trees under and around the Town Center
  for (let ty = y - 4; ty <= y + 4; ty++) for (let tx = x - 4; tx <= x + 4; tx++) {
    const i = ty * W + tx;
    if (tx > 0 && ty > 0 && tx < W - 1 && ty < H - 1 && g.s.treeKind[i]) { g.s.treeKind[i] = 0; g.s.treeWood[i] = 0; g.blocked[i] = 0; g.dirty.push(i); }
  }
  spawnBuilding(g, 'townCenter', p.id, x - 2, y - 2, true);
  p.retreatX = x + 0.5; p.retreatY = y + 3.5;
  for (let i = 0; i < s.startVillagers; i++) {
    const a = (i / s.startVillagers) * Math.PI * 2;
    const f = g.nearestFree(x + Math.cos(a) * 4, y + Math.sin(a) * 4, p.id, 6);
    if (f) spawnUnit(g, 'villager', p.id, f.x, f.y);
  }
  const f = g.nearestFree(x + 4.5, y + 4.5, p.id, 6);
  if (f) spawnUnit(g, 'scout', p.id, f.x, f.y);
}

function around(g: Game, x: number, y: number, dMin: number, dMax: number): { x: number; y: number } | null {
  for (let t = 0; t < 40; t++) {
    const a = g.rand() * Math.PI * 2, d = dMin + g.rand() * (dMax - dMin);
    const tx = Math.round(x + Math.cos(a) * d), ty = Math.round(y + Math.sin(a) * d);
    if (tx < 4 || ty < 4 || tx >= W - 4 || ty >= H - 4) continue;
    const i = ty * W + tx;
    if (g.map.terrain[i] !== 0 || g.blocked[i] || g.tileNode[i] || g.tileB[i]) continue;
    let crowded = false;
    for (const n of g.s.nodes) if (Math.abs(n.x - tx) < 4 && Math.abs(n.y - ty) < 4) { crowded = true; break; }
    if (!crowded) return { x: tx, y: ty };
  }
  return null;
}

export function createGame(settings: GameSettings, seed = (Math.random() * 2 ** 31) | 0): Game {
  const set: GameSettings = JSON.parse(JSON.stringify(settings));
  if (set.regenPreset !== 'custom') {
    const m = REGEN_PRESETS[set.regenPreset] ?? 1;
    set.regen = { trees: m, gold: m, stone: m, animals: m, berries: m };
  }
  const map = buildMap();
  const n = set.players.length;
  const passive = set.aiAggression <= 0;
  const diplo: Diplo[][] = [];
  for (let a = 0; a < n; a++) {
    diplo.push([]);
    for (let b = 0; b < n; b++) {
      const ta = set.players[a].team, tb = set.players[b].team;
      diplo[a].push(a === b || (ta > 0 && ta === tb) ? 'ally' : passive ? 'neutral' : 'war');
    }
  }
  const zero = () => ({ food: 0, wood: 0, gold: 0, stone: 0 });
  const players: Player[] = set.players.map((ps, i) => {
    const d = DIFFICULTIES[ps.difficulty] ?? DIFFICULTIES.normal;
    return {
      id: i, name: i === 0 ? `${CIVS[ps.civ].name} (You)` : `${CIVS[ps.civ].name}`, civ: ps.civ, color: ps.color, isAI: i > 0,
      personality: ps.personality, difficulty: ps.difficulty, team: ps.team, res: { ...set.startRes }, age: set.startAge, techs: {}, alive: true,
      startX: 0, startY: 0, retreatX: 0, retreatY: 0, diedAt: 0,
      stats: { gathered: zero(), spent: zero(), trained: 0, kills: 0, losses: 0, built: 0, razed: 0, lostBuildings: 0, healed: 0, ageTimes: [0, -1, -1], topKills: 0 },
      retreat: i === 0 ? JSON.parse(JSON.stringify(set.retreat)) : { enabled: d.retreats, thresholds: [0.15, 0.25, 0.3, 0.35], ranks: [ps.difficulty !== 'normal', true, true, true], types: {} },
    };
  });
  // duplicate civ names get a number so notifications stay clear
  players.forEach((p, i) => { if (i > 0 && players.some((q, j) => j !== i && q.civ === p.civ)) p.name += ` ${i + 1}`; });
  for (const p of players) for (let a = 1; a <= p.age; a++) p.stats.ageTimes[a] = 0;

  const state: GameState = {
    version: SAVE_VERSION, seed, rng: seed, time: 0, tick: 0, nextId: 1, settings: set, players, diplo,
    units: [], buildings: [], nodes: [], projectiles: [],
    treeWood: new Float32Array(N), treeKind: new Uint8Array(N), treeRegrow: new Float32Array(N), stumps: [],
    explored: new Uint8Array(N), ai: players.map((p) => (p.isAI ? newAIState(n) : null)), fallen: [], trade: [],
    prices: { food: 100, wood: 100, stone: 130 }, regenT: { gold: 0, stone: 0, animals: 0, tick: 0 },
    outcome: '', outcomeShown: false, nextAutosave: 300, groups: [], auto: defaultAuto(), visible: new Uint8Array(N), alarm: null,
  };
  for (let i = 0; i < N; i++) if (map.forest[i]) { state.treeKind[i] = 1; state.treeWood[i] = ECONOMY.treeWood; }
  const g = new Game(state);

  // shuffle start positions between matches
  const starts = map.starts.slice();
  for (let i = starts.length - 1; i > 0; i--) { const j = g.randInt(0, i); [starts[i], starts[j]] = [starts[j], starts[i]]; }

  if (set.mode === 'battlefield') {
    // an open field for staged battles: two camps facing each other
    const cx = 96, cy = 96;
    for (let y = cy - 26; y <= cy + 26; y++) for (let x = cx - 26; x <= cx + 26; x++) { const i = y * W + x; if (state.treeKind[i]) { state.treeKind[i] = 0; state.treeWood[i] = 0; g.blocked[i] = g.map.terrain[i] === 4 || g.map.terrain[i] === 2 ? 1 : 0; } }
    players.forEach((p, i) => {
      const px = cx + (i % 2 ? 18 : -18), py = cy + (i > 1 ? 14 : -14) * (players.length > 2 ? 1 : 0);
      p.startX = px; p.startY = py;
      const f = g.nearestFree(px, py, p.id, 10) ?? { x: px, y: py };
      const tx = (f.x | 0) - 2, ty = (f.y | 0) - 2;
      spawnBuilding(g, 'castle', p.id, tx, ty, true);
      p.retreatX = tx + 2; p.retreatY = ty + 5.5;
      p.res = { food: 99999, wood: 99999, gold: 99999, stone: 99999 };
      p.age = 2;
    });
    set.dev.noAi = true; set.fog = false; set.devMode = true;
    g.rebuild();
    return g;
  }

  players.forEach((p, i) => { p.startX = starts[i].x; p.startY = starts[i].y; });

  // per-start guaranteed resources (same amounts for every start => balanced)
  const ps = MAP.perStart;
  for (const st of starts) {
    const put = (type: 'gold' | 'stone' | 'berries', count: number, dMin: number, dMax: number, amount: number) => {
      const c = around(g, st.x, st.y, dMin, dMax);
      if (c) placeCluster(g, type, c.x, c.y, count, amount);
    };
    put('berries', ps.berries, 7, 9, ECONOMY.berryBush);
    put('gold', ps.goldNear, 10, 13, ECONOMY.goldNode);
    put('stone', ps.stoneNear, 11, 14, ECONOMY.stoneNode);
    put('gold', ps.goldFar, 19, 25, ECONOMY.goldNode);
    put('stone', ps.stoneFar, 20, 27, ECONOMY.stoneNode);
    const d = around(g, st.x, st.y, 12, 17);
    if (d) for (let k = 0; k < ps.deer; k++) { const f = g.nearestFree(d.x + g.randInt(-2, 2), d.y + g.randInt(-2, 2), -1, 4); if (f) spawnUnit(g, 'deer', -1, f.x, f.y); }
    for (let k = 0; k < ps.boars; k++) { const b = around(g, st.x, st.y, 15, 22); if (b) spawnUnit(g, 'boar', -1, b.x + 0.5, b.y + 0.5); }
  }
  // bases (only for the players in this match)
  for (const p of players) setupBase(g, p, p.startX, p.startY);
  // extra resources spread fairly over the four quadrants
  const ex = MAP.extra;
  const spread = (count: number, fn: (q: number) => void) => { for (let k = 0; k < count; k++) fn(k % 4); };
  spread(ex.goldClusters, (q) => { const sp = findWildSpot(g, q, 18); if (sp) placeCluster(g, 'gold', sp.x, sp.y, 4, ECONOMY.goldNode); });
  spread(ex.stoneClusters, (q) => { const sp = findWildSpot(g, q, 18); if (sp) placeCluster(g, 'stone', sp.x, sp.y, 3, ECONOMY.stoneNode); });
  spread(ex.berryClusters, (q) => { const sp = findWildSpot(g, q, 16); if (sp) placeCluster(g, 'berries', sp.x, sp.y, 5, ECONOMY.berryBush); });
  spread(ex.deerHerds, (q) => { spawnAnimals(g, 'deer', 4, q); });
  spread(ex.boars, (q) => { spawnAnimals(g, 'boar', 1, q); });
  scheduleRegen(g);
  g.rebuild();
  return g;
}

export { fellTree };
