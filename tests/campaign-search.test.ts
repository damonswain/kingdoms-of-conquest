// A full conquest must not stall when the enemy's last buildings or people are out of sight:
// the army searches for them, fairly (fog respected), until the enemy is defeated.
import { describe, it, expect } from 'vitest';
import { testGame, run, soldier, fort, sameState } from './helpers';
import type { Game } from '../src/core/game';
import { canPlace } from '../src/entities/factory';
import { destroyBuilding, killUnit } from '../src/combat/combat';
import { setSystem, assignUnits } from '../src/automation/index';
import { serialize, deserialize } from '../src/save/serialize';
import { W } from '../src/core/types';

function hideout() {
  const g = testGame((s) => { s.fog = true; });
  const tp = g.s.players[1], me = g.human;
  for (const b of g.s.buildings.filter((b) => b.owner === 1)) destroyBuilding(g, b, true);
  for (const u of g.s.units.filter((u) => u.owner === 1)) killUnit(g, u, null);
  g.s.units = g.s.units.filter((u) => !u.dead); g.rebuild();
  // their last Lumber Camp lies well away from their homeland, on the side away from us, out of sight
  let camp = null;
  for (let r = 55; r < 110 && !camp; r += 3) for (let k = 0; k < 24 && !camp; k++) {
    const a = (k / 24) * Math.PI * 2;
    const x = Math.round(tp.startX + Math.cos(a) * r), y = Math.round(tp.startY + Math.sin(a) * r);
    if (Math.hypot(x - me.startX, y - me.startY) < r + 20) continue;
    if (x > 4 && y > 4 && x < W - 6 && y < W - 6 && canPlace(g, 'lumberCamp', x, y, 1) && !g.s.explored[y * W + x]) camp = fort(g, 'lumberCamp', 1, x, y);
  }
  if (!camp) throw new Error('no hideout');
  const f = g.nearestFree(camp.x + camp.w + 1, camp.y + 1, 1, 6)!;
  const vil = soldier(g, 'villager', 1, f.x, f.y);
  // our army stands in their (empty) homeland
  const army = [];
  for (let i = 0; i < 14; i++) { const p = g.nearestFree(tp.startX + (i % 4) - 2, tp.startY + ((i / 4) | 0) - 2, 0, 8)!; army.push(soldier(g, 'knight', 0, p.x, p.y)); }
  assignUnits(g, army.map((u) => u.id), 'army');
  const C = g.s.auto.campaign;
  C.target = 1; C.strategy = 'conquest'; C.minSize = 10;
  g.s.auto.army.rally = { x: tp.startX, y: tp.startY };
  return { g, tp, camp, vil, army, C };
}

describe('a conquest hunts down the last of the enemy', () => {
  it('searches unexplored ground and finishes the enemy off, never using what it cannot see', () => {
    const { g, tp, camp, vil, army, C } = hideout();
    expect(camp.seen & 1).toBe(0);
    setSystem(g, 'campaign', true);
    const texts = new Set<string>();
    let cheat = '';
    for (let s = 0; s < 15 * 60 && tp.alive; s++) {
      run(g, 1);
      texts.add(g.s.auto.status.campaign.text);
      const vVisible = !vil.dead && g.visible[(vil.y | 0) * W + (vil.x | 0)];
      for (const u of army) {
        if (u.dead) continue;
        const o = u.order;
        if (o?.t === 'attack' && ((o.id === camp.id && !(camp.seen & 1)) || (o.id === vil.id && !vVisible))) cheat = `attacked unseen at ${g.s.time}`;
      }
      if (!(camp.seen & 1) && C.objId === camp.id) cheat = 'objective unseen';
    }
    expect(cheat).toBe('');
    expect([...texts]).toContain('Searching for the last of the enemy');
    expect(tp.alive).toBe(false);
    run(g, 2);
    expect(C.on).toBe(false);
    expect(C.note).toMatch(/defeated/);
  }, 60000);
  it('the search is saved and carries on after loading', () => {
    const { g, C } = hideout();
    setSystem(g, 'campaign', true);
    for (let s = 0; s < 300 && g.s.auto.status.campaign.text !== 'Searching for the last of the enemy'; s++) run(g, 1);
    run(g, 20);
    expect(C.search.cells.length).toBeGreaterThan(0);
    const g2 = deserialize(serialize(g));
    expect(g2.s.auto.campaign.search).toEqual(C.search);
    run(g, 30); run(g2, 30);
    expect(sameState(g, g2)).toBe('');
  }, 60000);
});

describe('the search covers the whole map', () => {
  it.each([12345, 777])('finds two villagers hidden in far corners (seed %i)', (seed) => {
    const g = testGame((s) => { s.fog = true; }, seed);
    const tp = g.s.players[1], me = g.human;
    for (const b of g.s.buildings.filter((b) => b.owner === 1)) destroyBuilding(g, b, true);
    for (const u of g.s.units.filter((u) => u.owner === 1)) killUnit(g, u, null);
    g.s.units = g.s.units.filter((u) => !u.dead); g.rebuild();
    const corners = [[12, 12], [W - 14, 12], [12, W - 14], [W - 14, W - 14]].filter(([x, y]) => Math.hypot(x - me.startX, y - me.startY) > 100).slice(0, 2);
    for (const [x, y] of corners) { const f = g.nearestFree(x, y, 1, 10)!; soldier(g, 'villager', 1, f.x, f.y); }
    const army = [];
    for (let i = 0; i < 15; i++) { const p = g.nearestFree(me.startX + 5 + (i % 4), me.startY + 5 + ((i / 4) | 0), 0, 8)!; army.push(soldier(g, 'knight', 0, p.x, p.y)); }
    assignUnits(g, army.map((u) => u.id), 'army');
    const C = g.s.auto.campaign;
    C.target = 1; C.strategy = 'conquest'; C.minSize = 10;
    setSystem(g, 'campaign', true);
    for (let s = 0; s < 30 * 60 && tp.alive; s++) run(g, 1);
    expect(tp.alive).toBe(false);
  });
  it('once the enemy is beaten the whole army comes home', () => {
    const { g, tp, army } = hideout();
    const me = g.human;
    g.s.auto.army.rally = { x: me.startX + 8, y: me.startY + 8 };
    setSystem(g, 'campaign', true);
    for (let s = 0; s < 15 * 60 && tp.alive; s++) run(g, 1);
    expect(tp.alive).toBe(false);
    run(g, 180);
    const home = army.filter((u) => !u.dead && Math.hypot(u.x - me.startX, u.y - me.startY) < 25).length;
    expect(home).toBe(army.filter((u) => !u.dead).length);
  });
});
