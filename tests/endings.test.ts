// Matches conclude: a computer player that has clearly won finishes the loser off, and a
// kingdom that cannot come back surrenders.
import { describe, it, expect } from 'vitest';
import { endgame, timeToFall } from '../bench/endgame';
import { testGame, run, soldier, field } from './helpers';
import { beaten, hopeless, collect } from '../src/ai/ai';

describe('endings', () => {
  it('a beaten kingdom is hunted down at once instead of after the next attack is due', () => {
    const g = endgame();
    const st = g.s.ai[1]!;
    run(g, 5);
    expect(st.mode).toBe('attack');
    const t = timeToFall(g, 600);
    expect(t).toBeGreaterThan(0);
    expect(t).toBeLessThan(300);
  }, 60000);

  it('counts a rival as beaten only against a real army four times the size of its own', () => {
    const g = testGame();
    const f = field(g);
    expect(beaten(g, 0, 20)).toBe(true);
    expect(beaten(g, 0, 6)).toBe(false);
    for (let i = 0; i < 6; i++) soldier(g, 'swordsman', 0, f.x + i * 0.6, f.y);
    expect(beaten(g, 0, 20)).toBe(false);
    expect(beaten(g, 0, 24)).toBe(true);
  });

  it('a kingdom without a Town Center, the means to rebuild it or an army surrenders to a real enemy army', () => {
    const g = testGame((s) => { s.dev.noAi = false; });
    const p = g.s.players[1];
    const tc = g.s.buildings.find((b) => b.owner === 1 && b.type === 'townCenter')!;
    g.s.buildings.splice(g.s.buildings.indexOf(tc), 1); g.buildings.delete(tc.id); g.stampBuilding(tc, false);
    p.res = { food: 0, wood: 50, gold: 0, stone: 0 };
    for (const u of g.s.units) if (u.owner === 1 && u.type === 'scout') u.dead = true;
    g.s.units = g.s.units.filter((u) => !u.dead);
    g.rebuild();
    expect(hopeless(g, { ...collect(g, p), p, army: [] } as never)).toBe(false); // nobody with an army to fear yet
    const f = field(g);
    for (let i = 0; i < 10; i++) soldier(g, 'swordsman', 0, f.x + (i % 5) * 0.7, f.y + ((i / 5) | 0));
    g.rebuildGrid();
    run(g, 6);
    expect(p.alive).toBe(false);
  }, 30000);
});
