// Control groups are saved: they must not keep the ids of units that have died.
import { describe, it, expect } from 'vitest';
import { testGame, run, fortNear } from './helpers';
import { train } from '../src/core/commands';
import { killUnit, destroyBuilding } from '../src/combat/combat';
import { ACTION_MAP, groupMembers } from '../src/ui/actions';
import type { App } from '../src/ui/app';
import type { Unit, Building } from '../src/core/types';
import { serialize, deserialize } from '../src/save/serialize';

describe('control groups', () => {
  it('a group fed by production drops its dead', () => {
    const g = testGame();
    g.human.res = { food: 1e5, wood: 1e5, gold: 1e5, stone: 1e5 };
    const rax = fortNear(g, 'barracks', 0);
    rax.rallyMode = 'group'; rax.rallyGroup = 4;
    for (let wave = 0; wave < 5; wave++) {
      for (let i = 0; i < 4; i++) expect(train(g, rax, 'militia')).toBe('');
      run(g, 4 * 30);
      // everyone in the group so far falls in battle
      for (const id of g.s.groups[4] ?? []) { const u = g.units.get(id); if (u) killUnit(g, u, null); }
      run(g, 1);
    }
    expect(g.human.stats.trained).toBeGreaterThanOrEqual(16);
    expect(g.s.groups[4].every((id) => g.units.has(id))).toBe(true);
    expect(g.s.groups[4].length).toBeLessThanOrEqual(4);
    expect(JSON.parse(serialize(g)).groups[4]).toEqual(g.s.groups[4]);
  });
  it('a hand-made group loses the fallen too, and an old save is cleaned at the next death', () => {
    const g = testGame();
    const vs = g.s.units.filter((u) => u.owner === 0 && u.type === 'villager');
    g.s.groups[2] = vs.map((u) => u.id).concat([987654]); // an id from a unit long gone (old save)
    const g2 = deserialize(serialize(g));
    killUnit(g2, g2.units.get(vs[0].id)!, null);
    run(g2, 0.2);
    expect(g2.s.groups[2]).toEqual(vs.slice(1).map((u) => u.id));
  });
});

describe('control groups with buildings', () => {
  function app(g: ReturnType<typeof testGame>) {
    const notes: string[] = [];
    const a = {
      game: g, sel: [] as number[], notes, lastTrain: '', ui: { batchLarge: 20 }, hud: { dirty() {}, setTab() {} }, sound: { ui() {} },
      select(ids: number[]) { this.sel = ids; },
      selUnits(): Unit[] { return this.sel.map((id) => g.units.get(id)).filter((u): u is Unit => !!u && !u.dead && !u.inside); },
      myUnits(): Unit[] { return this.selUnits().filter((u) => u.owner === 0); },
      selBuildings(): Building[] { return this.sel.map((id) => g.buildings.get(id)).filter((b): b is Building => !!b && b.owner === 0); },
      note(m: string) { notes.push(m); },
      // what App.recallGroup selects
      recallGroup(n: number) { this.select(groupMembers(g, n)); },
      act(id: string, n = 1): string { const x = ACTION_MAP.get(id)!; const why = x.check(this as unknown as App); if (why) return why; x.run(this as unknown as App, n); return ''; },
    };
    return a;
  }
  it('a barracks in a group is recalled with its number and trains from the hotkey', () => {
    const g = testGame();
    g.human.res = { food: 1e4, wood: 1e4, gold: 1e4, stone: 1e4 };
    const rax = fortNear(g, 'barracks', 0);
    const vil = g.s.units.find((u) => u.owner === 0 && u.type === 'villager')!;
    const a = app(g);
    a.select([rax.id, vil.id]);
    expect(a.act('group.assign.3')).toBe('');
    expect(g.s.groups[3]).toEqual([vil.id, rax.id]);
    a.select([rax.id]);
    expect(a.act('group.assign.4')).toBe('');
    expect(a.notes.at(-1)).toBe('Group 4 assigned (1 building).');
    a.select([]);
    expect(a.act('group.select.4')).toBe('');
    expect(a.sel).toEqual([rax.id]);
    expect(a.act('train.militia')).toBe('');
    expect(rax.queue.length).toBe(1);
    // saved and loaded with the group, kept when units die, dropped when the barracks falls
    const g2 = deserialize(serialize(g));
    expect(g2.s.groups[4]).toEqual([rax.id]);
    killUnit(g2, g2.units.get(vil.id)!, null);
    run(g2, 0.2);
    expect(g2.s.groups[3]).toEqual([rax.id]);
    expect(g2.s.groups[4]).toEqual([rax.id]);
    destroyBuilding(g2, g2.buildings.get(rax.id)!);
    expect(g2.s.groups[4]).toEqual([]);
  });
  it('units trained into a group that holds their barracks keep the barracks in it', () => {
    const g = testGame();
    g.human.res = { food: 1e4, wood: 1e4, gold: 1e4, stone: 1e4 };
    const rax = fortNear(g, 'barracks', 0);
    g.s.groups[5] = [rax.id];
    rax.rallyMode = 'group'; rax.rallyGroup = 5;
    expect(train(g, rax, 'militia')).toBe('');
    run(g, 40);
    expect(g.s.groups[5][0]).toBe(rax.id);
    expect(g.s.groups[5].length).toBe(2);
  });
});
