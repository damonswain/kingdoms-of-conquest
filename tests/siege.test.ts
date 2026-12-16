// Computer sieges: a walled town with a castle full of archers is broken with rams, not stormed.
import { describe, it, expect } from 'vitest';
import { siegeScenario, siegeGame } from '../bench/siege';
import { breachPoint, outOfRange, stagingPoint } from '../src/ai/ai';
import { BUILDINGS } from '../src/config/buildings';

describe('computer sieges', () => {
  it('brings the rams to one breach and the castle down, while the soldiers wait out of arrow range', () => {
    const r = siegeScenario({ minutes: 8 });
    expect(r.firstBreach).toBeGreaterThan(0);
    expect(r.castleDead).toBe(true);
    expect(r.lostToForts).toBeLessThanOrEqual(5);
  }, 60000);

  it('calls the attack off rather than feeding soldiers into the arrows when it has no siege engines', () => {
    const r = siegeScenario({ minutes: 4, rams: 0, catapults: 0 });
    expect(r.retreats).toBeGreaterThanOrEqual(1);
    expect(r.lost).toBeLessThanOrEqual(2);
    expect(r.castleHp).toBe(4000);
  }, 60000);

  it('waits out of range, and finds the wall to break between the army and the castle', () => {
    const { g, castle } = siegeGame();
    const ai = g.s.players[1];
    const sp = stagingPoint(g, 1, 0, { x: ai.startX, y: ai.startY }, { x: castle.x + 2, y: castle.y + 2 });
    expect(outOfRange(g, 0, sp.x, sp.y, 3)).toBe(true);
    const id = breachPoint(g, 1, 0, sp.x, sp.y, castle);
    const w = g.buildings.get(id)!;
    expect(w && BUILDINGS[w.type].wall).toBe(true);
    // the breach is on the near side of the town
    expect(Math.hypot(w.x - sp.x, w.y - sp.y)).toBeLessThan(Math.hypot(castle.x - sp.x, castle.y - sp.y) + 4);
  });
});
