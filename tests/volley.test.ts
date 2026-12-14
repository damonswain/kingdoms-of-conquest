// Garrisoned archers add arrows to fortresses and castles (src/combat/volley.ts).
import { describe, it, expect } from 'vitest';
import { testGame, run, field, soldier, fort } from './helpers';
import type { Game } from '../src/core/game';
import type { Building, Projectile, Unit } from '../src/core/types';
import { createGame } from '../src/core/setup';
import { defaultSettings, validateSettings } from '../src/config/gameDefaults';
import { GARRISON_DEFAULTS } from '../src/config/garrison';
import { GARRISON_ARCHERS, UNITS } from '../src/config/units';
import { canPlace } from '../src/entities/factory';
import { buildingAttack, garrisonCapacity, unitStats } from '../src/entities/stats';
import { arrowCount, archerSteps, buildingArrows, garrisonArchers, volleyInfo, volleyCapable } from '../src/combat/volley';
import { enterGarrison, releaseUnit, releaseAll, STAFF_HOLD } from '../src/healing/garrison';
import { killUnit } from '../src/combat/combat';
import { convertUnitType } from '../src/combat/veterans';
import { applyTech } from '../src/systems/buildings';
import { setDiplo } from '../src/diplomacy/diplomacy';
import { serialize, deserialize } from '../src/save/serialize';
import { staffStrongholds } from '../src/ai/ai';
import { setSystem, assignUnits } from '../src/automation/index';
import { defaultAuto, normalizeAuto } from '../src/automation/state';
import { orderMove } from '../src/core/commands';

const V = GARRISON_DEFAULTS.volley;

/** A finished building for `owner`, well away from the Town Centers so only it shoots. */
function stronghold(g: Game, type: string, owner = 0, dy = 30): Building {
  const p = g.s.players[owner];
  const sign = p.startY > 128 ? -1 : 1;
  for (let r = 0; r < 40; r++) for (let oy = -r; oy <= r; oy++) for (let ox = -r; ox <= r; ox++) {
    if (Math.max(Math.abs(ox), Math.abs(oy)) !== r) continue;
    const x = Math.round(p.startX + ox), y = Math.round(p.startY + sign * dy + oy);
    if (x > 12 && y > 12 && x < 240 && y < 240 && canPlace(g, type, x, y, owner)) return fort(g, type, owner, x, y);
  }
  throw new Error('no site for ' + type);
}
/** Put `n` units of a type straight into the garrison. */
function fill(g: Game, b: Building, type: string, n: number, kills = 0): Unit[] {
  const out: Unit[] = [];
  for (let i = 0; i < n; i++) { const u = soldier(g, type, b.owner, b.x - 1, b.y - 1, kills); enterGarrison(g, u, b); out.push(u); }
  return out;
}
/** A hostile unit that stands still beside the building (slot 0 is nearest). */
function dummy(g: Game, b: Building, slot = 0, type = 'knight', owner = 1, hp = 1e6): Unit {
  const f = g.nearestFree(b.x + b.w + 2.5 + slot * 1.1, b.y + b.h / 2 + (slot % 2 ? 0.6 : -0.6), owner, 10)!;
  const u = soldier(g, type, owner, f.x, f.y);
  u.stance = 'passive'; u.hp = hp;
  return u;
}
/** Advance until the building looses its next volley; returns that volley's arrows. */
function nextVolley(g: Game, b: Building, ticks = 80): Projectile[] {
  for (let i = 0; i < ticks; i++) {
    const before = new Set(g.s.projectiles);
    g.tick();
    const fresh = g.s.projectiles.filter((p) => !before.has(p) && p.fromBuilding && p.srcId === b.id);
    if (fresh.length) return fresh;
  }
  return [];
}

describe('occupancy thresholds', () => {
  it.each([[0, 1], [4, 1], [5, 2], [9, 2], [10, 3], [14, 3], [15, 4], [19, 4], [20, 5]])('fortress of 20 with %i archers fires %i', (archers, arrows) => {
    expect(arrowCount(V, 'fortress', archers, 20)).toBe(arrows);
  });
  it.each([[0, 1], [7, 1], [8, 2], [14, 2], [15, 3], [22, 3], [23, 4], [29, 4], [30, 5]])('castle of 30 with %i archers fires %i', (archers, arrows) => {
    expect(arrowCount(V, 'castle', archers, 30)).toBe(arrows);
  });
  it('matches 1 + floor(4 x archers / capacity), clamped to 1..5, for every capacity', () => {
    for (let cap = 1; cap <= 90; cap++) for (let a = 0; a <= cap + 5; a++) {
      const want = Math.max(1, Math.min(5, 1 + Math.floor((4 * a) / cap)));
      expect(arrowCount(V, 'castle', a, cap), `${a}/${cap}`).toBe(want);
      expect(arrowCount(V, 'fortress', a, cap), `${a}/${cap}`).toBe(want);
      expect(arrowCount(V, 'watchtower', a, cap)).toBe(1);
    }
  });
  it('the archer counts come from the capacity, not from a table', () => {
    expect(archerSteps(V, 20)).toEqual([5, 10, 15, 20]);
    expect(archerSteps(V, 30)).toEqual([8, 15, 23, 30]);
    expect(archerSteps(V, 45)).toEqual([12, 23, 34, 45]);
  });
  it('thresholds, base and maximum arrows are settings', () => {
    const v = { ...V, thresholds: [0.5, 1], maxArrows: { ...V.maxArrows, fortress: 3 }, baseArrows: { ...V.baseArrows, castle: 2 } };
    expect([0, 9, 10, 19, 20].map((a) => arrowCount(v, 'fortress', a, 20))).toEqual([1, 1, 2, 2, 3]);
    expect([0, 15, 30].map((a) => arrowCount(v, 'castle', a, 30))).toEqual([2, 3, 4]);
    // a maximum below what the thresholds would give is a hard cap
    expect(arrowCount({ ...V, maxArrows: { ...V.maxArrows, castle: 2 } }, 'castle', 30, 30)).toBe(2);
  });
  it('ships with the specified defaults', () => {
    expect(V.thresholds).toEqual([0.25, 0.5, 0.75, 1]);
    expect(V.maxArrows).toMatchObject({ watchtower: 1, fortress: 5, castle: 5 });
    expect(V.baseArrows).toMatchObject({ watchtower: 1, fortress: 1, castle: 1 });
    expect(V.extraDamageMult).toBe(1);
    expect(V.multiTarget).toBe(true);
    expect(V.veteranDamage).toBe(false);
    expect(validateSettings(defaultSettings())).toEqual([]);
  });
});

describe('eligible units', () => {
  it('bow and crossbow infantry are marked in the unit config', () => {
    expect(GARRISON_ARCHERS.slice().sort()).toEqual(['archer', 'crossbowman', 'longbowman']);
    expect(V.eligible).toEqual(GARRISON_ARCHERS);
    for (const t of ['villager', 'swordsman', 'spearman', 'pikeman', 'knight', 'lightCavalry', 'scout', 'monk', 'ram', 'catapult', 'militia', 'royalKnight', 'berserker']) expect(UNITS[t].garrisonFire, t).toBeFalsy();
  });
  it.each(['archer', 'crossbowman', 'longbowman'])('%s counts', (type) => {
    const g = testGame(); const b = stronghold(g, 'fortress');
    fill(g, b, type, 10);
    expect(garrisonArchers(g, b)).toBe(10);
    expect(buildingArrows(g, b)).toBe(3);
  });
  it.each(['villager', 'swordsman', 'spearman', 'pikeman', 'knight', 'lightCavalry', 'monk'])('%s does not count', (type) => {
    const g = testGame(); const b = stronghold(g, 'fortress');
    fill(g, b, type, 20);
    expect(b.garrison).toHaveLength(20);
    expect(garrisonArchers(g, b)).toBe(0);
    expect(buildingArrows(g, b)).toBe(1);
  });
  it('a castle of 30 with 15 archers and 15 knights fires three arrows, not five', () => {
    const g = testGame(); const b = stronghold(g, 'castle');
    fill(g, b, 'archer', 15); fill(g, b, 'knight', 15);
    expect(b.garrison).toHaveLength(30);
    const v = volleyInfo(g, b);
    expect(v).toMatchObject({ garrison: 30, archers: 15, capacity: 30, arrows: 3, max: 5, nextAt: 23, need: 8 });
    expect(v.occupancy).toBeCloseTo(0.5, 9);
    dummy(g, b);
    expect(nextVolley(g, b)).toHaveLength(3);
  });
  it('a mixed garrison counts only its archers', () => {
    const g = testGame(); const b = stronghold(g, 'fortress');
    fill(g, b, 'archer', 3); fill(g, b, 'crossbowman', 2); fill(g, b, 'villager', 6); fill(g, b, 'swordsman', 5);
    expect(volleyInfo(g, b)).toMatchObject({ garrison: 16, archers: 5, arrows: 2, nextAt: 10, need: 5 });
  });
  it('a Gold archer counts as one archer, not four', () => {
    const g = testGame(); const b = stronghold(g, 'fortress');
    const gold = fill(g, b, 'archer', 4, 100);
    expect(gold.every((u) => u.rank === 3)).toBe(true);
    expect(buildingArrows(g, b)).toBe(1);
    fill(g, b, 'archer', 1);
    expect(buildingArrows(g, b)).toBe(2);
  });
  it('which unit types count is a game setting', () => {
    const g = testGame((s) => { s.garrison.volley.eligible = ['archer']; });
    const b = stronghold(g, 'fortress');
    fill(g, b, 'crossbowman', 10);
    expect(buildingArrows(g, b)).toBe(1);
    fill(g, b, 'archer', 5);
    expect(buildingArrows(g, b)).toBe(2);
  });
});

describe('arrows per attack', () => {
  it.each(['watchtower', 'fortress', 'castle'])('an empty %s fires one arrow', (type) => {
    const g = testGame(); const b = stronghold(g, type);
    dummy(g, b);
    const v = nextVolley(g, b);
    expect(v).toHaveLength(1);
    expect(v[0].atk).toBeCloseTo(buildingAttack(g, b), 9);
  });
  it('a watchtower never fires more than one arrow', () => {
    const g = testGame(); const b = stronghold(g, 'watchtower');
    fill(g, b, 'archer', garrisonCapacity(g, b));
    expect(volleyCapable(g, b)).toBe(false);
    expect(volleyInfo(g, b)).toMatchObject({ archers: 5, arrows: 1, max: 1, nextAt: 0, need: 0 });
    dummy(g, b);
    for (let i = 0; i < 4; i++) expect(nextVolley(g, b)).toHaveLength(1);
  });
  it.each([[0, 1], [4, 1], [5, 2], [10, 3], [15, 4], [20, 5]])('a fortress with %i archers looses %i real arrows', (archers, arrows) => {
    const g = testGame(); const b = stronghold(g, 'fortress');
    fill(g, b, 'archer', archers);
    dummy(g, b);
    const v = nextVolley(g, b);
    expect(v).toHaveLength(arrows);
    for (const p of v) expect(p).toMatchObject({ kind: 'arrow', fromBuilding: true, srcOwner: 0, srcType: '' });
  });
  it.each([[7, 1], [8, 2], [15, 3], [23, 4], [30, 5]])('a castle with %i archers looses %i real arrows', (archers, arrows) => {
    const g = testGame(); const b = stronghold(g, 'castle');
    fill(g, b, 'archer', archers);
    dummy(g, b);
    expect(nextVolley(g, b)).toHaveLength(arrows);
  });
  it('every arrow does the normal arrow damage when it lands', () => {
    const g = testGame(); const b = stronghold(g, 'castle');
    fill(g, b, 'archer', 30);
    const t = dummy(g, b);
    const v = nextVolley(g, b);
    expect(v).toHaveLength(5);
    b.cd = 1e9; // hold fire so only this volley is in the air
    const per = Math.max(1, buildingAttack(g, b) - unitStats(g, t).pierceArmor);
    expect(buildingAttack(g, b)).toBeCloseTo(14 * 1.1, 9); // base damage x the English bonus, unchanged
    run(g, 3);
    expect(g.s.projectiles.filter((p) => p.srcId === b.id)).toHaveLength(0);
    expect(t.dmgTaken).toBeCloseTo(5 * per, 6);
  });
  it('more archers mean more arrows, not faster attacks', () => {
    const volleys = (archers: number) => {
      const g = testGame(); const b = stronghold(g, 'castle');
      fill(g, b, 'archer', archers);
      dummy(g, b);
      let n = 0, arrows = 0;
      for (let i = 0; i < 300; i++) { const before = new Set(g.s.projectiles); g.tick(); const f = g.s.projectiles.filter((p) => !before.has(p) && p.srcId === b.id); if (f.length) { n++; arrows += f.length; } }
      return { n, arrows };
    };
    const empty = volleys(0), full = volleys(30);
    expect(full.n).toBe(empty.n);
    expect(empty.arrows).toBe(empty.n);
    expect(full.arrows).toBe(empty.n * 5);
  });
  it('arrows leave from different points and fly at slightly different speeds', () => {
    const g = testGame(); const b = stronghold(g, 'castle');
    fill(g, b, 'archer', 30);
    dummy(g, b);
    const v = nextVolley(g, b);
    expect(new Set(v.map((p) => `${p.px.toFixed(2)},${p.py.toFixed(2)}`)).size).toBe(5);
    expect(new Set(v.map((p) => p.speed)).size).toBe(5);
    for (const p of v) { expect(p.px).toBeGreaterThanOrEqual(b.x); expect(p.px).toBeLessThanOrEqual(b.x + b.w); expect(p.py).toBeGreaterThanOrEqual(b.y - 0.6); expect(p.py).toBeLessThanOrEqual(b.y + b.h); }
  });
  it('the damage of extra arrows is a setting; the base arrow is untouched', () => {
    const g = testGame((s) => { s.garrison.volley.extraDamageMult = 0.5; });
    const b = stronghold(g, 'fortress');
    fill(g, b, 'archer', 20);
    dummy(g, b);
    const base = buildingAttack(g, b);
    expect(nextVolley(g, b).map((p) => p.atk)).toEqual([base, base / 2, base / 2, base / 2, base / 2]);
    expect(volleyInfo(g, b).maxDamage).toBeCloseTo(base * 3, 9);
  });
  it('veteran archers do not strengthen the arrows unless the setting is switched on', () => {
    const off = testGame(); const b1 = stronghold(off, 'fortress');
    fill(off, b1, 'archer', 20, 100);
    dummy(off, b1);
    const base = buildingAttack(off, b1);
    expect(nextVolley(off, b1).map((p) => p.atk)).toEqual([base, base, base, base, base]);

    const on = testGame((s) => { s.garrison.volley.veteranDamage = true; }); const b2 = stronghold(on, 'fortress');
    fill(on, b2, 'archer', 18); fill(on, b2, 'archer', 2, 100); // two Gold archers
    dummy(on, b2);
    expect(nextVolley(on, b2).map((p) => p.atk)).toEqual([base, base * 4, base * 4, base, base]);
  });
});

describe('targets', () => {
  it('spreads a volley over the nearest enemies, one arrow each', () => {
    const g = testGame(); const b = stronghold(g, 'castle');
    fill(g, b, 'archer', 30);
    const foes = [0, 1, 2, 3, 4, 5, 6].map((i) => dummy(g, b, i, 'knight', 1, 100));
    const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    const nearest = foes.slice().sort((p, q) => Math.hypot(p.x - cx, p.y - cy) - Math.hypot(q.x - cx, q.y - cy)).slice(0, 5).map((u) => u.id).sort();
    const v = nextVolley(g, b);
    expect(v.map((p) => p.targetId).sort()).toEqual(nearest);
  });
  it('fires every arrow at a lone enemy', () => {
    const g = testGame(); const b = stronghold(g, 'castle');
    fill(g, b, 'archer', 30);
    const t = dummy(g, b);
    expect(nextVolley(g, b).map((p) => p.targetId)).toEqual([t.id, t.id, t.id, t.id, t.id]);
  });
  it('does not waste arrows on an enemy the first arrow will finish', () => {
    const g = testGame(); const b = stronghold(g, 'castle');
    fill(g, b, 'archer', 30);
    const weak = dummy(g, b, 0, 'knight', 1, 5), strong = dummy(g, b, 3, 'knight', 1, 1e6);
    const ids = nextVolley(g, b).map((p) => p.targetId);
    expect(ids.filter((id) => id === weak.id)).toHaveLength(1);
    expect(ids.filter((id) => id === strong.id)).toHaveLength(4);
  });
  it('shoots soldiers before villagers', () => {
    const g = testGame(); const b = stronghold(g, 'castle');
    fill(g, b, 'archer', 30);
    const vils = [0, 1, 2].map((i) => dummy(g, b, i, 'villager', 1, 40));
    const knight = dummy(g, b, 5);
    expect(nextVolley(g, b).map((p) => p.targetId)).toEqual([knight.id, knight.id, knight.id, knight.id, knight.id]);
    // once the soldier is as good as dead the rest go to the villagers
    knight.hp = 5; b.cd = 0;
    const ids = nextVolley(g, b).map((p) => p.targetId);
    expect(ids.filter((id) => id === knight.id)).toHaveLength(1);
    expect(ids.filter((id) => vils.some((u) => u.id === id))).toHaveLength(4);
  });
  it('fires everything at the main target when spreading is switched off', () => {
    const g = testGame((s) => { s.garrison.volley.multiTarget = false; }); const b = stronghold(g, 'castle');
    fill(g, b, 'archer', 30);
    for (let i = 0; i < 6; i++) dummy(g, b, i, 'knight', 1, 100);
    expect(new Set(nextVolley(g, b).map((p) => p.targetId)).size).toBe(1);
  });
  it.each(['neutral', 'ally'] as const)('never fires at a %s civilization', (rel) => {
    const g = testGame(); const b = stronghold(g, 'castle');
    fill(g, b, 'archer', 30);
    setDiplo(g, 0, 1, rel, false);
    const t = dummy(g, b);
    expect(nextVolley(g, b, 100)).toHaveLength(0);
    expect(t.dmgTaken).toBe(0);
    setDiplo(g, 0, 1, 'war', false);
    expect(nextVolley(g, b, 100)).toHaveLength(5);
  });
  it('kills go to the building, never to the archers inside', () => {
    const g = testGame(); const b = stronghold(g, 'castle');
    const inside = fill(g, b, 'archer', 30);
    const victims = [0, 1, 2, 3].map((i) => dummy(g, b, i, 'militia', 1, 10));
    const before = g.s.players[0].stats.kills;
    run(g, 6);
    expect(victims.every((u) => u.dead)).toBe(true);
    expect(g.s.players[0].stats.kills - before).toBe(4);
    for (const u of inside) { expect(u.kills).toBe(0); expect(u.rank).toBe(0); }
  });
});

describe('the count follows the garrison at once', () => {
  it('drops the moment an archer leaves and rises the moment one enters', () => {
    const g = testGame(); const b = stronghold(g, 'fortress');
    const us = fill(g, b, 'archer', 5);
    dummy(g, b);
    expect(nextVolley(g, b)).toHaveLength(2);
    releaseUnit(g, b, us[0]);
    expect(buildingArrows(g, b)).toBe(1);
    b.cd = 0;
    expect(nextVolley(g, b)).toHaveLength(1);
    enterGarrison(g, soldier(g, 'crossbowman', 0, b.x - 1, b.y - 1), b);
    expect(buildingArrows(g, b)).toBe(2);
  });
  it('drops when a garrisoned archer dies or is removed', () => {
    const g = testGame(); const b = stronghold(g, 'fortress');
    const us = fill(g, b, 'archer', 10);
    expect(buildingArrows(g, b)).toBe(3);
    killUnit(g, us[3], null);
    expect(buildingArrows(g, b)).toBe(2);
    run(g, 1);
    expect(b.garrison).toHaveLength(9);
    expect(buildingArrows(g, b)).toBe(2);
  });
  it('follows a unit-line upgrade', () => {
    const g = testGame(); const b = stronghold(g, 'fortress');
    const us = fill(g, b, 'archer', 5);
    applyTech(g, 0, 'upCrossbowman');
    expect(us.every((u) => u.type === 'crossbowman')).toBe(true);
    expect(buildingArrows(g, b)).toBe(2);
    convertUnitType(g, us[0], 'swordsman');
    expect(buildingArrows(g, b)).toBe(1);
  });
  it('a larger garrison capacity raises the archers needed', () => {
    const g = testGame(); const b = stronghold(g, 'castle');
    fill(g, b, 'archer', 15);
    expect(volleyInfo(g, b)).toMatchObject({ capacity: 30, arrows: 3, nextAt: 23 });
    applyTech(g, 0, 'quarters'); // Great Halls: +50% garrison capacity
    expect(garrisonCapacity(g, b)).toBe(45);
    expect(volleyInfo(g, b)).toMatchObject({ capacity: 45, arrows: 2, nextAt: 23, steps: [12, 23, 34, 45] });
    dummy(g, b);
    expect(nextVolley(g, b)).toHaveLength(2);
  });
  it('the capacity multiplier of a custom game is respected', () => {
    const g = testGame((s) => { s.garrison.capacityMult = 0.5; }); const b = stronghold(g, 'fortress');
    expect(garrisonCapacity(g, b)).toBe(10);
    fill(g, b, 'archer', 5);
    expect(buildingArrows(g, b)).toBe(3);
  });
  it('archers heal while they add arrows', () => {
    const g = testGame(); const b = stronghold(g, 'castle');
    const us = fill(g, b, 'archer', 30);
    const max = unitStats(g, us[0]).maxHp;
    for (const u of us) u.hp = max * 0.2;
    dummy(g, b);
    let arrows = 0;
    for (let i = 0; i < 100; i++) { const before = new Set(g.s.projectiles); g.tick(); arrows += g.s.projectiles.filter((p) => !before.has(p) && p.srcId === b.id).length; }
    expect(arrows).toBeGreaterThanOrEqual(5 * 10);
    for (const u of us) expect(u.hp).toBeCloseTo(max * (0.2 + 0.02 * 10), 3); // castle: 2% of max health per second
    expect(b.garrison).toHaveLength(30);
  });
});

describe('saving', () => {
  it('a loaded game fires the same volleys', () => {
    const g = testGame(); const b = stronghold(g, 'castle');
    fill(g, b, 'archer', 23); fill(g, b, 'knight', 5);
    dummy(g, b);
    run(g, 2);
    const g2 = deserialize(serialize(g));
    const b2 = g2.buildings.get(b.id)!;
    expect(volleyInfo(g2, b2)).toEqual(volleyInfo(g, b));
    expect(buildingArrows(g2, b2)).toBe(4);
    b.cd = 0; b2.cd = 0;
    const v1 = nextVolley(g, b), v2 = nextVolley(g2, b2);
    expect(v2).toHaveLength(4);
    expect(v2.map((p) => [p.targetId, p.atk, p.speed])).toEqual(v1.map((p) => [p.targetId, p.atk, p.speed]));
  });
  it('a save from before this feature gets the default rules and no staffing', () => {
    const g = testGame(); const b = stronghold(g, 'castle');
    fill(g, b, 'archer', 30);
    const raw = JSON.parse(serialize(g));
    delete raw.settings.garrison.volley;
    delete raw.auto.defense.staff;
    const g2 = deserialize(JSON.stringify(raw));
    expect(g2.s.settings.garrison.volley).toEqual(V);
    expect(g2.s.auto.defense.staff).toEqual(defaultAuto().defense.staff);
    expect(buildingArrows(g2, g2.buildings.get(b.id)!)).toBe(5);
  });
});

describe('computer opponents', () => {
  it('an AI castle follows the same rules', () => {
    const g = testGame(); const b = stronghold(g, 'castle', 1);
    fill(g, b, 'archer', 15); fill(g, b, 'knight', 15);
    const t = dummy(g, b, 0, 'knight', 0);
    const v = nextVolley(g, b);
    expect(v).toHaveLength(3);
    expect(v.every((p) => p.targetId === t.id && p.srcOwner === 1)).toBe(true);
  });
  it('stations archers in a threatened castle and lets them go when it is quiet', () => {
    const g = testGame(); const b = stronghold(g, 'castle', 1);
    const archers: Unit[] = [];
    for (let i = 0; i < 20; i++) { const f = g.nearestFree(b.x - 3 - (i % 5), b.y + (i / 5 | 0), 1, 6)!; archers.push(soldier(g, 'archer', 1, f.x, f.y)); }
    const knights = [0, 1].map(() => { const f = g.nearestFree(b.x - 4, b.y + 6, 1, 6)!; return soldier(g, 'knight', 1, f.x, f.y); });
    const plan = { target: 0.5, prefer: 'castle' as const, maxShare: 0.5, standing: false };
    // nobody near: nothing happens
    g.tick();
    expect(staffStrongholds(g, 1, [...archers, ...knights], plan).stationed).toBe(0);
    const foe = dummy(g, b, 4, 'knight', 0);
    g.tick(); // the planner looks units up in the per-tick spatial grid
    const r = staffStrongholds(g, 1, [...archers, ...knights], plan);
    expect(r).toMatchObject({ stationed: 10, wanted: 15, threatened: 1 }); // half of 20 archers, although 15 would be wanted
    expect(knights.every((u) => !u.station && !u.order)).toBe(true);
    b.autoRelease = true; // the AI switches this on for all its strongholds
    for (let i = 0; i < 20; i++) { run(g, 1); staffStrongholds(g, 1, archers.filter((u) => !u.inside), plan); }
    expect(archers.filter((u) => u.inside === b.id)).toHaveLength(10);
    expect(buildingArrows(g, b)).toBe(2);
    // the threat goes away: they come out again
    killUnit(g, foe, null);
    g.tick();
    const out = staffStrongholds(g, 1, archers.filter((u) => !u.inside), plan);
    expect(out.released).toHaveLength(10);
    expect(archers.every((u) => !u.inside && !u.station)).toBe(true);
    expect(b.garrison).toHaveLength(0);
  });
  it('a thinking AI mans its castle when the enemy arrives', () => {
    const s = defaultSettings();
    s.players = s.players.slice(0, 2); s.fog = false; s.players[1].difficulty = 'hard';
    const g = createGame(s, 4242);
    const b = stronghold(g, 'castle', 1, 9);
    const archers: Unit[] = [];
    for (let i = 0; i < 16; i++) { const f = g.nearestFree(b.x - 3 - (i % 4), b.y + (i / 4 | 0), 1, 8)!; archers.push(soldier(g, 'archer', 1, f.x, f.y)); }
    run(g, 5);
    expect(archers.some((u) => u.inside)).toBe(false);
    const raiders: Unit[] = [];
    for (let i = 0; i < 4; i++) { const f = g.nearestFree(b.x + b.w + 9 + i, b.y + 2, 0, 8)!; const u = soldier(g, 'knight', 0, f.x, f.y, 100); u.stance = 'passive'; raiders.push(u); }
    let most = 0, arrows = 0;
    for (let i = 0; i < 400; i++) { const before = new Set(g.s.projectiles); g.tick(); const f = g.s.projectiles.filter((p) => !before.has(p) && p.srcId === b.id).length; arrows = Math.max(arrows, f); most = Math.max(most, garrisonArchers(g, b)); }
    expect(most).toBeGreaterThanOrEqual(8); // balanced personality: up to half of its 16 archers
    expect(arrows).toBeGreaterThanOrEqual(2);
    for (const u of raiders) killUnit(g, u, null);
    run(g, 12);
    expect(garrisonArchers(g, b)).toBe(0);
  });
});

describe('defense advisor: staff defensive buildings', () => {
  function kingdom(n = 20) {
    const g = testGame();
    const b = stronghold(g, 'castle');
    const archers: Unit[] = [];
    for (let i = 0; i < n; i++) { const f = g.nearestFree(b.x - 3 - (i % 5), b.y + (i / 5 | 0), 0, 6)!; archers.push(soldier(g, 'archer', 0, f.x, f.y)); }
    return { g, b, archers, S: g.s.auto.defense.staff };
  }
  const inside = (b: Building, us: Unit[]) => us.filter((u) => u.inside === b.id).length;

  it('is off by default and does nothing until switched on', () => {
    expect(defaultAuto().defense.staff).toEqual({ on: false, target: 0.5, prefer: 'castle', maxShare: 50, release: true });
    expect(normalizeAuto({ defense: { on: true } } as never).defense.staff.on).toBe(false);
    const { g, b, archers } = kingdom();
    assignUnits(g, archers.map((u) => u.id), 'def');
    setSystem(g, 'defense', true);
    dummy(g, b, 4);
    run(g, 20);
    expect(inside(b, archers)).toBe(0);
  });
  it('fills to the target occupancy, within the share of archers allowed', () => {
    const { g, b, archers, S } = kingdom(20);
    assignUnits(g, archers.map((u) => u.id), 'def');
    S.on = true; S.release = false; S.target = 0.25; S.maxShare = 100;
    setSystem(g, 'defense', true);
    run(g, 25);
    expect(inside(b, archers)).toBe(8); // 25% of a castle's 30
    expect(buildingArrows(g, b)).toBe(2);
    S.target = 1; S.maxShare = 50;
    run(g, 25);
    expect(inside(b, archers)).toBe(10); // capped at half of the 20 archers
    S.target = 0.25;
    run(g, 3);
    expect(inside(b, archers)).toBe(8); // lowering the target sends the surplus back out
  });
  it('archers the player garrisoned count, and are never sent out', () => {
    const { g, b, archers, S } = kingdom(12);
    const own = archers.slice(0, 6), posted = archers.slice(6);
    for (const u of own) enterGarrison(g, u, b);
    assignUnits(g, posted.map((u) => u.id), 'def');
    S.on = true; S.release = false; S.target = 0.25; S.maxShare = 100;
    setSystem(g, 'defense', true);
    run(g, 25);
    expect(inside(b, own)).toBe(6);
    expect(inside(b, posted)).toBe(2); // only the two still missing for 8
    S.on = false;
    run(g, 3);
    expect(inside(b, archers)).toBe(8); // switching it off leaves everyone where they are
    expect(archers.every((u) => !u.station)).toBe(true);
  });
  it('never touches manual or unassigned archers, nor other soldiers', () => {
    const { g, b, archers, S } = kingdom(10);
    const manual = archers.slice(0, 5), loose = archers.slice(5);
    assignUnits(g, manual.map((u) => u.id), 'manual');
    const f = g.nearestFree(b.x - 4, b.y + 7, 0, 6)!;
    const sword = soldier(g, 'swordsman', 0, f.x, f.y);
    assignUnits(g, [sword.id], 'def');
    g.s.auto.defense.useIdle = false;
    S.on = true; S.release = false; S.target = 1; S.maxShare = 100;
    setSystem(g, 'defense', true);
    run(g, 20);
    expect(inside(b, [...manual, ...loose, sword])).toBe(0);
    // idle unassigned archers may help when the player allows idle soldiers to help
    g.s.auto.defense.useIdle = true;
    run(g, 25);
    expect(inside(b, loose)).toBe(5);
    expect(inside(b, manual)).toBe(0);
  });
  it('goes in when the enemy comes and returns to its posts afterwards', () => {
    const { g, b, archers, S } = kingdom(20);
    assignUnits(g, archers.map((u) => u.id), 'def');
    const posts = archers.map((u) => ({ x: u.x, y: u.y }));
    S.on = true; S.release = true; S.target = 0.5; S.maxShare = 100;
    setSystem(g, 'defense', true);
    run(g, 15);
    expect(inside(b, archers)).toBe(0); // no threat, nobody inside
    const foe = dummy(g, b, 6);
    run(g, 25);
    expect(inside(b, archers)).toBe(15);
    expect(buildingArrows(g, b)).toBe(3);
    killUnit(g, foe, null);
    run(g, 30);
    expect(inside(b, archers)).toBe(0);
    archers.forEach((u, i) => expect(Math.hypot(u.x - posts[i].x, u.y - posts[i].y)).toBeLessThan(3.5));
  });
  it('a manual release stands: the advisor leaves that building alone for a while', () => {
    const { g, b, archers, S } = kingdom(12);
    assignUnits(g, archers.map((u) => u.id), 'def');
    S.on = true; S.release = false; S.target = 0.25; S.maxShare = 100;
    setSystem(g, 'defense', true);
    run(g, 25);
    expect(inside(b, archers)).toBe(8);
    releaseAll(g, b);
    expect(b.staffHold).toBeCloseTo(g.s.time + STAFF_HOLD, 6);
    run(g, 40);
    expect(inside(b, archers)).toBe(0);
    run(g, STAFF_HOLD);
    expect(inside(b, archers)).toBe(8);
  });
  it('a manual order to an archer on its way in is obeyed', () => {
    const { g, b, archers, S } = kingdom(8);
    assignUnits(g, archers.map((u) => u.id), 'def');
    g.s.auto.resumeAfterManual = false;
    S.on = true; S.release = false; S.target = 0.25; S.maxShare = 100;
    setSystem(g, 'defense', true);
    run(g, 1.5);
    const walking = archers.filter((u) => u.station && !u.inside);
    expect(walking.length).toBeGreaterThan(0);
    const u = walking[0];
    orderMove(g, [u.id], u.x - 12, u.y);
    expect(u.station).toBeUndefined();
    expect(u.ovr).toBe(true);
    run(g, 25);
    expect(u.inside).toBe(0);
    expect(inside(b, archers)).toBe(7);
  });
  it('of two threatened castles, the one the enemy is closest to is manned first', () => {
    const set = defaultSettings();
    set.mode = 'battlefield'; set.players = set.players.slice(0, 2); set.dev.noAi = true; set.fog = false;
    const g = createGame(set, 99);
    for (const x of g.s.buildings.filter((q) => q.owner === 0 && volleyCapable(g, q))) x.staffHold = 1e9; // only the two castles below matter
    const sites: Building[] = [];
    for (let i = 0; i < 40 && sites.length < 2; i++) { const x = 60 + (i % 8) * 10, y = 90 + ((i / 8) | 0) * 9; if (canPlace(g, 'castle', x, y, 0) && (!sites.length || x - sites[0].x === 10 && y === sites[0].y)) sites.push(fort(g, 'castle', 0, x, y)); }
    expect(sites).toHaveLength(2);
    const [west, east] = sites;
    const archers: Unit[] = [];
    for (let i = 0; i < 16; i++) { const f = g.nearestFree(west.x + 6 + (i % 4) * 0.8, west.y + 6 + ((i / 4) | 0), 0, 6)!; archers.push(soldier(g, 'archer', 0, f.x, f.y)); }
    assignUnits(g, archers.map((u) => u.id), 'def');
    const S = g.s.auto.defense.staff;
    S.on = true; S.release = true; S.target = 0.25; S.maxShare = 50;
    setSystem(g, 'defense', true);
    dummy(g, east, 1); // east of the eastern castle: in reach of both, nearer to the eastern one
    run(g, 25);
    expect(archers.filter((u) => u.inside === east.id)).toHaveLength(8);
    expect(archers.filter((u) => u.inside === west.id)).toHaveLength(0);
  });
  it('fills the preferred kind of stronghold first', () => {
    for (const prefer of ['castle', 'fortress'] as const) {
      const { g, b, archers, S } = kingdom(10);
      let ft: Building | null = null;
      for (let r = 6; r < 14 && !ft; r++) for (const [dx, dy] of [[-r, 0], [0, r], [r, 0], [0, -r]]) if (!ft && canPlace(g, 'fortress', b.x + dx, b.y + dy, 0)) ft = fort(g, 'fortress', 0, b.x + dx, b.y + dy);
      assignUnits(g, archers.map((u) => u.id), 'def');
      S.on = true; S.release = false; S.target = 0.25; S.maxShare = 50; S.prefer = prefer;
      setSystem(g, 'defense', true);
      run(g, 30);
      // five archers to spend: all of them go to the preferred building
      expect(inside(prefer === 'castle' ? b : ft!, archers), prefer).toBe(5);
      expect(inside(prefer === 'castle' ? ft! : b, archers), prefer).toBe(0);
    }
  });
});

describe('performance', () => {
  it('twelve full castles under attack stay cheap to simulate', () => {
    const run12 = (archers: number) => {
      const set = defaultSettings();
      set.mode = 'battlefield'; set.players = set.players.slice(0, 2); set.dev.noAi = true; set.fog = false;
      const g = createGame(set, 99);
      const castles: Building[] = [];
      for (let i = 0; i < 30 && castles.length < 12; i++) { const x = 50 + (i % 6) * 14, y = 84 + ((i / 6) | 0) * 13; if (canPlace(g, 'castle', x, y, 0)) castles.push(fort(g, 'castle', 0, x, y)); }
      for (const b of castles) { fill(g, b, 'archer', archers); for (let k = 0; k < 10; k++) dummy(g, b, k % 6, 'knight', 1, 1e6); }
      const t0 = performance.now();
      let arrows = 0;
      for (let i = 0; i < 300; i++) { g.tick(); arrows = Math.max(arrows, g.s.projectiles.length); }
      return { ms: (performance.now() - t0) / 300, arrows, n: castles.length };
    };
    const empty = run12(0), full = run12(30);
    expect(full.n).toBe(12);
    expect(full.arrows).toBeGreaterThan(empty.arrows);
    expect(full.ms).toBeLessThan(8); // a 0.1 s tick has 100 ms at normal speed
    console.log(`castles ${full.n}: empty ${empty.ms.toFixed(3)} ms/tick, full of archers ${full.ms.toFixed(3)} ms/tick (peak ${full.arrows} arrows in flight)`);
  });
});
