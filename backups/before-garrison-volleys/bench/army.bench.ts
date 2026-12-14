// Headless simulation benchmark: two mixed armies fight on the test battlefield.
// Run with: npm run bench
import { it } from 'vitest';
import { createGame } from '../src/core/setup';
import { defaultSettings } from '../src/config/gameDefaults';
import { spawnUnit } from '../src/entities/factory';
import { orderMove } from '../src/core/commands';

const MIX = ['swordsman', 'spearman', 'archer', 'knight', 'crossbowman', 'lightCavalry'];

function bench(total: number) {
  const s = defaultSettings();
  s.mode = 'battlefield'; s.players = s.players.slice(0, 2);
  const g = createGame(s, 99);
  const half = total / 2, cols = Math.ceil(Math.sqrt(half));
  const ids: number[][] = [[], []];
  for (let side = 0; side < 2; side++) for (let i = 0; i < half; i++) {
    const x = 96 + (side ? 14 : -14) + ((i % cols) - cols / 2) * 0.7, y = 112 + (((i / cols) | 0) - cols / 2) * 0.7;
    const f = g.nearestFree(x, y, side, 20) ?? { x, y };
    ids[side].push(spawnUnit(g, MIX[i % MIX.length], side, f.x, f.y, (i % 10) * 12).id);
  }
  orderMove(g, ids[0], 96, 112, false, true); orderMove(g, ids[1], 96, 112, false, true);
  const times: number[] = [];
  for (let i = 0; i < 300; i++) { const t = performance.now(); g.tick(); times.push(performance.now() - t); }
  times.sort((a, b) => a - b);
  const avg = times.reduce((a, b) => a + b, 0) / times.length;
  const alive = g.s.units.filter((u) => u.owner >= 0 && !u.dead).length;
  console.log(`${String(total).padStart(5)} units | avg ${avg.toFixed(2)} ms | p95 ${times[285].toFixed(2)} ms | max ${times[299].toFixed(2)} ms | ticks/s possible ${(1000 / avg).toFixed(0)} (10 needed at 1x, 50 at 5x) | ${alive} alive after 30 game s`);
}

it('army benchmark', () => {
  console.log('Simulation cost per 0.1 s tick, 30 game seconds of battle:');
  for (const n of [100, 250, 500, 1000, 2000]) bench(n);
});
