// Versioned save data. The whole GameState is plain data, so a save is the state itself
// with typed arrays encoded as base64. Derived caches are rebuilt on load.
import { Game } from '../core/game';
import type { GameState } from '../core/types';
import { SAVE_VERSION } from '../core/setup';
import { defaultSettings } from '../config/gameDefaults';
import { normalizeAuto } from '../automation/state';

const TYPES: Record<string, { new (b: ArrayBuffer): ArrayBufferView }> = { Uint8Array, Float32Array, Uint16Array, Int32Array };

function toB64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function fromB64(b64: string): Uint8Array<ArrayBuffer> {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

export interface SaveMeta { name: string; savedAt: number; gameTime: number; civ: string; age: number; mode: string; version: number }

export function metaOf(g: Game, name: string): SaveMeta {
  return { name, savedAt: Date.now(), gameTime: g.s.time, civ: g.human.civ, age: g.human.age, mode: g.s.settings.mode, version: SAVE_VERSION };
}

/** Serialise a game to a JSON string. */
export function serialize(g: Game): string {
  return JSON.stringify(g.s, (_k, v) => {
    if (ArrayBuffer.isView(v)) {
      const ta = v as Uint8Array;
      return { __ta: v.constructor.name, d: toB64(new Uint8Array(ta.buffer, ta.byteOffset, ta.byteLength)) };
    }
    if (typeof v === 'number' && !isFinite(v)) return 1e12;
    return v;
  });
}

/** Upgrade older save formats to the current one. */
function migrate(s: GameState): GameState {
  if (typeof s.version !== 'number') throw new Error('This file is not a Kingdoms of Conquest save.');
  if (s.version > SAVE_VERSION) throw new Error('This save was made by a newer version of the game.');
  // fill in any settings added since the save was written
  const def = defaultSettings() as unknown as Record<string, unknown>;
  const cur = s.settings as unknown as Record<string, unknown>;
  for (const k of Object.keys(def)) {
    if (cur[k] === undefined) cur[k] = def[k];
    else if (def[k] && typeof def[k] === 'object' && !Array.isArray(def[k])) {
      const d = def[k] as Record<string, unknown>, c = cur[k] as Record<string, unknown>;
      for (const kk of Object.keys(d)) if (c[kk] === undefined) c[kk] = d[kk];
    }
  }
  // volley rules added after a save was written (the loop above only reaches two levels down)
  {
    const dv = defaultSettings().garrison.volley as unknown as Record<string, unknown>, cv = s.settings.garrison.volley as unknown as Record<string, unknown>;
    // saves from before the town bell: the Town Center gets its villager rule and the room for more arrows
    if (cv.villagersPerArrow === undefined) s.settings.garrison.volley.maxArrows.townCenter = defaultSettings().garrison.volley.maxArrows.townCenter;
    for (const k of Object.keys(dv)) if (cv[k] === undefined) cv[k] = dv[k];
  }
  // version 1 saves predate kingdom management: start with every advisor switched off
  s.auto = normalizeAuto(s.auto);
  s.version = SAVE_VERSION;
  return s;
}

export function deserialize(json: string): Game {
  const state = JSON.parse(json, (_k, v) => {
    if (v && typeof v === 'object' && typeof v.__ta === 'string') {
      const bytes = fromB64(v.d);
      const T = TYPES[v.__ta];
      if (!T) throw new Error('Corrupt save data.');
      return new T(bytes.buffer);
    }
    return v;
  }) as GameState;
  return new Game(migrate(state));
}
