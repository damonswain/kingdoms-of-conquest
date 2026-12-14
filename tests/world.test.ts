import { describe, it, expect } from 'vitest';
import { testGame, run, field, soldier, fortNear } from './helpers';
import { W } from '../src/core/types';
import { REGEN } from '../src/config/regen';
import { ECONOMY } from '../src/config/economy';
import { fellTree, gatherOrderFor } from '../src/resources/gathering';
import { removeNode } from '../src/entities/factory';
import { killUnit } from '../src/combat/combat';
import { give, train, orderMove } from '../src/core/commands';
import { setDiplo, declareWar, sendResources } from '../src/diplomacy/diplomacy';
import { eliminate } from '../src/systems/victory';
import { startRetreat } from '../src/healing/retreat';
import { unitStats } from '../src/entities/stats';

function aTree(g: ReturnType<typeof testGame>) {
  const p = g.s.players[0];
  let best = -1, bd = 1e9;
  for (let i = 0; i < g.s.treeKind.length; i++) if (g.s.treeKind[i] === 1) { const d = Math.hypot((i % W) - p.startX, ((i / W) | 0) - p.startY); if (d > 20 && d < bd) { bd = d; best = i; } }
  return best;
}

describe('renewable resources', () => {
  it('a felled tree leaves a stump that regrows after 5-10 game minutes', () => {
    const g = testGame();
    const i = aTree(g);
    fellTree(g, i);
    expect(g.s.treeKind[i]).toBe(2);
    const due = g.s.treeRegrow[i] - g.s.time;
    expect(due).toBeGreaterThanOrEqual(REGEN.treeRegrowMin);
    expect(due).toBeLessThanOrEqual(REGEN.treeRegrowMax);
    run(g, REGEN.treeRegrowMin - 5);
    expect(g.s.treeKind[i]).toBe(2);
    run(g, REGEN.treeRegrowMax - REGEN.treeRegrowMin + 10);
    expect(g.s.treeKind[i]).toBe(1);
    expect(g.s.treeWood[i]).toBe(ECONOMY.treeWood);
  });
  it('villagers actually chop a tree down and bank the wood', () => {
    const g = testGame();
    const p = g.s.players[0];
    const v = g.s.units.find((u) => u.owner === 0 && u.type === 'villager')!;
    const i = aTree(g);
    const wood0 = p.res.wood;
    give(g, v, gatherOrderFor(g, { tree: { x: i % W, y: (i / W) | 0 } })!);
    run(g, 240);
    expect(p.res.wood).toBeGreaterThan(wood0);
    expect(p.stats.gathered.wood).toBeGreaterThan(0);
  });
  it('regeneration can be disabled', () => {
    const g = testGame((s) => { s.regenPreset = 'disabled'; });
    const i = aTree(g);
    fellTree(g, i);
    for (const n of g.s.nodes.slice()) if (n.type === 'gold') removeNode(g, n);
    run(g, REGEN.treeRegrowMax + 30);
    expect(g.s.treeKind[i]).toBe(2);
    expect(g.s.nodes.some((n) => n.type === 'gold')).toBe(false);
  });
  it.each(['gold', 'stone'] as const)('%s deposits come back when the map runs dry', (type) => {
    const g = testGame();
    for (const n of g.s.nodes.slice()) if (n.type === type) removeNode(g, n);
    expect(g.s.nodes.some((n) => n.type === type)).toBe(false);
    run(g, 30);
    const fresh = g.s.nodes.filter((n) => n.type === type);
    expect(fresh.length).toBeGreaterThan(0);
    // never on top of a settlement
    for (const n of fresh) expect(g.nearBuilding(n.x + 0.5, n.y + 0.5, 6)).toBeFalsy();
  });
  it('timed deposits are scheduled 3-7 game minutes ahead', () => {
    const g = testGame();
    for (const k of ['gold', 'stone'] as const) {
      expect(g.s.regenT[k] - g.s.time).toBeGreaterThanOrEqual(REGEN.goldIntervalMin);
      expect(g.s.regenT[k] - g.s.time).toBeLessThanOrEqual(REGEN.goldIntervalMax);
    }
  });
  it('wildlife repopulates', () => {
    const g = testGame();
    for (const u of g.s.units) if (u.owner < 0) { u.dead = true; }
    run(g, 0.2);
    for (const n of g.s.nodes.slice()) if (n.type === 'carcass') removeNode(g, n);
    expect(g.s.units.filter((u) => u.owner < 0)).toHaveLength(0);
    run(g, REGEN.animalInterval * 3 + 5);
    expect(g.s.units.filter((u) => u.type === 'deer').length).toBeGreaterThan(0);
  });
});

describe('population', () => {
  it('has no cap: hundreds of units and the town center still trains', () => {
    const g = testGame(); const f = field(g);
    for (let i = 0; i < 400; i++) soldier(g, 'militia', 0, f.x + (i % 20) * 0.5, f.y + ((i / 20) | 0) * 0.5);
    const tc = g.s.buildings.find((b) => b.owner === 0 && b.type === 'townCenter')!;
    const n = g.s.units.filter((u) => u.owner === 0).length;
    g.s.players[0].res.food = 1000;
    expect(train(g, tc, 'villager')).toBe('');
    run(g, 60);
    expect(g.s.units.filter((u) => u.owner === 0).length).toBe(n + 1);
  });
});

describe('diplomacy', () => {
  const pair = (g: ReturnType<typeof testGame>) => { const f = field(g); return [soldier(g, 'swordsman', 0, f.x, f.y), soldier(g, 'swordsman', 1, f.x + 1.2, f.y)]; };
  it('enemies fight on sight', () => {
    const g = testGame(); const [a, b] = pair(g);
    run(g, 6);
    expect(a.hp < unitStats(g, a).maxHp || b.hp < unitStats(g, b).maxHp || a.dead || b.dead).toBe(true);
  });
  it.each(['ally', 'neutral'] as const)('%s soldiers leave each other alone', (rel) => {
    const g = testGame(); setDiplo(g, 0, 1, rel);
    const [a, b] = pair(g);
    run(g, 15);
    expect(a.hp).toBe(unitStats(g, a).maxHp); expect(b.hp).toBe(unitStats(g, b).maxHp);
  });
  it('declaring war turns allies into enemies, symmetrically', () => {
    const g = testGame(); setDiplo(g, 0, 1, 'ally');
    expect(g.allied(0, 1) && g.allied(1, 0)).toBe(true);
    const [a, b] = pair(g);
    declareWar(g, 0, 1);
    expect(g.s.diplo[0][1]).toBe('war'); expect(g.s.diplo[1][0]).toBe('war');
    expect(g.hostile(1, 0)).toBe(true);
    run(g, 8);
    expect(a.hp < unitStats(g, a).maxHp || b.hp < unitStats(g, b).maxHp).toBe(true);
  });
  it('tribute moves resources', () => {
    const g = testGame();
    const [p, q] = g.s.players; const w0 = p.res.wood, w1 = q.res.wood;
    expect(sendResources(g, 0, 1, 'wood', 100)).toBe(true);
    expect(p.res.wood).toBe(w0 - 100); expect(q.res.wood).toBe(w1 + 100);
    expect(sendResources(g, 0, 1, 'wood', 1e9)).toBe(false);
  });
  it('locked diplomacy cannot be changed', () => {
    const g = testGame((s) => { s.diplomacy.locked = true; s.players[0].team = 1; s.players[1].team = 1; });
    expect(g.allied(0, 1)).toBe(true);
    declareWar(g, 0, 1);
    expect(g.allied(0, 1)).toBe(true);
  });
});

describe('automatic retreat', () => {
  it('is off by default', () => {
    const g = testGame(); const f = field(g);
    expect(g.s.players[0].retreat.enabled).toBe(false);
    fortNear(g, 'castle', 0);
    const u = soldier(g, 'swordsman', 0, f.x, f.y); u.hp = 1;
    run(g, 5);
    expect(u.retreating).toBe(false); expect(u.inside).toBe(0);
  });
  it('wounded soldiers walk to the nearest stronghold and heal when enabled', () => {
    const g = testGame(); const f = field(g);
    const p = g.s.players[0]; p.retreat.enabled = true;
    expect(p.retreat.thresholds).toEqual([0.1, 0.15, 0.2, 0.25]);
    const b = fortNear(g, 'castle', 0);
    const gold = soldier(g, 'swordsman', 0, f.x, f.y, 100), std = soldier(g, 'swordsman', 0, f.x + 1, f.y);
    gold.hp = unitStats(g, gold).maxHp * 0.22; // below the Gold threshold of 25%
    std.hp = unitStats(g, std).maxHp * 0.22; // above the Standard threshold of 10%
    run(g, 40);
    expect(gold.inside).toBe(b.id);
    expect(std.inside).toBe(0);
    expect(gold.hp).toBeGreaterThan(unitStats(g, gold).maxHp * 0.22);
  });
  it('a manual order overrides the retreat', () => {
    const g = testGame(); const f = field(g);
    g.s.players[0].retreat.enabled = true;
    fortNear(g, 'castle', 0, 0, 25);
    const u = soldier(g, 'knight', 0, f.x, f.y); u.hp = 2;
    run(g, 1);
    expect(u.retreating).toBe(true);
    orderMove(g, [u.id], f.x - 3, f.y);
    run(g, 6);
    expect(u.retreating).toBe(false); expect(u.inside).toBe(0);
  });
  it('with nowhere to go the soldier falls back to the rally point', () => {
    const g = testGame(); const f = field(g, 0, 30);
    for (const b of g.s.buildings) if (b.owner === 0) b.progress = 0.5; // no usable stronghold
    const u = soldier(g, 'knight', 0, f.x, f.y);
    expect(startRetreat(g, u)).toBe(true);
    expect(u.order?.t).toBe('move');
  });
});

describe('victory', () => {
  it('conquest is won when every enemy falls, and play continues', () => {
    const g = testGame();
    eliminate(g, g.s.players[1]);
    run(g, 3);
    expect(g.s.outcome).toBe('won');
    expect(g.events.some((e) => e.t === 'gameover') || g.s.outcomeShown).toBeTruthy();
    const t = g.s.time; const tc = g.s.buildings.find((b) => b.owner === 0 && b.type === 'townCenter')!;
    expect(train(g, tc, 'villager')).toBe('');
    run(g, 60);
    expect(g.s.time).toBeGreaterThan(t + 59);
    expect(g.s.units.filter((u) => u.owner === 0 && u.type === 'villager').length).toBeGreaterThan(3);
  });
  it('allies share the victory', () => {
    const g = testGame((s) => { const d = s.players[1]; s.players.push({ ...d, civ: 'vikings', color: '#2e9e4f' }); });
    setDiplo(g, 0, 1, 'ally');
    eliminate(g, g.s.players[2]);
    run(g, 3);
    expect(g.s.outcome).toBe('won');
  });
  it('losing everything is a defeat', () => {
    const g = testGame();
    eliminate(g, g.s.players[0]);
    run(g, 3);
    expect(g.s.outcome).toBe('lost');
  });
  it('endless sandbox never ends', () => {
    const g = testGame((s) => { s.mode = 'sandbox'; });
    eliminate(g, g.s.players[1]);
    run(g, 5);
    expect(g.s.outcome).toBe('');
  });
});
