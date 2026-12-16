// Self-play matches between computer players with chosen personalities, civilizations and
// difficulties, and what each player did: first attack, army and villagers over time,
// buildings, ages, and how the match ended. Used by bench/personalities.bench.ts.
import { createGame, newAIState } from '../src/core/setup';
import { defaultSettings } from '../src/config/gameDefaults';
import { CIVS } from '../src/config/civilizations';
import { UNITS } from '../src/config/units';
import { BUILDINGS } from '../src/config/buildings';
import type { Game } from '../src/core/game';

export interface Seat { pers: string; civ: string; diff: string }
export interface SeatResult extends Seat {
  firstAttack: number; // game seconds, -1 = never
  army: number[]; // military units at each checkpoint
  vils: number[];
  buildings: number; // finished, not walls or farms
  walls: number;
  towers: number; // watchtowers + fortresses + castles
  tcs: number;
  ages: number[]; // minutes to feudal, castle (NaN = not reached)
  alive: boolean;
  worth: number;
  kills: number;
  losses: number;
  diedAt: number; // game seconds, -1 = alive
}
export interface MatchResult { seats: SeatResult[]; winner: number; decidedAt: number; endedAt: number; minutes: number }

/** Value of what a player owns: soldiers by cost and rank, villagers, finished buildings at a tenth of their cost. */
export function worth(g: Game, p: number) {
  let v = 0;
  for (const u of g.s.units) if (u.owner === p && !u.dead) { const c = UNITS[u.type].cost; v += ((c.food ?? 0) + (c.wood ?? 0) + (c.gold ?? 0)) * (1 + u.rank * 0.5); }
  for (const b of g.s.buildings) if (b.owner === p && !b.dead && b.progress >= 1) { const c = BUILDINGS[b.type].cost; v += ((c.wood ?? 0) + (c.stone ?? 0) + (c.gold ?? 0)) * 0.1; }
  return v;
}

export function setupMatch(seats: Seat[], seed: number, mut?: (g: Game) => void): Game {
  const s = defaultSettings();
  const base = s.players[0];
  s.players = seats.map((st, i) => ({ ...base, civ: st.civ, color: CIVS[st.civ].color, personality: st.pers, difficulty: st.diff, team: 0 }));
  // two players of one civilization need different colours
  const used = new Set<string>();
  const spare = ['#c03030', '#3050c0', '#30a040', '#d0a020', '#8040b0', '#20a0a0'];
  for (const p of s.players) { if (used.has(p.color.toLowerCase())) p.color = spare.find((c) => !used.has(c))!; used.add(p.color.toLowerCase()); }
  const g = createGame(s, seed);
  g.s.players[0].isAI = true;
  g.s.ai[0] = newAIState(seats.length);
  g.s.players[0].retreat = JSON.parse(JSON.stringify(g.s.players[1].retreat));
  mut?.(g);
  return g;
}

const CHECK = [10, 20, 30];

/**
 * Play a match to `minutes` (or until one player is left). `decided` notes the first time one
 * player holds more than three times the value of every rival, the point a match is decided.
 */
export function playMatch(seats: Seat[], seed: number, minutes = 30, mut?: (g: Game) => void): MatchResult {
  const g = setupMatch(seats, seed, mut);
  const n = seats.length;
  const first = new Array(n).fill(-1);
  const army: number[][] = seats.map(() => []), vils: number[][] = seats.map(() => []);
  let decidedAt = -1, endedAt = -1;
  const total = minutes * 600;
  for (let t = 1; t <= total; t++) {
    g.tick();
    if (t % 50 === 0) {
      for (let p = 0; p < n; p++) if (first[p] < 0 && g.s.ai[p]?.mode === 'attack') first[p] = g.s.time;
      if (decidedAt < 0 && t % 300 === 0) {
        const w = seats.map((_, p) => (g.s.players[p].alive ? worth(g, p) : 0));
        for (let p = 0; p < n; p++) if (w[p] > 0 && w.every((x, q) => q === p || x * 3 < w[p])) decidedAt = g.s.time;
      }
    }
    if (t % 6000 === 0 && CHECK.includes(t / 600)) {
      for (let p = 0; p < n; p++) {
        let a = 0, v = 0;
        for (const u of g.s.units) if (u.owner === p && !u.dead) { if (u.type === 'villager') v++; else if (UNITS[u.type].military) a++; }
        army[p].push(a); vils[p].push(v);
      }
    }
    if (g.s.players.filter((p) => p.alive).length <= 1) { endedAt = g.s.time; break; }
  }
  while (army[0].length < CHECK.length) for (let p = 0; p < n; p++) { army[p].push(army[p][army[p].length - 1] ?? 0); vils[p].push(vils[p][vils[p].length - 1] ?? 0); }
  const res: SeatResult[] = seats.map((st, p) => {
    const pl = g.s.players[p];
    let buildings = 0, walls = 0, towers = 0, tcs = 0;
    for (const b of g.s.buildings) {
      if (b.owner !== p || b.dead || b.progress < 1) continue;
      if (BUILDINGS[b.type].wall) walls++;
      else if (b.type !== 'farm') buildings++;
      if (b.type === 'watchtower' || b.type === 'fortress' || b.type === 'castle') towers++;
      if (b.type === 'townCenter') tcs++;
    }
    return {
      ...st, firstAttack: first[p], army: army[p], vils: vils[p], buildings, walls, towers, tcs,
      ages: pl.stats.ageTimes.slice(1, 3).map((x) => (x < 0 ? NaN : x / 60)),
      alive: pl.alive, worth: pl.alive ? worth(g, p) : 0, kills: pl.stats.kills, losses: pl.stats.losses, diedAt: pl.alive ? -1 : pl.diedAt,
    };
  });
  // the winner is the last one standing, else the richest by a quarter over the next
  const alive = res.map((r, p) => (r.alive ? p : -1)).filter((p) => p >= 0);
  let winner = -1;
  if (alive.length === 1) winner = alive[0];
  else {
    const order = alive.slice().sort((a, b) => res[b].worth - res[a].worth);
    if (order.length && res[order[0]].worth > (res[order[1]]?.worth ?? 0) * 1.25) winner = order[0];
  }
  return { seats: res, winner, decidedAt, endedAt, minutes: g.s.time / 60 };
}
