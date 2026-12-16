import { describe, it, expect } from 'vitest';
import { testGame, run, field, soldier, fortNear } from './helpers';
import { serialize, deserialize } from '../src/save/serialize';
import { SAVE_VERSION, createGame } from '../src/core/setup';
import { defaultSettings, PRESETS, applyPreset, validateSettings } from '../src/config/gameDefaults';
import { enterGarrison } from '../src/healing/garrison';
import { fellTree } from '../src/resources/gathering';
import { setDiplo } from '../src/diplomacy/diplomacy';
import { unitStats } from '../src/entities/stats';
import { W } from '../src/core/types';

function busyGame() {
  const s = defaultSettings();
  const g = createGame(s, 777);
  run(g, 60); // three AIs get going
  const f = field(g);
  const b = fortNear(g, 'castle', 0);
  const hero = soldier(g, 'knight', 0, f.x, f.y, 73);
  hero.name = 'Sir Save of File'; hero.hp = unitStats(g, hero).maxHp * 0.3;
  enterGarrison(g, hero, b);
  const walker = soldier(g, 'archer', 0, f.x, f.y, 25);
  const tree = g.s.treeKind.indexOf(1);
  fellTree(g, tree);
  setDiplo(g, 0, 2, 'ally');
  g.s.players[0].retreat.enabled = true;
  run(g, 2);
  return { g, b, hero, walker, tree };
}

describe('save / load', () => {
  it('round-trips the whole game state byte for byte', () => {
    const { g } = busyGame();
    const json = serialize(g);
    expect(JSON.parse(json).version).toBe(SAVE_VERSION);
    const g2 = deserialize(json);
    expect(serialize(g2)).toBe(json);
  });
  it('keeps soldiers, ranks, garrisons, regrowth timers and diplomacy', () => {
    const { g, b, hero, walker, tree } = busyGame();
    const g2 = deserialize(serialize(g));
    const h2 = g2.units.get(hero.id)!, b2 = g2.buildings.get(b.id)!;
    expect(h2).toMatchObject({ name: 'Sir Save of File', kills: 73, rank: 2, inside: b.id, type: 'knight' });
    expect(h2.hp).toBeCloseTo(hero.hp, 9);
    expect(b2.garrison).toEqual([hero.id]);
    expect(g2.units.get(walker.id)).toMatchObject({ kills: 25, rank: 1 });
    expect(g2.s.treeKind[tree]).toBe(2);
    expect(g2.s.treeRegrow[tree]).toBe(g.s.treeRegrow[tree]);
    expect(g2.s.stumps).toEqual(g.s.stumps);
    expect(g2.s.regenT).toEqual(g.s.regenT);
    expect(g2.s.time).toBe(g.s.time);
    expect(g2.allied(0, 2)).toBe(true);
    expect(g2.s.players[0].retreat.enabled).toBe(true);
    expect(g2.s.units.length).toBe(g.s.units.length);
    expect(g2.s.buildings.length).toBe(g.s.buildings.length);
    expect(g2.s.players.map((p) => p.res)).toEqual(g.s.players.map((p) => p.res));
    // the hero keeps healing after loading and can still walk out
    run(g2, 5);
    expect(g2.units.get(hero.id)!.hp).toBeGreaterThan(hero.hp);
    // a rebuilt cache blocks the same tiles
    expect(g2.canStand(b.x + 1.5, b.y + 1.5, 0)).toBe(false);
    expect(g2.s.treeKind[tree + W] === g.s.treeKind[tree + W]).toBe(true);
  });
  it('a loaded game continues exactly like the original', () => {
    const { g } = busyGame();
    const g2 = deserialize(serialize(g));
    run(g, 30); run(g2, 30);
    expect(g2.s.units.length).toBe(g.s.units.length);
    expect(g2.s.players.map((p) => p.res)).toEqual(g.s.players.map((p) => p.res));
  });
  it('rejects foreign, corrupt and too-new files', () => {
    expect(() => deserialize('{"hello":1}')).toThrow();
    expect(() => deserialize('not json')).toThrow();
    const { g } = busyGame();
    const o = JSON.parse(serialize(g)); o.version = SAVE_VERSION + 5;
    expect(() => deserialize(JSON.stringify(o))).toThrow(/newer/);
  });
  it('fills in settings missing from older saves', () => {
    const g = testGame();
    const o = JSON.parse(serialize(g)); delete o.settings.healing.destructionDamage; delete o.settings.maxPursuit;
    const g2 = deserialize(JSON.stringify(o));
    expect(g2.s.settings.healing.destructionDamage).toBe(0);
    expect(g2.s.settings.maxPursuit).toBe(defaultSettings().maxPursuit);
  });
});

describe('custom game settings', () => {
  it('every preset validates and starts a game', () => {
    for (const id of Object.keys(PRESETS)) {
      const s = applyPreset(defaultSettings(), id);
      expect(validateSettings(s), id).toEqual([]);
      const g = createGame(s, 5);
      run(g, 5);
      expect(g.s.units.length).toBeGreaterThan(0);
    }
  });
  it('bad values are reported', () => {
    const s = defaultSettings();
    s.veteran.thresholds = [50, 25, 100];
    expect(validateSettings(s).length).toBeGreaterThan(0);
  });
  it('defaults match the design: linear ranks, no retreat, no AI bonus', () => {
    const s = defaultSettings();
    expect(s.veteran.thresholds).toEqual([25, 50, 100]);
    expect(s.veteran.hpMult).toEqual([1, 2, 3, 4]);
    expect(s.veteran.atkMult).toEqual([1, 2, 3, 4]);
    expect(s.retreat.enabled).toBe(false);
    expect(s.aiResourceBonus).toBe(1);
  });
});

describe('settings problems', () => {
  it('use readable labels and name the field at fault', async () => {
    const { settingsProblems } = await import('../src/config/gameDefaults');
    const s = defaultSettings();
    s.gatherSpeed = 0; s.healing.rates.castle = 5; s.regen.trees = -1; s.veteran.hpMult[2] = 0;
    const ps = settingsProblems(s);
    expect(ps).toContainEqual({ msg: 'Gathering speed must be between 0.1 and 20.', path: 'gatherSpeed' });
    expect(ps).toContainEqual({ msg: 'Castle healing rate must be between 0 and 1.', path: 'healing.rates.castle' });
    expect(ps).toContainEqual({ msg: 'Tree regrowth must be between 0 and 50.', path: 'regen.trees' });
    expect(ps).toContainEqual({ msg: 'Silver health multiplier must be between 0.1 and 100.', path: 'veteran.hpMult.2' });
    expect(validateSettings(s)).toEqual(ps.map((p) => p.msg));
    // no internal key names leak into the messages
    for (const p of ps) expect(p.msg).not.toMatch(/[a-z][A-Z]/);
  });
});
