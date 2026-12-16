// The town bell: villagers run into the Town Center, and every five of them add an arrow.
import { describe, it, expect } from 'vitest';
import { testGame, run, soldier, fort } from './helpers';
import type { Game } from '../src/core/game';
import type { Building, Projectile, Unit } from '../src/core/types';
import { GARRISON_DEFAULTS } from '../src/config/garrison';
import { defaultSettings, validateSettings } from '../src/config/gameDefaults';
import { canPlace } from '../src/entities/factory';
import { buildingAttack, garrisonCapacity } from '../src/entities/stats';
import { arrowCount, buildingArrows, volleyInfo, volleyCapable, garrisonVillagers } from '../src/combat/volley';
import { enterGarrison, releaseUnit } from '../src/healing/garrison';
import { ringBell, ringBellInfo, allClear, orderMove } from '../src/core/commands';
import { distRect } from '../src/core/game';
import { applyTech } from '../src/systems/buildings';
import { serialize, deserialize } from '../src/save/serialize';
import { staffStrongholds } from '../src/ai/ai';
import { setSystem } from '../src/automation/index';
import { ACTION_MAP, builtinProfiles } from '../src/ui/actions';
import type { App } from '../src/ui/app';

const V = GARRISON_DEFAULTS.volley;
const townCenter = (g: Game, owner = 0) => g.s.buildings.find((b) => b.owner === owner && b.type === 'townCenter')!;
const villagers = (g: Game, owner = 0) => g.s.units.filter((u) => u.owner === owner && u.type === 'villager' && !u.dead);
function fill(g: Game, b: Building, type: string, n: number): Unit[] {
  const out: Unit[] = [];
  for (let i = 0; i < n; i++) { const u = soldier(g, type, b.owner, b.x - 1, b.y - 1); enterGarrison(g, u, b); out.push(u); }
  return out;
}
/** Extra villagers standing on open ground near the Town Center. */
function crowd(g: Game, tc: Building, n: number, dist = 6): Unit[] {
  const out: Unit[] = [];
  for (let i = 0; i < n; i++) { const a = (i / n) * 6.283, f = g.nearestFree(tc.x + 2 + Math.cos(a) * dist, tc.y + 2 + Math.sin(a) * dist, tc.owner, 8)!; out.push(soldier(g, 'villager', tc.owner, f.x, f.y)); }
  return out;
}
function dummy(g: Game, b: Building, slot = 0, owner = 1): Unit {
  const f = g.nearestFree(b.x + b.w + 2 + slot, b.y + b.h / 2, owner, 8)!;
  const u = soldier(g, 'knight', owner, f.x, f.y);
  u.stance = 'passive'; u.hp = 1e6;
  return u;
}
function nextVolley(g: Game, b: Building, ticks = 80): Projectile[] {
  for (let i = 0; i < ticks; i++) {
    const before = new Set(g.s.projectiles);
    g.tick();
    const fresh = g.s.projectiles.filter((p) => !before.has(p) && p.fromBuilding && p.srcId === b.id);
    if (fresh.length) return fresh;
  }
  return [];
}

describe('villagers in the Town Center add arrows', () => {
  it.each([[0, 1], [4, 1], [5, 2], [9, 2], [10, 3], [14, 3], [15, 4]])('%i villagers: %i arrows', (n, arrows) => {
    expect(arrowCount(V, 'townCenter', n, 15)).toBe(arrows);
  });
  it('one arrow for every five, up to the maximum of five', () => {
    expect(V.villagersPerArrow).toEqual({ townCenter: 5 });
    expect(V.maxArrows.townCenter).toBe(5);
    expect([19, 20, 24, 25, 60].map((n) => arrowCount(V, 'townCenter', n, 60))).toEqual([4, 5, 5, 5, 5]);
    expect(validateSettings(defaultSettings())).toEqual([]);
  });
  it('the number per arrow is a setting', () => {
    const v = { ...V, villagersPerArrow: { townCenter: 3 } };
    expect([2, 3, 6, 9, 12, 15].map((n) => arrowCount(v, 'townCenter', n, 15))).toEqual([1, 2, 3, 4, 5, 5]);
  });
  it.each([[0, 1], [4, 1], [5, 2], [10, 3], [15, 4]])('a Town Center holding %i villagers looses %i real arrows', (n, arrows) => {
    const g = testGame(); const tc = townCenter(g);
    fill(g, tc, 'villager', n);
    const t = dummy(g, tc);
    const v = nextVolley(g, tc);
    expect(v).toHaveLength(arrows);
    for (const p of v) { expect(p.atk).toBeCloseTo(buildingAttack(g, tc), 9); expect(p.targetId).toBe(t.id); }
  });
  it('soldiers and archers inside do not add arrows to a Town Center', () => {
    const g = testGame(); const tc = townCenter(g);
    fill(g, tc, 'archer', 8); fill(g, tc, 'swordsman', 7);
    expect(tc.garrison).toHaveLength(15);
    expect(buildingArrows(g, tc)).toBe(1);
    expect(volleyCapable(g, tc)).toBe(false); // so archers are never stationed in it
  });
  it('a mixed garrison counts only its villagers', () => {
    const g = testGame(); const tc = townCenter(g);
    fill(g, tc, 'villager', 7); fill(g, tc, 'archer', 8);
    expect(garrisonVillagers(g, tc)).toBe(7);
    expect(volleyInfo(g, tc)).toMatchObject({ crew: 'villager', garrison: 15, archers: 7, capacity: 15, arrows: 2, max: 4, nextAt: 10, need: 3, steps: [5, 10, 15] });
  });
  it('villagers do not add arrows to castles, and archers still do', () => {
    const g = testGame(); const tc = townCenter(g);
    let castle: Building | null = null;
    for (let r = 8; r < 40 && !castle; r++) for (const [dx, dy] of [[r, 0], [0, r], [-r, 0], [0, -r]]) if (!castle && canPlace(g, 'castle', tc.x + dx, tc.y + dy, 0)) castle = fort(g, 'castle', 0, tc.x + dx, tc.y + dy);
    fill(g, castle!, 'villager', 15);
    expect(buildingArrows(g, castle!)).toBe(1);
    fill(g, castle!, 'archer', 15);
    expect(buildingArrows(g, castle!)).toBe(3);
    expect(volleyInfo(g, castle!).crew).toBe('archer');
  });
  it('a bigger garrison (Great Halls) makes room for the fifth arrow', () => {
    const g = testGame(); const tc = townCenter(g);
    expect(volleyInfo(g, tc)).toMatchObject({ capacity: 15, max: 4 });
    applyTech(g, 0, 'quarters');
    expect(garrisonCapacity(g, tc)).toBe(22);
    fill(g, tc, 'villager', 20);
    expect(volleyInfo(g, tc)).toMatchObject({ capacity: 22, arrows: 5, max: 5, nextAt: 0 });
  });
  it('the count follows villagers in and out at once', () => {
    const g = testGame(); const tc = townCenter(g);
    const vs = fill(g, tc, 'villager', 5);
    expect(buildingArrows(g, tc)).toBe(2);
    releaseUnit(g, tc, vs[0]);
    expect(buildingArrows(g, tc)).toBe(1);
  });
  it('an AI Town Center follows the same rule, and archers are not stationed in one', () => {
    const g = testGame(); const tc = townCenter(g, 1);
    fill(g, tc, 'villager', 10);
    const t = dummy(g, tc, 0, 0);
    expect(nextVolley(g, tc)).toHaveLength(3);
    const archers = [0, 1, 2, 3].map((i) => { const f = g.nearestFree(tc.x - 3 - i, tc.y + 5, 1, 6)!; return soldier(g, 'archer', 1, f.x, f.y); });
    g.tick();
    expect(staffStrongholds(g, 1, archers, { target: 1, prefer: 'castle', maxShare: 1, standing: true }).stationed).toBe(0);
    expect(t.dead).toBeFalsy();
  });
});

describe('ringing the bell', () => {
  it('calls in the villagers near the Town Center, and only them', () => {
    const g = testGame(); const tc = townCenter(g);
    const near = villagers(g);
    const far = (() => { const f = g.nearestFree(tc.x + 40, tc.y + 2, 0, 12)!; return soldier(g, 'villager', 0, f.x, f.y); })();
    const guard = (() => { const f = g.nearestFree(tc.x - 4, tc.y + 6, 0, 6)!; return soldier(g, 'swordsman', 0, f.x, f.y); })();
    expect(near.length).toBeGreaterThanOrEqual(5);
    expect(ringBell(g, tc)).toBe(near.length);
    expect(tc.bell).toBe(true);
    run(g, 25);
    expect(near.every((u) => u.inside === tc.id)).toBe(true);
    expect(far.inside).toBe(0); expect(far.bell).toBeUndefined();
    expect(guard.inside).toBe(0); expect(guard.order).toBeNull();
    expect(buildingArrows(g, tc)).toBe(1 + Math.floor(near.length / 5));
  });
  it('the reach is the bellRadius setting', () => {
    const g = testGame((s) => { s.garrison.bellRadius = 60; }); const tc = townCenter(g);
    const f = g.nearestFree(tc.x + 40, tc.y + 2, 0, 12)!;
    const far = soldier(g, 'villager', 0, f.x, f.y);
    ringBell(g, tc);
    expect(far.order).toMatchObject({ t: 'garrison', id: tc.id });
  });
  it('the all clear sends everyone back to the work they left', () => {
    const g = testGame(); const tc = townCenter(g);
    setSystem(g, 'eco', true);
    run(g, 40); // the advisor has put everyone to work
    const vs = villagers(g);
    const jobs = new Map(vs.map((u) => [u.id, u.order && u.order.t === 'gather' ? `${u.order.kind}:${u.order.node}:${u.order.tx},${u.order.ty}` : u.order?.t]));
    expect([...jobs.values()].filter((j) => String(j).includes(':')).length).toBeGreaterThanOrEqual(4);
    expect(ringBell(g, tc)).toBe(vs.length);
    expect(vs.every((u) => u.ovr)).toBe(true); // the player's order outranks the advisor
    run(g, 30);
    expect(vs.every((u) => u.inside === tc.id)).toBe(true);
    const wood = g.human.stats.gathered.wood + g.human.stats.gathered.food;
    expect(allClear(g, tc)).toBe(vs.length);
    expect(tc.bell).toBeUndefined();
    for (const u of vs) {
      expect(u.inside).toBe(0); expect(u.bell).toBeUndefined(); expect(u.ovr).toBe(false);
      const j = u.order && u.order.t === 'gather' ? `${u.order.kind}:${u.order.node}:${u.order.tx},${u.order.ty}` : u.order?.t;
      expect(j).toBe(jobs.get(u.id));
    }
    run(g, 60);
    expect(g.human.stats.gathered.wood + g.human.stats.gathered.food).toBeGreaterThan(wood);
    expect(vs.filter((u) => !u.order || u.inside)).toHaveLength(0);
  });
  it('a full Town Center sends the overflow to another stronghold nearby, or leaves them at work', () => {
    const g = testGame(); const tc = townCenter(g);
    const extra = crowd(g, tc, 16, 8);
    const all = villagers(g);
    expect(ringBell(g, tc)).toBe(15);
    run(g, 30);
    expect(tc.garrison).toHaveLength(15);
    expect(buildingArrows(g, tc)).toBe(4);
    expect(all.filter((u) => !u.inside)).toHaveLength(all.length - 15);
    allClear(g, tc);
    // with a watchtower in reach, five more find shelter there
    let tower: Building | null = null;
    for (let r = 6; r < 18 && !tower; r++) for (const [dx, dy] of [[r, 0], [0, r], [-r, 0], [0, -r]]) if (!tower && canPlace(g, 'watchtower', tc.x + dx, tc.y + dy, 0)) tower = fort(g, 'watchtower', 0, tc.x + dx, tc.y + dy);
    expect(ringBell(g, tc)).toBe(20);
    run(g, 40);
    expect(tc.garrison).toHaveLength(15);
    expect(tower!.garrison).toHaveLength(5);
    expect(extra.length).toBe(16);
  });
  it('ringing twice does not lose what the villagers were doing', () => {
    const g = testGame(); const tc = townCenter(g);
    const u = villagers(g)[0];
    orderMove(g, [u.id], u.x + 3, u.y);
    const before = JSON.stringify(u.order);
    ringBell(g, tc); run(g, 0.5); ringBell(g, tc);
    expect(JSON.stringify(u.bell!.order)).toBe(before);
    allClear(g, tc);
    expect(JSON.stringify(u.order)).toBe(before);
  });
  it('a villager the player then orders elsewhere, or lets out by hand, is no longer held by the bell', () => {
    const g = testGame(); const tc = townCenter(g);
    const [a, b] = villagers(g);
    ringBell(g, tc);
    orderMove(g, [a.id], a.x - 6, a.y);
    expect(a.bell).toBeUndefined();
    run(g, 25);
    expect(a.inside).toBe(0);
    expect(b.inside).toBe(tc.id);
    releaseUnit(g, tc, b);
    expect(b.bell).toBeUndefined();
    orderMove(g, [b.id], b.x + 4, b.y + 4);
    const order = JSON.stringify(b.order);
    allClear(g, tc);
    expect(JSON.stringify(b.order)).toBe(order); // the all clear leaves both alone
    expect(a.inside).toBe(0);
  });
  it('only a finished Town Center has a bell', () => {
    const g = testGame(); const tc = townCenter(g);
    tc.progress = 0.5;
    expect(ringBell(g, tc)).toBe(0);
    expect(tc.bell).toBeUndefined();
  });
  it('saving keeps the bell and what each villager goes back to', () => {
    const g = testGame(); const tc = townCenter(g);
    setSystem(g, 'eco', true); run(g, 30);
    ringBell(g, tc); run(g, 30);
    const g2 = deserialize(serialize(g));
    const tc2 = townCenter(g2);
    expect(tc2.bell).toBe(true);
    expect(buildingArrows(g2, tc2)).toBe(buildingArrows(g, tc));
    const n = villagers(g2).filter((u) => u.bell).length;
    expect(n).toBe(villagers(g).filter((u) => u.bell).length);
    expect(n).toBeGreaterThanOrEqual(5);
    const called = villagers(g2).filter((u) => u.bell);
    expect(allClear(g2, tc2)).toBe(n);
    run(g2, 20);
    expect(called.filter((u) => !u.order || u.inside)).toHaveLength(0); // (a villager trained this very second may still be waiting for work)
  });
  it('a save from before the bell gets the villager rule', () => {
    const g = testGame(); const tc = townCenter(g);
    fill(g, tc, 'villager', 10);
    const raw = JSON.parse(serialize(g));
    delete raw.settings.garrison.volley.villagersPerArrow;
    delete raw.settings.garrison.bellRadius;
    raw.settings.garrison.volley.maxArrows.townCenter = 1;
    const g2 = deserialize(JSON.stringify(raw));
    expect(g2.s.settings.garrison.volley).toEqual(V);
    expect(g2.s.settings.garrison.bellRadius).toBe(GARRISON_DEFAULTS.bellRadius);
    expect(buildingArrows(g2, townCenter(g2))).toBe(3);
  });
});

describe('the bell action', () => {
  function fakeApp(g: Game) {
    const notes: string[] = [];
    return { game: g, sel: [] as number[], notes, selBuildings(): Building[] { return this.sel.map((id) => g.buildings.get(id)).filter((b): b is Building => !!b && b.owner === 0); }, note(m: string) { notes.push(m); } };
  }
  it('is in the registry with B at the Town Center, and toggles between ringing and the all clear', () => {
    const a = ACTION_MAP.get('tc.bell')!;
    expect(a.ctx).toEqual(['townCenter', 'global']);
    expect(builtinProfiles()['Classic RTS'].townCenter.B).toBe('tc.bell');
    const g = testGame(); const tc = townCenter(g);
    const app = fakeApp(g); app.sel = [tc.id];
    expect(a.check(app as unknown as App)).toBe('');
    a.run(app as unknown as App, 1);
    expect(tc.bell).toBe(true);
    expect(app.notes[0]).toMatch(/bell rings: \d+ villagers run for shelter/);
    run(g, 25);
    a.run(app as unknown as App, 1);
    expect(tc.bell).toBeUndefined();
    expect(app.notes[1]).toMatch(/All clear: \d+ villagers return to work/);
    expect(villagers(g).every((u) => !u.inside)).toBe(true);
  });
  it('works with nothing selected, and explains itself when there is no Town Center', () => {
    const g = testGame(); const tc = townCenter(g);
    const app = fakeApp(g);
    const a = ACTION_MAP.get('tc.bell')!;
    a.run(app as unknown as App, 1);
    expect(tc.bell).toBe(true);
    tc.progress = 0.5;
    expect(a.check(app as unknown as App)).toMatch(/finished Town Center/);
  });
});

describe('bell edge cases', () => {
  function secondTC(g: Game): Building {
    const p = g.human;
    for (let r = 30; r < 90; r++) for (const [dx, dy] of [[r, 0], [0, r], [-r, 0], [0, -r]]) if (canPlace(g, 'townCenter', p.startX + dx, p.startY + dy, 0)) return fort(g, 'townCenter', 0, p.startX + dx, p.startY + dy);
    throw new Error('no site');
  }
  function fakeApp(g: Game) {
    const notes: string[] = [];
    return { game: g, sel: [] as number[], notes, selBuildings(): Building[] { return this.sel.map((id) => g.buildings.get(id)).filter((b): b is Building => !!b && b.owner === 0); }, note(m: string) { notes.push(m); } };
  }
  it('a villager on its way into a Town Center that falls goes back to work, and a later bell elsewhere can clear it', async () => {
    const { destroyBuilding } = await import('../src/combat/combat');
    const g = testGame(); const tc = townCenter(g); const tc2 = secondTC(g);
    const vs = villagers(g).filter((u) => distRect(u.x, u.y, tc) <= 20);
    for (const u of vs) orderMove(g, [u.id], u.x + 1, u.y);
    const orders = new Map(vs.map((u) => [u.id, JSON.stringify(u.order)]));
    ringBell(g, tc); g.tick();
    destroyBuilding(g, tc);
    g.tick();
    for (const u of vs) { expect(u.bell).toBeUndefined(); expect(JSON.stringify(u.order)).toBe(orders.get(u.id)); }
    // the second Town Center calls them over a long way, and its all clear lets them all out
    g.s.settings.garrison.bellRadius = 200;
    const n = ringBell(g, tc2);
    expect(n).toBeGreaterThan(0);
    run(g, 30);
    expect(allClear(g, tc2)).toBe(n);
    expect(villagers(g).filter((u) => u.inside)).toHaveLength(0);
  });
  it('villagers inside a Town Center that is destroyed return to their work', async () => {
    const { destroyBuilding } = await import('../src/combat/combat');
    const g = testGame(); const tc = townCenter(g);
    setSystem(g, 'eco', true); run(g, 40);
    const vs = villagers(g);
    const jobs = new Map(vs.map((u) => [u.id, u.order?.t]));
    ringBell(g, tc); run(g, 30);
    expect(vs.every((u) => u.inside === tc.id)).toBe(true);
    destroyBuilding(g, tc);
    for (const u of vs) { expect(u.inside).toBe(0); expect(u.bell).toBeUndefined(); expect(u.order?.t).toBe(jobs.get(u.id)); }
    expect(vs.filter((u) => u.order).length).toBeGreaterThanOrEqual(4);
  });
  it('a Town Center with no room is not marked rung, and says so', () => {
    const g = testGame(); const tc = townCenter(g);
    fill(g, tc, 'swordsman', garrisonCapacity(g, tc));
    const r = ringBellInfo(g, tc);
    expect(r.called).toBe(0); expect(r.near).toBeGreaterThan(0); expect(r.noRoom).toBe(r.near);
    expect(tc.bell).toBeUndefined();
    const app = fakeApp(g); app.sel = [tc.id];
    ACTION_MAP.get('tc.bell')!.run(app as unknown as App, 1);
    expect(tc.bell).toBeUndefined();
    expect(app.notes[0]).toMatch(/No room/);
  });
  it('says how many could not fit', () => {
    const g = testGame(); const tc = townCenter(g);
    fill(g, tc, 'swordsman', garrisonCapacity(g, tc) - 2);
    const near = villagers(g).length;
    const app = fakeApp(g); app.sel = [tc.id];
    ACTION_MAP.get('tc.bell')!.run(app as unknown as App, 1);
    expect(tc.bell).toBe(true);
    expect(app.notes[0]).toContain(`No room for ${near - 2} more`);
  });
  it('with nothing selected, the bell action sounds the all clear at every rung Town Center', () => {
    const g = testGame(); const tc = townCenter(g); const tc2 = secondTC(g);
    crowd(g, tc2, 6, 5);
    expect(ringBell(g, tc)).toBeGreaterThan(0);
    expect(ringBell(g, tc2)).toBeGreaterThan(0);
    g.alarm = { x: tc.x, y: tc.y, t: g.s.time, by: 1 };
    run(g, 25);
    const app = fakeApp(g);
    ACTION_MAP.get('tc.bell')!.run(app as unknown as App, 1);
    expect(tc.bell).toBeUndefined(); expect(tc2.bell).toBeUndefined();
    expect(villagers(g).filter((u) => u.inside)).toHaveLength(0);
  });
});
