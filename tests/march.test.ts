// Group movement: an attack-move keeps a mixed army together at its main body's pace, a plain
// move does not; slots are taken in ranks by role, facing the way the army marched.
import { describe, it, expect } from 'vitest';
import { march } from '../bench/march';
import { testGame, field, soldier } from './helpers';
import { formationSlots, formationRole, orderMove, groupPace } from '../src/core/commands';
import type { Unit } from '../src/core/types';

describe('group movement', () => {
  it('an attack-moving mixed army arrives together; a plain move keeps every unit at full speed', () => {
    const a = march(true, 22, 48, 1), m = march(false, 22, 48, 1);
    expect(a.together).toBeGreaterThanOrEqual(0.85);
    expect(m.together).toBeLessThan(0.5);
    // responsive: nobody waits before setting off
    expect(a.start).toBeLessThan(0.6);
    // the knights do not set the pace of a plain move, nor the rams that of an attack-move
    expect(m.first).toBeLessThan(a.first);
    expect(a.first).toBeLessThan(30);
  }, 60000);

  it('takes its formation slots on arrival, melee in front of ranged, facing the way it marched', () => {
    const r = march(true, 22, 48, 2);
    expect(r.slotErr).toBeLessThan(1.2);
    expect(r.ranks).toBeGreaterThan(1);
    expect(r.facing).toBeGreaterThanOrEqual(0.9);
  }, 60000);

  it('gives every role a rank of its own', () => {
    const roles = [0, 0, 0, 1, 2, 2, 4];
    const s = formationSlots(roles.length, 'line', 1, 0, roles);
    // facing +x: the front rank is furthest along x
    const back = (i: number) => -s[i].x;
    expect(back(0)).toBeCloseTo(back(2));
    expect(back(3)).toBeGreaterThan(back(0));
    expect(back(4)).toBeGreaterThan(back(3));
    expect(back(6)).toBeGreaterThan(back(4));
    expect(formationRole('swordsman')).toBeLessThan(formationRole('crossbowman'));
    expect(formationRole('crossbowman')).toBeLessThan(formationRole('ram'));
  });

  it('sets the pace by the main body, not by a lone ram, and lets stragglers catch up', () => {
    const g = testGame();
    const f = field(g);
    const us: Unit[] = [];
    for (let i = 0; i < 9; i++) us.push(soldier(g, 'swordsman', 0, f.x + (i % 3) * 0.8, f.y + ((i / 3) | 0) * 0.8));
    us.push(soldier(g, 'ram', 0, f.x - 1, f.y));
    const knight = soldier(g, 'knight', 0, f.x - 8, f.y);
    us.push(knight);
    const caps = groupPace(g, us, us.map(() => ({ sx: f.x + 30, sy: f.y })));
    // swordsmen and the ram walk at their own speed; the knight is held to the swordsmen's pace, but a little faster as it starts behind
    expect(caps.slice(0, 10).every((c) => c === 0)).toBe(true);
    const k = caps[10];
    expect(k).toBeGreaterThan(2);
    expect(k).toBeLessThan(3);
    // orders carry it: attack-move paced, plain move not
    g.rebuildGrid();
    orderMove(g, us.map((u) => u.id), f.x + 30, f.y, false, true);
    expect(knight.order?.t === 'amove' && knight.order.pace).toBeTruthy();
    orderMove(g, us.map((u) => u.id), f.x + 30, f.y, false, false);
    expect(knight.order && 'pace' in knight.order).toBe(false);
  });
});
