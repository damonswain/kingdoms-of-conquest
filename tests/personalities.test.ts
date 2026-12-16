// Computer personalities play visibly differently: the aggressive one strikes early at the
// enemy's workers, the expansionist settles extra Town Centers.
import { describe, it, expect } from 'vitest';
import { testGame, run, soldier } from './helpers';
import { UNITS } from '../src/config/units';
import { raidTarget } from '../src/ai/ai';
import { newAIState } from '../src/core/setup';
import type { Game } from '../src/core/game';

/** Two computer players (player 0 handed to the computer too) with the given personalities. */
function duel(p0: string, p1: string, diff = 'normal', seed = 4321, mut?: (g: Game) => void): Game {
  const g = testGame((s) => {
    s.dev.noAi = false;
    s.players[0].personality = p0; s.players[1].personality = p1;
    s.players[0].difficulty = diff; s.players[1].difficulty = diff;
  }, seed);
  g.s.players[0].isAI = true;
  g.s.ai[0] = newAIState(2);
  mut?.(g);
  return g;
}
const army = (g: Game, p: number) => g.s.units.filter((u) => u.owner === p && !u.dead && UNITS[u.type].military && u.type !== 'scout').length;

describe('personalities', () => {
  it('the aggressive one fields Dark Age soldiers and attacks by seven minutes; the balanced one has not yet', () => {
    const g = duel('aggressive', 'balanced');
    const first = [-1, -1];
    for (let t = 0; t < 7 * 600; t++) {
      g.tick();
      if (t % 20 === 0) for (const p of [0, 1]) if (first[p] < 0 && g.s.ai[p]!.mode === 'attack') first[p] = g.s.time;
      if (t === 5 * 600) expect(army(g, 0)).toBeGreaterThan(army(g, 1));
    }
    expect(first[0]).toBeGreaterThan(0);
    expect(first[0]).toBeLessThan(7 * 60);
    expect(first[1]).toBe(-1);
  }, 60000);

  it('raids go for villagers at work away from the towers, never for those under the Town Center', () => {
    const g = testGame();
    const tc = g.s.buildings.find((b) => b.owner === 0 && b.type === 'townCenter')!;
    // the start villagers stand by the Town Center: out of bounds for raiders
    for (const u of g.s.units) if (u.owner === 0 && u.type === 'villager') { u.x = tc.x + 2; u.y = tc.y + 5; }
    expect(raidTarget(g, 0, 128, 128)).toBeNull();
    // three woodcutters far from it
    const f = g.nearestFree(tc.x + 2 + 16, tc.y + 2, 0, 6)!;
    for (let i = 0; i < 3; i++) soldier(g, 'villager', 0, f.x + i * 0.5, f.y);
    g.rebuildGrid();
    const t = raidTarget(g, 0, 128, 128)!;
    expect(t).not.toBeNull();
    expect(Math.hypot(t.x - f.x, t.y - f.y)).toBeLessThan(3);
  });

  it('the expansionist founds more Town Centers than the balanced one', () => {
    const g = duel('expansionist', 'balanced', 'normal', 4321, (g) => { g.s.settings.dev.noAiAttacks = true; });
    run(g, 26 * 60);
    const tcs = (p: number) => g.s.buildings.filter((b) => b.owner === p && b.type === 'townCenter').length;
    expect(tcs(0)).toBeGreaterThanOrEqual(2);
    expect(tcs(0)).toBeGreaterThan(tcs(1));
  }, 90000);
});
