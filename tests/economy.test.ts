// The shared economic planner and the economy advisor: no resource is starved while others pile up.
import { describe, it, expect } from 'vitest';
import { testGame, run, fortNear, soldier } from './helpers';
import type { Game } from '../src/core/game';
import { W } from '../src/core/types';
import { setSystem } from '../src/automation/index';
import { gatherOrderFor, findTreeNear } from '../src/resources/gathering';
import { removeNode, spawnNode, canPlace } from '../src/entities/factory';
import { give } from '../src/core/commands';
import { findDeposit, DEPOSIT_FAR } from '../src/ai/ai';
import { makeCtx } from '../src/automation/context';

const vils = (g: Game) => g.s.units.filter((u) => u.owner === 0 && u.type === 'villager' && !u.dead);
/** A world where no new gold deposits appear. */
const noRegen = () => testGame((s) => { s.regenPreset = 'custom'; s.regen.gold = 0; });
const home = (g: Game) => ({ x: g.human.startX, y: g.human.startY });

/** Remove every gold deposit within `r` tiles of the human's start. */
function mineOut(g: Game, r: number) {
  const h = home(g);
  for (const n of g.s.nodes.slice()) if (n.type === 'gold' && Math.hypot(n.x - h.x, n.y - h.y) < r) removeNode(g, n);
}
/** A gold deposit on open land about `d` tiles from the human's start, away from the AI. */
function goldAt(g: Game, d: number) {
  const h = home(g), ai = g.s.players[1];
  const a0 = Math.atan2(h.y - ai.startY, h.x - ai.startX);
  for (let k = 0; k < 64; k++) {
    const a = a0 + (k % 2 ? 1 : -1) * Math.floor(k / 2) * 0.1;
    const x = Math.round(h.x + Math.cos(a) * d), y = Math.round(h.y + Math.sin(a) * d);
    if (x < 6 || y < 6 || x > W - 8 || y > W - 8 || !canPlace(g, 'miningCamp', x - 1, y - 1, 0) || !canPlace(g, 'miningCamp', x + 2, y + 2, 0)) continue;
    return spawnNode(g, 'gold', x, y, 800);
  }
  throw new Error('no room for gold');
}

describe('gold and stone further afield', () => {
  it('walks to a deposit beyond the old 50-tile limit and founds a mining camp there', () => {
    const g = testGame();
    mineOut(g, 90);
    const n = goldAt(g, 64);
    g.s.auto.eco.preset = 'gold'; g.s.auto.eco.trainVillagers = false;
    for (const r of ['food', 'wood', 'gold', 'stone'] as const) g.human.res[r] = 500;
    setSystem(g, 'eco', true);
    run(g, 150);
    const camp = g.s.buildings.find((b) => b.owner === 0 && b.type === 'miningCamp');
    expect(camp).toBeTruthy();
    expect(Math.hypot(camp!.x - n.x, camp!.y - n.y)).toBeLessThan(9);
    expect(vils(g).some((v) => v.order?.t === 'gather' && v.order.kind === 'gold')).toBe(true);
  });
  it('prefers a deposit beside its own drop-off, and never one beside an enemy town', () => {
    const g = testGame();
    mineOut(g, 200);
    const near = goldAt(g, 40);
    const c = makeCtx(g, g.human);
    expect(findDeposit(g, c, 'gold')?.id).toBe(near.id);
    // an enemy fortress beside it: the deposit is no longer considered safe
    fortNear(g, 'watchtower', 1, near.x - home(g).x + 5, near.y - home(g).y);
    expect(findDeposit(g, makeCtx(g, g.human), 'gold')).toBeNull();
    expect(DEPOSIT_FAR).toBeGreaterThan(50);
  });
});

describe('workforce balancing', () => {
  it('moves villagers to the next shortfall when one resource cannot be had at all', () => {
    const g = noRegen();
    mineOut(g, 400);
    for (const n of g.s.nodes.slice()) if (n.type === 'berries') removeNode(g, n);
    const E = g.s.auto.eco;
    E.preset = 'custom'; E.alloc = { food: 30, wood: 10, gold: 60, stone: 0 }; E.trainVillagers = false; E.autoBuild = true;
    for (const r of ['food', 'wood', 'gold', 'stone'] as const) g.human.res[r] = 400;
    const h = home(g);
    for (let i = 0; i < 10; i++) { const f = g.nearestFree(h.x + 4, h.y + 4, 0, 10)!; soldier(g, 'villager', 0, f.x, f.y); }
    // everyone starts on wood
    for (const v of vils(g)) give(g, v, gatherOrderFor(g, { tree: findTreeNear(g, v.x, v.y, 40)! })!);
    setSystem(g, 'eco', true);
    run(g, 60);
    const food = vils(g).filter((v) => (v.order?.t === 'gather' && v.order.kind === 'food') || v.order?.t === 'hunt' || (v.order?.t === 'build' && g.buildings.get(v.order.id)?.type === 'farm')).length;
    expect(food).toBeGreaterThanOrEqual(2);
  });
});

describe('market as a last resort', () => {
  function starved() {
    const g = noRegen();
    mineOut(g, 400);
    g.human.age = 1;
    const E = g.s.auto.eco;
    E.trainVillagers = false; E.reserve.gold = 300;
    g.human.res.gold = 0;
    return g;
  }
  it('sells a large surplus for gold that nobody can mine', () => {
    const g = starved();
    fortNear(g, 'market', 0, 6, -8);
    g.human.res.wood = 3000;
    setSystem(g, 'eco', true);
    run(g, 20);
    expect(g.human.res.gold).toBeGreaterThan(100);
    expect(g.human.stats.gathered.gold).toBe(0);
    expect(g.human.res.wood).toBeGreaterThanOrEqual(1000);
  });
  it('builds a market for it, and never sells below the surplus line', () => {
    const g = starved();
    g.human.res.wood = 3000;
    setSystem(g, 'eco', true);
    run(g, 5);
    expect(g.s.buildings.some((b) => b.owner === 0 && b.type === 'market')).toBe(true);
    const h = starved();
    fortNear(h, 'market', 0, 6, -8);
    h.human.res.wood = 1100; h.human.res.food = 900; h.human.res.stone = 200;
    setSystem(h, 'eco', true);
    run(h, 20);
    expect(h.human.res.gold).toBe(0);
  });
});
