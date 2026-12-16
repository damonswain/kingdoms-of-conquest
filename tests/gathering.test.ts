// Gatherers must keep working: these are the ways villagers used to stop on their own.
import { describe, it, expect } from 'vitest';
import { testGame, run, field } from './helpers';
import { spawnUnit, spawnNode } from '../src/entities/factory';
import { findTreeNear, findNodeNear, findReachableSource, gatherOrderFor, exitTree } from '../src/resources/gathering';
import { give } from '../src/core/commands';
import { moveDirect } from '../src/systems/movement';
import { W, type Unit } from '../src/core/types';
import type { Game } from '../src/core/game';
import { setSystem } from '../src/automation/index';

const tc = (g: Game) => g.s.buildings.find((b) => b.owner === 0 && b.type === 'townCenter')!;
const open = (g: Game, x: number, y: number, r: number) => { for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (g.blocked[(y + dy) * W + x + dx]) return false; return true; };
/** Centre of a clear square of open ground near the human start. */
function clearing(g: Game, r: number): { x: number; y: number } {
  const p = g.s.players[0];
  for (let d = 6; d < 40; d++) for (let oy = -d; oy <= d; oy++) for (let ox = -d; ox <= d; ox++) {
    if (Math.max(Math.abs(ox), Math.abs(oy)) !== d) continue;
    const x = (p.startX | 0) + ox, y = (p.startY | 0) + oy;
    if (open(g, x, y, r) && g.s.buildings.every((b) => x + r < b.x - 1 || x - r > b.x + b.w || y + r < b.y - 1 || y - r > b.y + b.h)) return { x, y };
  }
  throw new Error('no clearing');
}
const gathering = (u: Unit) => u.order?.t === 'gather';

describe('gatherers keep working', () => {
  it('starts work when it arrives next to a tree but off-centre', () => {
    const g = testGame(); run(g, 0.3);
    const c = clearing(g, 3);
    g.setTree(c.y * W + c.x, 1, 100);
    // the far edge of the neighbouring tile: touching the tree, but 1.45 tiles from its centre
    const u = spawnUnit(g, 'villager', 0, c.x + 1.95, c.y + 0.5);
    give(g, u, gatherOrderFor(g, { tree: c })!);
    run(g, 5);
    expect(gathering(u)).toBe(true);
    expect(u.carry).toBeGreaterThan(0);
  });

  it('starts work next to a mine when it arrives off-centre', () => {
    const g = testGame(); run(g, 0.3);
    const c = clearing(g, 3);
    const n = spawnNode(g, 'stone', c.x, c.y, 300);
    const u = spawnUnit(g, 'villager', 0, c.x + 1.9, c.y + 1.9);
    give(g, u, gatherOrderFor(g, { node: n })!);
    run(g, 5);
    expect(gathering(u)).toBe(true);
    expect(u.carry).toBeGreaterThan(0);
  });

  it('delivers when it reaches the corner of the drop-off off-centre', () => {
    const g = testGame(); run(g, 0.3);
    const b = tc(g), p = g.s.players[0];
    const x = b.x - 0.97, y = b.y - 0.97; // on a tile that touches the Town Center, 1.37 tiles from it
    expect(g.canStand(x, y, 0)).toBe(true);
    const u = spawnUnit(g, 'villager', 0, x, y);
    const tree = findTreeNear(g, b.x, b.y, 60)!;
    u.order = { t: 'gather', kind: 'wood', node: 0, tx: tree.x, ty: tree.y, phase: 2, drop: 0 };
    u.carry = 8; u.carryKind = 'wood';
    const before = p.res.wood;
    run(g, 2);
    expect(p.res.wood).toBeCloseTo(before + 8, 5);
    expect(gathering(u)).toBe(true);
  });

  it('walks on to a distant forest when the nearby trees are gone', () => {
    const g = testGame(); run(g, 0.3);
    const b = tc(g), p = g.s.players[0];
    const first = findTreeNear(g, b.x, b.y, 60)!;
    // fell everything within 22 tiles except the one tree the villager is sent to
    for (let dy = -22; dy <= 22; dy++) for (let dx = -22; dx <= 22; dx++) {
      const x = first.x + dx, y = first.y + dy;
      if (x < 1 || y < 1 || x >= W - 1 || y >= W - 1 || (dx === 0 && dy === 0)) continue;
      if (g.s.treeKind[y * W + x] === 1) g.setTree(y * W + x, 0, 0);
    }
    g.setTree(first.y * W + first.x, 1, 12);
    const u = spawnUnit(g, 'villager', 0, field(g).x, field(g).y);
    give(g, u, gatherOrderFor(g, { tree: first })!);
    const before = p.res.wood;
    run(g, 240);
    expect(gathering(u)).toBe(true);
    expect(p.res.wood - before).toBeGreaterThan(12); // more than the first tree held
  });

  it('prefers a deposit it can walk to over a nearer one that is sealed off', () => {
    const g = testGame(); run(g, 0.3);
    const c = clearing(g, 4);
    const sealed = spawnNode(g, 'gold', c.x, c.y, 500);
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (dx || dy) spawnNode(g, 'stone', c.x + dx, c.y + dy, 500);
    const u = spawnUnit(g, 'villager', 0, c.x + 3.5, c.y + 0.5);
    expect(findNodeNear(g, u.x, u.y, ['gold'], 60)).toBe(sealed);
    const r = findReachableSource(g, u, 'gold');
    expect(r?.node).toBeDefined();
    expect(r!.node).not.toBe(sealed);
    // sent to the sealed deposit, the villager moves on to the reachable one instead of standing idle
    give(g, u, gatherOrderFor(g, { node: sealed })!);
    run(g, 20);
    expect(gathering(u)).toBe(true);
    expect((u.order as { node: number }).node).not.toBe(sealed.id);
  });

  it('cuts its way out when regrown trees seal it inside the forest', () => {
    const g = testGame(); run(g, 0.3);
    const c = clearing(g, 4), p = g.s.players[0];
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) if (Math.max(Math.abs(dx), Math.abs(dy)) === 2) g.setTree((c.y + dy) * W + c.x + dx, 1, 100);
    const u = spawnUnit(g, 'villager', 0, c.x + 0.5, c.y + 0.5);
    expect(exitTree(g, u, tc(g).x, tc(g).y)).toBeGreaterThanOrEqual(0);
    u.order = { t: 'gather', kind: 'wood', node: 0, tx: c.x + 2, ty: c.y, phase: 2, drop: 0 };
    u.carry = 10; u.carryKind = 'wood';
    const before = p.res.wood;
    run(g, 90);
    expect(p.res.wood).toBeGreaterThan(before);
    expect(gathering(u)).toBe(true);
  });

  it('is not boxed in on open ground', () => {
    const g = testGame(); run(g, 0.3);
    const f = field(g);
    const u = spawnUnit(g, 'villager', 0, f.x, f.y);
    expect(exitTree(g, u, tc(g).x, tc(g).y)).toBe(-1);
  });

  it('stands idle and tells the player only when a resource has really run out', () => {
    const g = testGame(); run(g, 0.3);
    g.s.settings.regen.stone = 0; // no new deposits appear
    const c = clearing(g, 3), p = g.s.players[0];
    for (const n of g.s.nodes.slice()) if (n.type === 'stone') n.amount = 0;
    // stone on the far side of the map is not worth a trek through other kingdoms
    const far = g.nearestFree(p.startX > 128 ? p.startX - 90 : p.startX + 90, p.startY, 0, 20)!;
    spawnNode(g, 'stone', far.x | 0, far.y | 0, 500);
    const n = spawnNode(g, 'stone', c.x, c.y, 4);
    const u = spawnUnit(g, 'villager', 0, c.x + 1.5, c.y + 0.5);
    give(g, u, gatherOrderFor(g, { node: n })!);
    g.events.length = 0;
    const stone = g.s.players[0].res.stone;
    const notes: string[] = [];
    for (let i = 0; i < 1200 && u.order; i++) { g.tick(); for (const e of g.events) if (e.t === 'note') notes.push(e.msg); g.events.length = 0; }
    expect(u.order).toBe(null);
    expect(g.s.players[0].res.stone).toBeCloseTo(stone + 4, 3); // the last load was still delivered
    expect(notes.some((m) => /run out of stone/i.test(m))).toBe(true);
  });

  // Seeds 12345 and 7 lost wood cutters to the off-centre arrival bug within minutes, 2024 had a
  // villager wobbling against a mine for good, and 7 and 99 had cutters sealed in by regrowth.
  it.each([12345, 7, 99, 2024])('24 villagers on wood, gold and stone never stall while resources remain (seed %i)', (seed) => {
    const g = testGame((s) => { s.fog = true; }, seed);
    const p = g.s.players[0];
    const vs: Unit[] = [];
    for (let i = 0; i < 24; i++) { const f = g.nearestFree(p.startX + (i % 6) - 3, p.startY + 4 + ((i / 6) | 0), 0, 10)!; vs.push(spawnUnit(g, 'villager', 0, f.x, f.y)); }
    run(g, 0.2);
    vs.forEach((u, i) => {
      const kind = i < 12 ? 'wood' : i < 18 ? 'gold' : 'stone';
      const o = kind === 'wood' ? gatherOrderFor(g, { tree: findTreeNear(g, p.startX, p.startY, 40, g.s.explored)! }) : gatherOrderFor(g, { node: findNodeNear(g, p.startX, p.startY, [kind], 60)! });
      give(g, u, o!);
    });
    const mark = new Map<number, { t: number; carry: number; x: number; y: number }>();
    const stalled = new Set<number>(), idle = new Set<number>();
    for (let t = 0; t < 21 * 600; t++) {
      g.tick();
      for (const u of vs) {
        if (!u.order) { idle.add(u.id); continue; }
        const m = mark.get(u.id);
        if (!m || Math.abs(u.carry - m.carry) > 0.01 || Math.hypot(u.x - m.x, u.y - m.y) > 0.5) mark.set(u.id, { t: g.s.time, carry: u.carry, x: u.x, y: u.y });
        else if (g.s.time - m.t > 30) stalled.add(u.id);
      }
    }
    expect([...stalled]).toEqual([]);
    expect([...idle]).toEqual([]);
    expect(p.stats.gathered.wood).toBeGreaterThan(3000);
  }, 60000);

  it('a unit pressed against an obstacle is counted as stuck instead of wobbling forever', () => {
    const g = testGame(); run(g, 0.3);
    const c = clearing(g, 3);
    spawnNode(g, 'stone', c.x + 1, c.y, 100); // blocks the tile due east
    const u = spawnUnit(g, 'villager', 0, c.x + 0.88, c.y + 0.65);
    u.stuck = 0;
    const ys: number[] = [];
    for (let i = 0; i < 20; i++) { moveDirect(g, u, c.x + 3.5, c.y + 0.5, 0.2); ys.push(u.y); }
    expect(u.stuck).toBeGreaterThan(6);
    expect(Math.abs(ys[19] - ys[5])).toBeLessThan(1e-9); // settled, not oscillating
  });
});

describe('gatherers spread out', () => {
  /** Working villagers per source and per standing tile. */
  function crowding(g: Game, vs: Unit[]) {
    const src = new Map<number, number>(), tile = new Map<number, number>();
    for (const u of vs) {
      const o = u.order;
      if (o?.t !== 'gather' || o.phase !== 1) continue;
      const k = o.ty * W + o.tx, t = (u.y | 0) * W + (u.x | 0);
      src.set(k, (src.get(k) ?? 0) + 1); tile.set(t, (tile.get(t) ?? 0) + 1);
    }
    return { most: Math.max(0, ...src.values()), shared: [...tile.values()].filter((n) => n > 1).reduce((a, b) => a + b, 0) };
  }
  it('six villagers sent to one tree work it two at a time, each from its own tile', () => {
    const g = testGame();
    const p = g.s.players[0];
    const t = findTreeNear(g, p.startX, p.startY, 40)!;
    const vs: Unit[] = [];
    for (let i = 0; i < 6; i++) { const f = g.nearestFree(t.x + 3, t.y + 3, 0, 8)!; vs.push(spawnUnit(g, 'villager', 0, f.x, f.y)); }
    for (const u of vs) give(g, u, gatherOrderFor(g, { tree: t })!);
    let worst = 0, shared = 0;
    for (let s = 0; s < 120; s++) { run(g, 1); if (s > 30) { const c = crowding(g, vs); worst = Math.max(worst, c.most); shared += c.shared; } }
    expect(worst).toBeLessThanOrEqual(2);
    expect(shared / 90).toBeLessThan(0.5);
    expect(vs.every(gathering)).toBe(true);
  });
  it('the planner spreads new miners over the tiles of a deposit', () => {
    const g = testGame();
    g.s.auto.eco.preset = 'gold'; g.s.auto.eco.trainVillagers = false;
    const p = g.s.players[0];
    for (let i = 0; i < 9; i++) { const f = g.nearestFree(p.startX + 3, p.startY + 3, 0, 8)!; spawnUnit(g, 'villager', 0, f.x, f.y); }
    setSystem(g, 'eco', true);
    run(g, 90);
    const vs = g.s.units.filter((u) => u.owner === 0 && u.type === 'villager');
    const miners = vs.filter((u) => u.order?.t === 'gather' && u.order.kind === 'gold');
    expect(miners.length).toBeGreaterThanOrEqual(4);
    const per = new Map<number, number>();
    for (const u of miners) { const n = (u.order as { node: number }).node; per.set(n, (per.get(n) ?? 0) + 1); }
    expect(Math.max(...per.values())).toBeLessThanOrEqual(3);
  });
});
