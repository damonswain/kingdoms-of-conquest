// Villagers walking together spread over a few lanes instead of treading one line in single file.
import { describe, it, expect } from 'vitest';
import { walkTogether } from '../bench/walk';
import { soldier } from './helpers';
import { battlefield, clearArea } from '../bench/spacing';
import { spreadPath, WALK_SPREAD } from '../src/systems/movement';

describe('villagers walking', () => {
  it('a group sent to one place does not walk in single file, and gets there as fast', () => {
    const r = walkTogether(10, 24, 2);
    expect(r.pairs).toBeGreaterThan(20);
    expect(r.inFile).toBeLessThan(0.3);
    expect(r.arrive).toBeGreaterThan(0);
    expect(r.arrive).toBeLessThan(26);
  }, 30000);

  it('each villager keeps its own lane; the end of the path stays exact', () => {
    const g = battlefield(), c = clearArea(g, 20, 8);
    const f = { x: c.x + 2.5, y: c.y + 4.5 };
    const a = soldier(g, 'villager', 0, f.x, f.y), b = soldier(g, 'villager', 0, f.x, f.y);
    const path = g.paths.find(f.x | 0, f.y | 0, (f.x | 0) + 14, f.y | 0, (f.x | 0) + 14, f.y | 0, 0, 0, f.x, f.y);
    const end = path.slice(-2);
    const pa = path.slice(), pb = path.slice();
    spreadPath(g, a, pa); spreadPath(g, b, pb);
    expect(pa.slice(-2)).toEqual(end);
    expect(pb.slice(-2)).toEqual(end);
    // two villagers take different lanes, each close to the shared line between start and goal
    expect(pa).not.toEqual(pb);
    const y0 = f.y, y1 = end[1];
    for (const p of [pa, pb]) for (let i = 0; i < p.length - 2; i += 2) {
      const k = (p[i] - f.x) / (end[0] - f.x);
      expect(Math.abs(p[i + 1] - (y0 + (y1 - y0) * k))).toBeLessThanOrEqual(WALK_SPREAD + 0.05);
    }
  });
});
