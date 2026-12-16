// Crowds: armies keep a readable front line, waiting soldiers stand in loose ranks without
// jitter, nobody blocks a doorway and columns pass a gap. Scenes and measures: bench/spacing.ts.
import { describe, it, expect } from 'vitest';
import { crowd, battleScene, frontLine, rallyScene, doorwayScene, chokeScene, jitter } from '../bench/spacing';
import { soldier } from './helpers';
import { orderMove } from '../src/core/commands';

const run = (g: { tick(): void }, s: number) => { for (let i = 0; i < Math.round(s * 10); i++) g.tick(); };

describe('crowds', () => {
  it('a 300-unit battle does not collapse into a blob, and archers fight from behind', () => {
    const b = battleScene();
    run(b.g, 6);
    const c = crowd(b.units());
    expect(c.overlap).toBeLessThan(0.35); // was 0.60 before units gave way to each other
    expect(c.nn).toBeGreaterThan(0.46);
    const f = frontLine(b.g);
    expect(f.ranged).toBeGreaterThan(f.melee + 1);
    run(b.g, 24);
    expect(b.units().length).toBeLessThan(300 * 0.75); // and the fight still goes on
  }, 60000);

  it('soldiers sent to one rally point settle in loose ranks and stand still', () => {
    const r = rallyScene();
    run(r.g, 30);
    const c = crowd(r.units());
    expect(c.overlap).toBe(0);
    expect(c.nn).toBeGreaterThan(0.7); // shoulder to shoulder is about 0.6
    expect(r.units().filter((u) => u.order).length).toBe(0);
    expect(jitter(r.g, r.units())).toBeLessThan(0.002);
  }, 60000);

  it('soldiers trained without a rally point step out of the doorway', () => {
    const d = doorwayScene();
    run(d.g, 40);
    const us = d.units();
    expect(us.length).toBe(12);
    const inDoor = us.filter((u) => u.x >= d.b.x - 0.5 && u.x <= d.b.x + d.b.w + 0.5 && u.y >= d.b.y + d.b.h && u.y < d.b.y + d.b.h + 1.5);
    expect(inDoor.length).toBe(0);
  }, 60000);

  it('a column passes a two-tile gap in a wall', () => {
    const c = chokeScene();
    run(c.g, 30);
    expect(c.through()).toBe(40);
  }, 60000);

  it('melee attackers spread round a lone target instead of queueing behind each other', () => {
    const b = battleScene(0);
    const g = b.g;
    const foe = soldier(g, 'knight', 1, b.bx, b.by);
    foe.stance = 'stand';
    const ids: number[] = [];
    for (let i = 0; i < 8; i++) ids.push(soldier(g, 'swordsman', 0, b.bx - 5 - (i % 2) * 0.7, b.by - 1 + (i >> 1) * 0.7).id);
    g.rebuildGrid();
    orderMove(g, ids, b.bx, b.by, false, true);
    run(g, 6);
    console.log(ids.map((id) => { const u = g.units.get(id)!; return `${(u.x - foe.x).toFixed(2)},${(u.y - foe.y).toFixed(2)}${u.dead ? 'D' : ''}`; }).join(' '));
    // count the different directions the attackers stand in around the knight
    const sectors = new Set<number>();
    for (const id of ids) {
      const u = g.units.get(id);
      if (!u || u.dead || Math.hypot(u.x - foe.x, u.y - foe.y) > 1.3) continue;
      sectors.add(Math.floor(((Math.atan2(u.y - foe.y, u.x - foe.x) + Math.PI) / (2 * Math.PI)) * 8) % 8);
    }
    expect(sectors.size).toBeGreaterThanOrEqual(3);
  }, 60000);
});
