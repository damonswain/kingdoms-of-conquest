// Villagers walking together: a group sent from the Town Center to one distant deposit, and how
// many of them tread exactly the same line (single file). Shared by tests and bench/walk.bench.ts.
import { createGame } from '../src/core/setup';
import { defaultSettings } from '../src/config/gameDefaults';
import { spawnUnit, spawnNode } from '../src/entities/factory';
import { give } from '../src/core/commands';
import { gatherOrderFor } from '../src/resources/gathering';
import type { Unit } from '../src/core/types';

/**
 * Among moving villagers, pairs walking the same way within 1.5 tiles of each other: the share
 * that are lined up one behind the other (less than 0.12 tiles apart sideways), and their mean
 * sideways distance.
 */
export function fileShare(us: Unit[]): { pairs: number; inFile: number; lateral: number } {
  const w = us.filter((u) => !u.dead && !u.inside && u.type === 'villager' && Math.hypot(u.x - u.px, u.y - u.py) > 0.05);
  let pairs = 0, inFile = 0, lat = 0;
  for (let i = 0; i < w.length; i++) for (let j = i + 1; j < w.length; j++) {
    const a = w[i], b = w[j];
    const ax = a.x - a.px, ay = a.y - a.py, al = Math.hypot(ax, ay), bx = b.x - b.px, by = b.y - b.py, bl = Math.hypot(bx, by);
    if ((ax * bx + ay * by) / (al * bl) < 0.9) continue;
    const dx = b.x - a.x, dy = b.y - a.y;
    if (Math.hypot(dx, dy) > 1.5) continue;
    const side = Math.abs(ax * dy - ay * dx) / al;
    pairs++; lat += side; if (side < 0.12) inFile++;
  }
  return { pairs, inFile, lateral: pairs ? lat / pairs : 0 };
}

/** `n` villagers by the Town Center all sent to one berry bush `dist` tiles away; walking pairs sampled until they get there. */
export function walkTogether(n = 10, dist = 24, seed = 5): { pairs: number; inFile: number; lateral: number; arrive: number } {
  const s = defaultSettings();
  s.players = s.players.slice(0, 2); s.dev.noAi = true; s.fog = false;
  const g = createGame(s, seed);
  const p = g.s.players[0];
  const a = seed * 1.7;
  const f = g.nearestFree(p.startX + Math.cos(a) * dist, p.startY + Math.sin(a) * dist, 0, 8)!;
  const bush = spawnNode(g, 'berries', f.x | 0, f.y | 0, 500);
  const vs: Unit[] = [];
  for (let i = 0; i < n; i++) { const q = g.nearestFree(p.startX + Math.cos(a) * 3 + (i % 3) * 0.5, p.startY + Math.sin(a) * 3 + ((i / 3) | 0) * 0.5, 0, 4)!; vs.push(spawnUnit(g, 'villager', 0, q.x, q.y)); }
  g.rebuildGrid();
  for (const v of vs) give(g, v, gatherOrderFor(g, { node: bush })!);
  let pairs = 0, inFile = 0, lat = 0, arrive = -1;
  for (let t = 1; t <= 400; t++) {
    g.tick();
    if (t > 20 && t % 5 === 0) { const r = fileShare(vs); pairs += r.pairs; inFile += r.inFile; lat += r.lateral * r.pairs; }
    if (arrive < 0 && vs.filter((v) => v.order?.t === 'gather' && v.order.phase === 1).length >= n * 0.8) arrive = t / 10;
  }
  return { pairs, inFile: pairs ? inFile / pairs : 0, lateral: pairs ? lat / pairs : 0, arrive };
}
