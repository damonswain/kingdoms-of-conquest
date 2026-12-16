// A loaded save must play on exactly like the game it was saved from: every cache the Game
// keeps outside GameState has to be rebuildable, or be part of the save.
import { describe, it, expect } from 'vitest';
import { createGame } from '../src/core/setup';
import { defaultSettings } from '../src/config/gameDefaults';
import { setSystem, applyArmyPreset } from '../src/automation/index';
import { serialize, deserialize } from '../src/save/serialize';
import type { Game } from '../src/core/game';
import { testGame, soldier, field, fortNear } from './helpers';
import { orderMove } from '../src/core/commands';

const run = (g: Game, s: number) => { for (let i = 0; i < Math.round(s * 10); i++) g.tick(); };

function match(seed: number) {
  const s = defaultSettings();
  s.players = s.players.slice(0, 2);
  s.fog = true;
  const g = createGame(s, seed);
  const A = g.s.auto;
  A.eco.vilTarget = 40; A.eco.autoResearch = true;
  A.army.autoBuildings = true; A.army.joinArmy = true;
  applyArmyPreset(A.army, 'balanced', 30);
  for (const sys of ['eco', 'army', 'age', 'research', 'defense'] as const) setSystem(g, sys, true);
  return g;
}

/** First differing path in two plain objects (for a readable failure). */
function firstDiff(a: unknown, b: unknown, path = ''): string {
  if (a === b) return '';
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return `${path}: ${JSON.stringify(a)?.slice(0, 80)} vs ${JSON.stringify(b)?.slice(0, 80)}`;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) { const d = firstDiff((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${path}.${k}`); if (d) return d; }
  return '';
}

describe('a loaded save plays on like the original', () => {
  it.each([[901, 125.3], [4242, 187.7]])('seed %i saved at %ss: identical after three more game minutes', (seed, at) => {
    const g = match(seed);
    run(g, at);
    const g2 = deserialize(serialize(g));
    for (let m = 1; m <= 3; m++) {
      run(g, 60); run(g2, 60);
      const a = serialize(g), b = serialize(g2);
      if (a !== b) throw new Error(`diverged within minute ${m} after loading: ${firstDiff(JSON.parse(a), JSON.parse(b))}`);
    }
    expect(g.s.units.filter((u) => u.owner === 1).length).toBeGreaterThan(5); // the AI was really playing
    expect(serialize(g)).toBe(serialize(g2));
  }, 120000);
});

describe('state the simulation reads is in the save', () => {
  it('the fog is the fog the game was saved with, not a fresh look', () => {
    const g = testGame((s) => { s.fog = true; });
    const f = field(g);
    const scout = soldier(g, 'scout', 0, f.x, f.y);
    orderMove(g, [scout.id], f.x + 60, f.y + 40);
    for (let i = 0; i < 40; i++) g.tick();
    while (g.s.tick % 4 !== 3) g.tick(); // between two fog updates: the scout has moved since the last one
    const g2 = deserialize(serialize(g));
    expect(Array.from(g2.visible)).toEqual(Array.from(g.visible));
    expect(Array.from(g2.s.explored)).toEqual(Array.from(g.s.explored));
    run(g, 2); run(g2, 2);
    expect(serialize(g2)).toBe(serialize(g));
  });
  it('the last alarm survives a save (the Defense advisor and campaigns use it)', () => {
    const g = testGame();
    g.alarm = { x: 40, y: 50, t: 12, by: 1 };
    const g2 = deserialize(serialize(g));
    expect(g2.alarm).toEqual(g.alarm);
  });
  it('the house bonus is counted from the state, not from the last refresh', () => {
    const g = testGame();
    fortNear(g, 'house', 0);
    run(g, 2.1);
    expect(g.houses[0]).toBeGreaterThan(0);
    const g2 = deserialize(serialize(g));
    expect(g2.houses).toEqual(g.houses);
  });
});
