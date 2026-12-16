// Control groups are saved: they must not keep the ids of units that have died.
import { describe, it, expect } from 'vitest';
import { testGame, run, fortNear } from './helpers';
import { train } from '../src/core/commands';
import { killUnit } from '../src/combat/combat';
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
