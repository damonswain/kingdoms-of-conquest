import { createGame } from '../src/core/setup';
import { defaultSettings, type GameSettings } from '../src/config/gameDefaults';
import type { Game } from '../src/core/game';
import { spawnUnit, spawnBuilding, canPlace } from '../src/entities/factory';
import type { Unit } from '../src/core/types';
import type { DamageSource } from '../src/combat/combat';
import { buildingMaxHp } from '../src/entities/stats';
import { serialize } from '../src/save/serialize';

/** A quiet test world: one human, one AI that never thinks, no fog. */
export function testGame(mut?: (s: GameSettings) => void, seed = 12345): Game {
  const s = defaultSettings();
  s.players = s.players.slice(0, 2);
  s.dev.noAi = true;
  s.fog = false;
  mut?.(s);
  return createGame(s, seed);
}
export function run(g: Game, seconds: number) { for (let i = 0; i < Math.round(seconds * 10); i++) g.tick(); }

/** An open spot near the human start for staging units. */
export function field(g: Game, dx = 0, dy = 9) {
  const p = g.s.players[0];
  const f = g.nearestFree(p.startX + dx, p.startY + dy, 0, 10)!;
  return f;
}
export function soldier(g: Game, type: string, owner: number, x: number, y: number, kills = 0) { return spawnUnit(g, type, owner, x, y, kills); }
export function fort(g: Game, type: string, owner: number, x: number, y: number) {
  const b = spawnBuilding(g, type, owner, x, y, true);
  b.hp = buildingMaxHp(g, b);
  return b;
}

/** Build a finished building at the first legal site near the human start. */
export function fortNear(g: Game, type: string, owner: number, dx = 0, dy = 12) {
  const p = g.s.players[0];
  for (let r = 0; r < 30; r++) for (let oy = -r; oy <= r; oy++) for (let ox = -r; ox <= r; ox++) {
    if (Math.max(Math.abs(ox), Math.abs(oy)) !== r) continue;
    const x = Math.round(p.startX + dx + ox), y = Math.round(p.startY + dy + oy);
    if (canPlace(g, type, x, y, owner)) return fort(g, type, owner, x, y);
  }
  throw new Error('no site for ' + type);
}
export const src = (unit: Unit, atk = 9999): DamageSource => ({ atk, type: unit.type, pierce: false, unit, owner: unit.owner, fromBuilding: false });

/** First differing path in two plain objects (for a readable failure). */
export function firstDiff(a: unknown, b: unknown, path = ''): string {
  if (a === b) return '';
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return `${path}: ${JSON.stringify(a)?.slice(0, 80)} vs ${JSON.stringify(b)?.slice(0, 80)}`;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) { const d = firstDiff((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${path}.${k}`); if (d) return d; }
  return '';
}
/** '' when two games hold the same state (the order of keys inside an object does not matter). */
export function sameState(g: Game, g2: Game): string {
  const a = serialize(g), b = serialize(g2);
  return a === b ? '' : firstDiff(JSON.parse(a), JSON.parse(b));
}
