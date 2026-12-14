import { describe, it, expect } from 'vitest';
import { testGame, run, field, soldier, src } from './helpers';
import { UNITS } from '../src/config/units';
import { unitStats, rankFor } from '../src/entities/stats';
import { setKills, addKill, killsToNext } from '../src/combat/veterans';
import { damageUnit, killUnit } from '../src/combat/combat';
import { applyTech } from '../src/systems/buildings';
import { TECHS } from '../src/config/technologies';
import { orderAttack } from '../src/core/commands';

const MIL = Object.keys(UNITS).filter((t) => UNITS[t].military);

describe('promotion thresholds', () => {
  const cases: [number, number][] = [[0, 0], [24, 0], [25, 1], [49, 1], [50, 2], [99, 2], [100, 3], [1000, 3]];
  it.each(cases)('%i kills -> rank %i', (kills, rank) => {
    const g = testGame();
    expect(rankFor(kills, g.s.settings)).toBe(rank);
    const f = field(g);
    expect(soldier(g, 'swordsman', 0, f.x, f.y, kills).rank).toBe(rank);
    const u = soldier(g, 'archer', 0, f.x, f.y);
    setKills(g, u, kills);
    expect(u.rank).toBe(rank);
  });
  it('reports kills needed for the next rank', () => {
    const g = testGame(); const f = field(g);
    const u = soldier(g, 'knight', 0, f.x, f.y, 24);
    expect(killsToNext(g, u)).toBe(1);
    setKills(g, u, 60); expect(killsToNext(g, u)).toBe(40);
    setKills(g, u, 100); expect(killsToNext(g, u)).toBe(0);
  });
  it('honours custom thresholds', () => {
    const g = testGame((s) => { s.veteran.thresholds = [5, 10, 20]; });
    expect(rankFor(4, g.s.settings)).toBe(0);
    expect(rankFor(5, g.s.settings)).toBe(1);
    expect(rankFor(20, g.s.settings)).toBe(3);
  });
});

describe('rank multipliers are exactly 1x/2x/3x/4x of base', () => {
  it.each(MIL)('%s', (type) => {
    const g = testGame();
    const base = unitStats(g, { type, owner: 0, rank: 0 });
    for (let r = 0; r <= 3; r++) {
      const st = unitStats(g, { type, owner: 0, rank: r });
      expect(st.maxHp).toBeCloseTo(base.maxHp * (r + 1), 6);
      expect(st.attack).toBeCloseTo(base.attack * (r + 1), 6);
      expect(st.speed).toBeCloseTo(base.speed, 6);
      expect(st.armor).toBe(base.armor);
    }
  });
  it('never compounds when promoted step by step', () => {
    const g = testGame(); const f = field(g);
    const u = soldier(g, 'swordsman', 0, f.x, f.y);
    const base = unitStats(g, u);
    for (const k of [25, 50, 100]) setKills(g, u, k);
    const st = unitStats(g, u);
    expect(st.maxHp).toBeCloseTo(base.maxHp * 4, 6);
    expect(st.attack).toBeCloseTo(base.attack * 4, 6);
    expect(u.hp).toBeCloseTo(base.maxHp * 4, 6);
  });
  it('promotion keeps the current health percentage', () => {
    const g = testGame(); const f = field(g);
    const u = soldier(g, 'knight', 0, f.x, f.y, 24);
    const max0 = unitStats(g, u).maxHp;
    u.hp = max0 * 0.4;
    const foe = soldier(g, 'militia', 1, f.x + 1, f.y);
    damageUnit(g, foe, src(u));
    expect(foe.dead).toBe(true);
    expect(u.kills).toBe(25);
    expect(u.rank).toBe(1);
    expect(unitStats(g, u).maxHp).toBeCloseTo(max0 * 2, 6);
    expect(u.hp / unitStats(g, u).maxHp).toBeCloseTo(0.4, 6);
  });
});

describe('kill attribution', () => {
  it('credits only the soldier that lands the final blow', () => {
    const g = testGame(); const f = field(g);
    const a = soldier(g, 'swordsman', 0, f.x, f.y);
    const b = soldier(g, 'archer', 0, f.x + 1, f.y);
    const foe = soldier(g, 'knight', 1, f.x, f.y + 1);
    damageUnit(g, foe, src(b, 20));
    expect(foe.dead).toBeFalsy();
    damageUnit(g, foe, src(a));
    expect(foe.dead).toBe(true);
    expect(a.kills).toBe(1);
    expect(b.kills).toBe(0);
    expect(a.killsByType.knight).toBe(1);
    expect(b.dmgDealt).toBeGreaterThan(0);
    expect(g.s.players[0].stats.kills).toBe(1);
  });
  it('buildings, villager victims and allies do not grant kills', () => {
    const g = testGame(); const f = field(g);
    const a = soldier(g, 'swordsman', 0, f.x, f.y);
    damageUnit(g, soldier(g, 'villager', 1, f.x + 1, f.y), src(a));
    expect(a.kills).toBe(0);
    killUnit(g, soldier(g, 'militia', 1, f.x + 1, f.y), { ...src(a), fromBuilding: true });
    expect(a.kills).toBe(0);
    killUnit(g, soldier(g, 'militia', 0, f.x + 1, f.y), src(a));
    expect(a.kills).toBe(0);
  });
  it('villager kills count when the setting is on', () => {
    const g = testGame((s) => { s.veteran.villagersCount = true; }); const f = field(g);
    const a = soldier(g, 'swordsman', 0, f.x, f.y);
    damageUnit(g, soldier(g, 'villager', 1, f.x + 1, f.y), src(a));
    expect(a.kills).toBe(1);
  });
  it('a real fight gives exactly one kill per victim', () => {
    const g = testGame(); const f = field(g);
    const mine = [0, 1, 2].map((i) => soldier(g, 'knight', 0, f.x + i, f.y));
    const foes = [0, 1].map((i) => soldier(g, 'militia', 1, f.x + i, f.y + 3));
    for (const f2 of foes) f2.stance = 'passive';
    orderAttack(g, mine.map((u) => u.id), foes[0].id);
    run(g, 40);
    expect(foes.every((u) => u.dead)).toBe(true);
    expect(mine.reduce((n, u) => n + u.kills, 0)).toBe(2);
  });
  it('fallen veterans are remembered', () => {
    const g = testGame(); const f = field(g);
    const hero = soldier(g, 'knight', 0, f.x, f.y, 60);
    const foe = soldier(g, 'knight', 1, f.x + 1, f.y);
    damageUnit(g, hero, src(foe, 99999));
    expect(g.s.fallen).toHaveLength(1);
    expect(g.s.fallen[0]).toMatchObject({ name: hero.name, rank: 2, kills: 60, type: 'knight' });
  });
  it('addKill promotes at each threshold exactly once', () => {
    const g = testGame(); const f = field(g);
    const u = soldier(g, 'spearman', 0, f.x, f.y);
    const seen: number[] = [];
    for (let i = 1; i <= 120; i++) { const r = u.rank; addKill(g, u, 'militia'); if (u.rank !== r) seen.push(i); }
    expect(seen).toEqual([25, 50, 100]);
  });
});

describe('unit upgrades preserve the soldier', () => {
  const ups = Object.keys(TECHS).filter((t) => TECHS[t].fx.upgrade);
  it.each(ups)('%s', (id) => {
    const g = testGame(); const f = field(g);
    const { from, to } = TECHS[id].fx.upgrade!;
    const u = soldier(g, from, 0, f.x, f.y, 57);
    u.name = 'Test of Kent';
    u.hp = unitStats(g, u).maxHp * 0.5;
    const idBefore = u.id, born = u.born;
    const other = soldier(g, from, 1, f.x + 2, f.y);
    applyTech(g, 0, id);
    expect(u.type).toBe(to);
    expect(u.id).toBe(idBefore);
    expect(u.name).toBe('Test of Kent');
    expect(u.kills).toBe(57);
    expect(u.rank).toBe(2);
    expect(u.born).toBe(born);
    const st = unitStats(g, u);
    expect(st.maxHp).toBeCloseTo(unitStats(g, { type: to, owner: 0, rank: 0 }).maxHp * 3, 6);
    expect(u.hp / st.maxHp).toBeCloseTo(0.5, 6);
    expect(other.type).toBe(from);
  });
});
