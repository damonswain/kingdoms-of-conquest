// Builders do not stand idle once a building is finished.
import { describe, it, expect } from 'vitest';
import { testGame, run, soldier } from './helpers';
import { placeBuilding, orderMove, give } from '../src/core/commands';
import { canPlace } from '../src/entities/factory';
import { findTreeNear, gatherOrderFor } from '../src/resources/gathering';
import type { Game } from '../src/core/game';
import type { Building, Unit } from '../src/core/types';

const villagers = (g: Game) => g.s.units.filter((u) => u.owner === 0 && u.type === 'villager');
/** A legal site for a building near the human start, at least `from` tiles out. */
function site(g: Game, type: string, from = 8, owner = 0): { x: number; y: number } {
  const p = g.s.players[owner];
  for (let r = from; r < 40; r++) for (let oy = -r; oy <= r; oy++) for (let ox = -r; ox <= r; ox++) {
    if (Math.max(Math.abs(ox), Math.abs(oy)) !== r) continue;
    const x = Math.round(p.startX + ox), y = Math.round(p.startY + oy);
    if (canPlace(g, type, x, y, owner)) return { x, y };
  }
  throw new Error('no site');
}
function idleVillager(g: Game, near: { x: number; y: number }): Unit {
  const f = g.nearestFree(near.x - 2, near.y - 2, 0, 8)!;
  return soldier(g, 'villager', 0, f.x, f.y);
}
function lumberjack(g: Game): Unit {
  const u = villagers(g)[0];
  const t = findTreeNear(g, u.x, u.y, 30)!;
  give(g, u, gatherOrderFor(g, { tree: t })!);
  return u;
}
const build = (g: Game, type: string, at: { x: number; y: number }, u: Unit, queue = false) => placeBuilding(g, 0, type, at.x, at.y, [u.id], queue) as Building;

describe('after finishing a building', () => {
  it('a gatherer goes back to the work it left', () => {
    const g = testGame();
    const u = lumberjack(g);
    run(g, 15);
    const s = site(g, 'house');
    const b = build(g, 'house', s, u);
    expect(u.order).toMatchObject({ t: 'build', id: b.id });
    run(g, 90);
    expect(b.progress).toBe(1);
    expect(u.order).toMatchObject({ t: 'gather', kind: 'wood' });
    expect(u.resume).toBeUndefined();
  });
  it('a gatherer called away to repair goes back to work too', () => {
    const g = testGame();
    const u = lumberjack(g);
    run(g, 5);
    const house = build(g, 'house', site(g, 'house'), idleVillager(g, site(g, 'house')));
    run(g, 90);
    expect(house.progress).toBe(1);
    house.hp *= 0.8;
    give(g, u, { t: 'repair', id: house.id });
    run(g, 60);
    expect(u.order).toMatchObject({ t: 'gather', kind: 'wood' });
  });
  it.each([['lumberCamp', 'wood'], ['farm', 'food']])('an idle builder of a %s starts gathering %s', (type, kind) => {
    const g = testGame();
    const s = site(g, type, 10);
    const u = idleVillager(g, s);
    const b = build(g, type, s, u);
    run(g, 120);
    expect(b.progress).toBe(1);
    expect(u.order).toMatchObject({ t: 'gather', kind });
  });
  it('an idle builder of a house helps with a foundation nearby', () => {
    const g = testGame();
    const s = site(g, 'house', 10);
    const u = idleVillager(g, s);
    const b = build(g, 'house', s, u);
    const other = placeBuilding(g, 0, 'house', site(g, 'house', 10).x, site(g, 'house', 10).y, []) as Building;
    expect(typeof other).toBe('object');
    run(g, 60);
    expect(b.progress).toBe(1);
    expect(other.progress).toBe(1); // nobody else was sent to it
  });
  it('queued orders still win over going back to work', () => {
    const g = testGame();
    const u = lumberjack(g);
    run(g, 5);
    const farm = build(g, 'farm', site(g, 'farm', 10), u);
    const s2 = site(g, 'house', 10);
    const house = build(g, 'house', s2, u, true);
    run(g, 200);
    expect(farm.progress).toBe(1);
    expect(house.progress).toBe(1);
    expect(u.order).toMatchObject({ t: 'gather', kind: 'wood' });
  });
  it('a manual order in between forgets the old work', () => {
    const g = testGame();
    const u = lumberjack(g);
    run(g, 5);
    build(g, 'house', site(g, 'house'), u);
    orderMove(g, [u.id], u.x + 3, u.y);
    expect(u.resume).toBeUndefined();
    run(g, 20);
    expect(u.order).toBeNull();
  });
});
