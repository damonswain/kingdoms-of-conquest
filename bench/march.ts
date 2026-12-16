// Group movement: a mixed army ordered across open ground, measured on the way and on arrival.
// Shared by tests/march.test.ts and bench/march.bench.ts.
import { spawnUnit } from '../src/entities/factory';
import { orderMove } from '../src/core/commands';
import { UNITS } from '../src/config/units';
import type { Unit } from '../src/core/types';
import { battlefield, clearArea } from './spacing';

export const ARMY = [...Array(8).fill('swordsman'), ...Array(6).fill('knight'), ...Array(6).fill('crossbowman'), ...Array(2).fill('ram')];

export interface March {
  /** Share of the army (siege left out) within 12 tiles of the goal when the first unit gets there. */
  together: number;
  /** Seconds from the first arrival to 90% of the army (siege left out) arrived. */
  span: number;
  /** Seconds until the first unit arrives. */
  first: number;
  /** After settling: mean distance from the slot each unit was given, in tiles. */
  slotErr: number;
  /** After settling: how far the melee stand ahead of the ranged along the direction of travel, in tiles (> 0 = in front). */
  ranks: number;
  /** After settling: share of units facing the way they marched. */
  facing: number;
  /** Seconds until the first unit has moved a tile (responsiveness). */
  start: number;
}

export function march(attack: boolean, n = ARMY.length, dist = 48, seed = 0): March {
  const g = battlefield(), c = clearArea(g, dist + 14, 16);
  const x0 = c.x + 4, y0 = c.y + 8, gx = x0 + dist, gy = y0 + (seed % 3) - 1;
  const us: Unit[] = [];
  for (let i = 0; i < n; i++) {
    const f = g.nearestFree(x0 + ((i * 7) % 5) - 2, y0 + (((i * 3) % 6) - 3) * 0.9, 0, 6)!;
    us.push(spawnUnit(g, ARMY[(i + seed) % ARMY.length], 0, f.x, f.y));
  }
  g.rebuildGrid();
  orderMove(g, us.map((u) => u.id), gx, gy, false, attack, 'box');
  const slot = new Map(us.map((u) => [u.id, u.order && 'x' in u.order ? { x: u.order.x, y: u.order.y } : { x: gx, y: gy }]));
  const pos0 = new Map(us.map((u) => [u.id, { x: u.x, y: u.y }]));
  const main = us.filter((u) => UNITS[u.type].cls !== 'siege');
  const at = (u: Unit) => Math.hypot(u.x - gx, u.y - gy) < 4;
  let first = -1, together = 0, span = -1, start = -1;
  for (let t = 1; t <= 1200; t++) {
    g.tick();
    if (start < 0 && us.some((u) => Math.hypot(u.x - pos0.get(u.id)!.x, u.y - pos0.get(u.id)!.y) > 1)) start = t / 10;
    if (first < 0 && us.some(at)) { first = t / 10; together = main.filter((u) => Math.hypot(u.x - gx, u.y - gy) < 12).length / main.length; }
    if (first >= 0 && span < 0 && main.filter(at).length >= main.length * 0.9) span = t / 10 - first;
  }
  let err = 0, mel = 0, nm = 0, rng = 0, nr = 0, face = 0;
  for (const u of us) {
    const s = slot.get(u.id)!;
    err += Math.hypot(u.x - s.x, u.y - s.y);
    const proj = u.x - gx; // travel is along +x
    if (UNITS[u.type].cls === 'siege') continue;
    if (UNITS[u.type].range > 0) { rng += proj; nr++; } else { mel += proj; nm++; }
    if (u.face === 1) face++;
  }
  return { together, span, first, slotErr: err / us.length, ranks: mel / Math.max(1, nm) - rng / Math.max(1, nr), facing: face / main.length, start };
}
