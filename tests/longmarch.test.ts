// Journeys across the whole map: the search must find the way round, not stop in a dead end.
import { describe, it, expect } from 'vitest';
import { testGame, run, soldier, fort } from './helpers';
import { canPlace } from '../src/entities/factory';
import { orderMove } from '../src/core/commands';
import { W } from '../src/core/types';

describe('long marches', () => {
  it('units sent to the far corner get there (they used to stop in a pocket of forest)', () => {
    const g = testGame(undefined, 777);
    const us = [[200, 216], [212, 206], [222, 200], [203, 217]].map(([x, y]) => { const f = g.nearestFree(x, y, 0, 8)!; return soldier(g, 'knight', 0, f.x, f.y); });
    orderMove(g, us.map((u) => u.id), 12.5, 242.5);
    run(g, 240);
    for (const u of us) expect(Math.hypot(u.x - 12.5, u.y - 242.5)).toBeLessThan(6);
  });
  it('every route across the map ends at its goal, with no step through anything solid', () => {
    const g = testGame(undefined, 12345);
    const corners = [[14, 14], [W - 14, 14], [14, W - 14], [W - 14, W - 14], [128, 20], [20, 128]].map(([x, y]) => g.nearestFree(x, y, 0, 14)!);
    for (const a of corners) for (const b of corners) {
      if (a === b) continue;
      const p = g.paths.find(a.x | 0, a.y | 0, b.x | 0, b.y | 0, b.x | 0, b.y | 0, 0, 0);
      expect(Math.hypot(p[p.length - 2] - b.x, p[p.length - 1] - b.y)).toBeLessThan(1);
      let x = a.x, y = a.y;
      for (let i = 0; i < p.length; i += 2) { if (Math.hypot(p[i] - x, p[i + 1] - y) > 1.5) expect(g.paths.lineClear(x, y, p[i], p[i + 1], 0)).toBe(true); x = p[i]; y = p[i + 1]; }
    }
  });
  it('a unit pushed into a pocket between trees and rocks finds its way out', () => {
    const g = testGame(undefined, 777);
    const u = soldier(g, 'knight', 0, 237.5, 219.5);
    expect(g.passable(219 * W + 237, 0)).toBe(true);
    orderMove(g, [u.id], 212, 206);
    run(g, 40);
    expect(Math.hypot(u.x - 212, u.y - 206)).toBeLessThan(6);
  });
  it('but nobody slips out between the corners of buildings', () => {
    const g = testGame(undefined, 12345);
    let cx = 0, cy = 0;
    for (let y = 30; y < 220 && !cx; y++) for (let x = 30; x < 200 && !cx; x++) {
      let ok = true;
      for (let dy = -6; dy <= 6 && ok; dy++) for (let dx = -6; dx <= 16; dx++) if (!canPlace(g, 'palisade', x + dx, y + dy, 1)) { ok = false; break; }
      if (ok) { cx = x; cy = y; }
    }
    // a diamond of palisade: neighbouring pieces touch only at their corners
    let n = 0;
    for (let i = 0; i < 4; i++) for (const [x, y] of [[cx + i, cy - 4 + i], [cx + 4 - i, cy + i], [cx - i, cy + 4 - i], [cx - 4 + i, cy - i]]) if (canPlace(g, 'palisade', x, y, 1)) { fort(g, 'palisade', 1, x, y); n++; }
    expect(n).toBe(16);
    const u = soldier(g, 'villager', 0, cx + 0.5, cy + 0.5);
    orderMove(g, [u.id], cx + 14, cy);
    run(g, 20);
    expect(Math.abs(u.x - cx) + Math.abs(u.y - cy)).toBeLessThan(5.5);
  });
  it('a goal nobody can reach still gives the nearest approach instead of nothing', () => {
    const g = testGame(undefined, 12345);
    let lake = -1;
    for (let i = 0; i < W * W && lake < 0; i++) { const x = i % W, y = (i / W) | 0; if (Math.hypot(x - 128, y - 128) < 3 && !g.passable(i, 0)) lake = i; }
    const a = g.nearestFree(20, 20, 0, 14)!, x = lake % W, y = (lake / W) | 0;
    const p = g.paths.find(a.x | 0, a.y | 0, x - 1, y - 1, x + 1, y + 1, 0, 0);
    expect(p.length).toBeGreaterThan(0);
  });
});
