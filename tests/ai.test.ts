// Computer opponents: economy pacing, the difficulty ladder and how armies attack and fall back.
import { describe, it, expect } from 'vitest';
import { testGame, run, soldier } from './helpers';
import { UNITS } from '../src/config/units';
import type { Game } from '../src/core/game';
import type { Unit } from '../src/core/types';

const vils = (g: Game, p: number) => g.s.units.filter((u) => u.owner === p && !u.dead && u.type === 'villager').length;
const army = (g: Game, p: number) => g.s.units.filter((u) => u.owner === p && !u.dead && !u.inside && UNITS[u.type].military && u.type !== 'scout');

function aiGame(difficulty: string, seed = 12345) {
  return testGame((s) => { s.dev.noAi = false; s.dev.noAiAttacks = true; s.players[1].difficulty = difficulty; s.players[1].personality = 'balanced'; }, seed);
}

describe('computer economy', () => {
  it('keeps its Town Center training villagers instead of idling while it saves for the next age', () => {
    const g = aiGame('hard');
    run(g, 300);
    // one Town Center, 20 s per villager, 5 to start: 20 is the most anyone can have at 5:00
    expect(vils(g, 1)).toBeGreaterThanOrEqual(18);
    run(g, 600);
    expect(g.s.players[1].age).toBeGreaterThanOrEqual(1);
    expect(vils(g, 1)).toBeGreaterThanOrEqual(32);
  }, 60000);

  it('pays for everything: resources = start + gathered - spent', () => {
    const g = aiGame('expert');
    const start = { ...g.s.players[1].res };
    run(g, 900);
    const p = g.s.players[1];
    for (const r of ['food', 'wood', 'gold', 'stone'] as const) expect(p.res[r]).toBeCloseTo(start[r] + p.stats.gathered[r] - p.stats.spent[r], 3);
  }, 60000);

  it('keeps a monotonic ladder: easy < normal < hard in villagers and soldiers', () => {
    const at = (d: string) => { const g = aiGame(d); run(g, 1200); return { v: vils(g, 1), m: army(g, 1).length }; };
    const e = at('easy'), n = at('normal'), h = at('hard');
    expect(e.v).toBeLessThan(n.v);
    expect(n.v).toBeLessThan(h.v);
    expect(e.m).toBeLessThan(n.m);
    expect(n.m).toBeLessThanOrEqual(h.m);
  }, 120000);
});

/** An AI army of mixed speeds at its rally point, sent to attack the human. */
function attackSetup() {
  const g = testGame((s) => { s.dev.noAi = false; s.players[1].difficulty = 'hard'; }, 777);
  const p = g.s.players[1], st = g.s.ai[1]!;
  const ids: Unit[] = [];
  for (let i = 0; i < 18; i++) {
    const f = g.nearestFree(p.startX + (i % 6) - 3 + 6, p.startY + ((i / 6) | 0) + 6, 1, 10)!;
    ids.push(soldier(g, ['knight', 'swordsman', 'archer'][i % 3], 1, f.x, f.y));
  }
  g.rebuildGrid();
  st.mode = 'attack'; st.targetPlayer = 0; st.attackStartSize = ids.length; st.march = undefined;
  st.nextThink = 0;
  return { g, st, ids };
}

describe('computer attacks', () => {
  it('marches to a staging point and arrives together instead of trickling in by speed', () => {
    const { g, ids } = attackSetup();
    const tc = g.s.buildings.find((b) => b.owner === 0 && b.type === 'townCenter')!;
    const dist = (u: Unit) => Math.hypot(u.x - (tc.x + 2), u.y - (tc.y + 2));
    let checked = false;
    for (let t = 0; t < 2400 && !checked; t++) {
      g.tick();
      const alive = ids.filter((u) => !u.dead);
      const lead = Math.min(...alive.map(dist));
      if (lead < 14) {
        // when the first soldier is at the town, most of the army is with it
        const close = alive.filter((u) => dist(u) < 30).length;
        expect(close / alive.length).toBeGreaterThanOrEqual(0.7);
        checked = true;
      }
    }
    expect(checked).toBe(true);
  }, 60000);

  it('holds a lone fresh recruit at the rally point while the army is away', () => {
    const { g, st } = attackSetup();
    run(g, 20);
    expect(st.mode).toBe('attack');
    const p = g.s.players[1];
    const r = { x: p.retreatX, y: p.retreatY };
    const f = g.nearestFree(r.x, r.y, 1, 6)!;
    const rookie = soldier(g, 'swordsman', 1, f.x, f.y);
    run(g, 15);
    expect(Math.hypot(rookie.x - r.x, rookie.y - r.y)).toBeLessThan(12);
  }, 60000);

  it('falls back when the enemy it meets is far stronger', () => {
    const { g, st, ids } = attackSetup();
    run(g, 25); // on the march, far from both towns
    expect(st.mode).toBe('attack');
    // a large defending force right in front of the attackers
    let cx = 0, cy = 0;
    for (const u of ids) { cx += u.x; cy += u.y; }
    cx /= ids.length; cy /= ids.length;
    for (let i = 0; i < 70; i++) { const f = g.nearestFree(cx - 3 + (i % 7), cy - 7 - ((i / 7) | 0), 0, 12)!; soldier(g, 'knight', 0, f.x, f.y, 60); }
    g.rebuildGrid();
    run(g, 4);
    expect(st.mode).toBe('retreat');
  }, 60000);
});
