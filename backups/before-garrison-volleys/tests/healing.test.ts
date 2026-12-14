import { describe, it, expect } from 'vitest';
import { testGame, run, field, soldier, fortNear } from './helpers';
import { unitStats, garrisonCapacity, healRate } from '../src/entities/stats';
import { enterGarrison, garrisonProblem, releaseAll, healEta } from '../src/healing/garrison';
import { destroyBuilding, damageBuilding } from '../src/combat/combat';
import { orderGarrison } from '../src/core/commands';
import { setDiplo, breakAlliance } from '../src/diplomacy/diplomacy';

const RATES: [string, number, number][] = [['castle', 0.02, 30], ['fortress', 0.015, 20], ['townCenter', 0.01, 15], ['watchtower', 0.005, 5]];

describe('stronghold healing', () => {
  it.each(RATES)('%s heals %f of max health per second', (type, rate) => {
    const g = testGame(); const f = field(g);
    const b = fortNear(g, type, 0);
    expect(healRate(g, b)).toBeCloseTo(rate, 9);
    const std = soldier(g, 'swordsman', 0, f.x, f.y), gold = soldier(g, 'swordsman', 0, f.x, f.y, 100);
    const ms = unitStats(g, std).maxHp, mg = unitStats(g, gold).maxHp;
    expect(mg).toBeCloseTo(ms * 4, 6);
    std.hp = ms * 0.1; gold.hp = mg * 0.1;
    enterGarrison(g, std, b); enterGarrison(g, gold, b);
    expect(healEta(g, b, std)).toBeCloseTo(0.9 / rate, 3);
    run(g, 10);
    expect(std.hp).toBeCloseTo(ms * (0.1 + rate * 10), 3);
    expect(gold.hp).toBeCloseTo(mg * (0.1 + rate * 10), 3);
    // same percentage, four times the absolute health
    expect(gold.hp / std.hp).toBeCloseTo(4, 4);
    run(g, 0.9 / rate);
    expect(std.hp).toBeCloseTo(ms, 6);
    expect(gold.hp).toBeCloseTo(mg, 6);
  });
  it('units outside a stronghold do not heal by default', () => {
    const g = testGame(); const f = field(g);
    const u = soldier(g, 'swordsman', 0, f.x, f.y); u.hp = 10;
    run(g, 20);
    expect(u.hp).toBe(10);
  });
  it('auto-release sends healed soldiers back out', () => {
    const g = testGame(); const f = field(g);
    const b = fortNear(g, 'castle', 0); b.autoRelease = true;
    const u = soldier(g, 'swordsman', 0, f.x, f.y); u.hp = unitStats(g, u).maxHp * 0.9;
    enterGarrison(g, u, b);
    run(g, 8);
    expect(u.inside).toBe(0);
    expect(b.garrison).toHaveLength(0);
    expect(u.hp).toBeCloseTo(unitStats(g, u).maxHp, 6);
  });
});

describe('garrison capacity', () => {
  it.each(RATES)('%s holds its configured number', (type, _r, cap) => {
    const g = testGame(); const f = field(g);
    const b = fortNear(g, type, 0);
    expect(garrisonCapacity(g, b)).toBe(cap);
    for (let i = 0; i < cap; i++) { const u = soldier(g, 'militia', 0, f.x, f.y); expect(garrisonProblem(g, u, b)).toBe(''); enterGarrison(g, u, b); }
    const extra = soldier(g, 'militia', 0, f.x, f.y);
    expect(garrisonProblem(g, extra, b)).toMatch(/full/);
    orderGarrison(g, [extra.id], b);
    run(g, 30);
    expect(extra.inside).toBe(0);
    expect(b.garrison).toHaveLength(cap);
  });
  it('capacity multiplier setting scales it', () => {
    const g = testGame((s) => { s.garrison.capacityMult = 2; });
    expect(garrisonCapacity(g, fortNear(g, 'castle', 0))).toBe(60);
  });
  it('soldiers walk in when ordered and the building takes them', () => {
    const g = testGame(); const f = field(g);
    const b = fortNear(g, 'castle', 0);
    const us = [0, 1, 2, 3].map((i) => soldier(g, 'archer', 0, f.x + i, f.y));
    orderGarrison(g, us.map((u) => u.id), b);
    run(g, 40);
    expect(us.every((u) => u.inside === b.id)).toBe(true);
    expect(b.garrison).toHaveLength(4);
  });
  it('enemies, siege and unfinished buildings are refused', () => {
    const g = testGame(); const f = field(g);
    const b = fortNear(g, 'castle', 0);
    expect(garrisonProblem(g, soldier(g, 'militia', 1, f.x, f.y), b)).not.toBe('');
    expect(garrisonProblem(g, soldier(g, 'ram', 0, f.x, f.y), b)).not.toBe('');
    b.progress = 0.5;
    expect(garrisonProblem(g, soldier(g, 'militia', 0, f.x, f.y), b)).not.toBe('');
    expect(garrisonProblem(g, soldier(g, 'militia', 0, f.x, f.y), fortNear(g, 'house', 0, 8, 12))).not.toBe('');
  });
  it('release healed only keeps the wounded inside', () => {
    const g = testGame(); const f = field(g);
    const b = fortNear(g, 'castle', 0);
    const ok = soldier(g, 'militia', 0, f.x, f.y), hurt = soldier(g, 'militia', 0, f.x, f.y); hurt.hp = 5;
    enterGarrison(g, ok, b); enterGarrison(g, hurt, b);
    releaseAll(g, b, true);
    expect(ok.inside).toBe(0); expect(hurt.inside).toBe(b.id);
    releaseAll(g, b);
    expect(b.garrison).toHaveLength(0);
  });
});

describe('building destruction', () => {
  it('ejects the garrison alive and frees the ground', () => {
    const g = testGame(); const f = field(g);
    const b = fortNear(g, 'castle', 0);
    const us = Array.from({ length: 12 }, () => soldier(g, 'swordsman', 0, f.x, f.y, 50));
    for (const u of us) { u.hp = 77; enterGarrison(g, u, b); }
    const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    expect(g.canStand(cx, cy, 0)).toBe(false);
    destroyBuilding(g, b);
    run(g, 0.2);
    expect(g.s.buildings.includes(b)).toBe(false);
    expect(g.buildings.get(b.id)).toBeUndefined();
    expect(us.every((u) => !u.dead && u.inside === 0 && u.hp === 77)).toBe(true);
    expect(us.every((u) => g.s.units.includes(u))).toBe(true);
    expect(g.canStand(cx, cy, 0)).toBe(true);
  });
  it('optional destruction damage hurts but never kills the garrison', () => {
    const g = testGame((s) => { s.healing.destructionDamage = 0.5; }); const f = field(g);
    const b = fortNear(g, 'watchtower', 0);
    const u = soldier(g, 'swordsman', 0, f.x, f.y); const max = unitStats(g, u).maxHp;
    const weak = soldier(g, 'swordsman', 0, f.x, f.y); weak.hp = 3;
    enterGarrison(g, u, b); enterGarrison(g, weak, b);
    destroyBuilding(g, b);
    expect(u.hp).toBeCloseTo(max * 0.5, 6);
    expect(weak.dead).toBeFalsy(); expect(weak.hp).toBeGreaterThan(0);
  });
  it('falls to damage, and counts in the statistics', () => {
    const g = testGame(); const f = field(g);
    const b = fortNear(g, 'house', 1);
    const ram = soldier(g, 'ram', 0, f.x, f.y);
    for (let i = 0; i < 500 && !b.dead; i++) damageBuilding(g, b, { atk: 200, type: 'ram', pierce: false, unit: ram, owner: 0, fromBuilding: false });
    expect(b.dead).toBe(true);
    run(g, 0.2);
    expect(g.s.buildings.includes(b)).toBe(false);
    expect(g.s.players[0].stats.razed).toBe(1);
    expect(ram.kills).toBe(0); // buildings do not count as kills by default
  });
});

describe('allied strongholds', () => {
  it('allies may shelter only when the setting allows, and are ejected when the alliance breaks', () => {
    const g = testGame((s) => { s.healing.alliedStrongholds = true; }); const f = field(g);
    const b = fortNear(g, 'castle', 0);
    const guest = soldier(g, 'knight', 1, f.x, f.y);
    expect(garrisonProblem(g, guest, b)).not.toBe('');
    setDiplo(g, 0, 1, 'ally');
    expect(garrisonProblem(g, guest, b)).toBe('');
    enterGarrison(g, guest, b);
    breakAlliance(g, 0, 1);
    expect(guest.inside).toBe(0);
    expect(b.garrison).toHaveLength(0);
    expect(guest.dead).toBeFalsy();
  });
});
