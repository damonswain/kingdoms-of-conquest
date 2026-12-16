// An end game: the computer (player 1) has an army of 20 and the human (player 0) has nothing
// left but a Town Center, a few houses and villagers scattered at work. How long until it falls?
import { createGame } from '../src/core/setup';
import { defaultSettings } from '../src/config/gameDefaults';
import { spawnUnit } from '../src/entities/factory';
import type { Game } from '../src/core/game';

export function endgame(seed = 2024, mut?: (g: Game) => void): Game {
  const s = defaultSettings();
  s.players = s.players.slice(0, 2);
  s.players[1].difficulty = 'hard';
  s.fog = false;
  s.startAge = 2;
  const g = createGame(s, seed);
  const me = g.s.players[0], ai = g.s.players[1];
  // the human's villagers are spread over the map, as after a lost war
  let i = 0;
  for (const u of g.s.units) if (u.owner === 0 && u.type === 'villager') {
    const a = i++ * 1.3, r = 12 + i * 7;
    const f = g.nearestFree(me.startX + Math.cos(a) * r, me.startY + Math.sin(a) * r, 0, 10);
    if (f) { u.x = f.x; u.y = f.y; }
  }
  for (const u of g.s.units) if (u.owner === 0 && u.type === 'scout') u.dead = true;
  g.s.units = g.s.units.filter((u) => !u.dead);
  const dx = me.startX - ai.startX, dy = me.startY - ai.startY, dl = Math.hypot(dx, dy);
  for (let k = 0; k < 20; k++) {
    const f = g.nearestFree(ai.startX + (dx / dl) * 10 + (k % 5) - 2, ai.startY + (dy / dl) * 10 + ((k / 5) | 0) - 2, 1, 10)!;
    spawnUnit(g, ['swordsman', 'crossbowman', 'knight', 'pikeman'][k % 4], 1, f.x, f.y);
  }
  g.rebuildGrid();
  // it attacked recently and is waiting out its cooldown
  const st = g.s.ai[1]!;
  st.mode = 'build'; st.attackAt = g.s.time + 400;
  me.res = { food: 0, wood: 0, gold: 0, stone: 0 };
  mut?.(g);
  return g;
}

/** Game seconds until player 0 is eliminated (-1 = not within `limit`). */
export function timeToFall(g: Game, limit = 900): number {
  for (let t = 0; t < limit * 10; t++) { g.tick(); if (!g.s.players[0].alive) return g.s.time; }
  return -1;
}
