// Keyboard shortcut storage: key combinations, contexts, conflict rules and profiles.
// Pure logic (no DOM) so it can be tested headlessly. The actions themselves live in
// actions.ts; this file only maps "key combination in a context" to an action id.

export type KeyCtx = 'global' | 'villager' | 'military' | 'townCenter' | 'milBuilding' | 'ecoBuilding' | 'defBuilding' | 'garrison' | 'automation' | 'camera' | 'dev';

export const KEY_CTXS: { id: KeyCtx; name: string; desc: string }[] = [
  { id: 'global', name: 'Global', desc: 'Always active. Used when no more specific context has the key.' },
  { id: 'villager', name: 'Villager', desc: 'Active while at least one of your villagers is selected.' },
  { id: 'military', name: 'Military unit', desc: 'Active while at least one of your soldiers is selected.' },
  { id: 'townCenter', name: 'Town Center', desc: 'Active while a Town Center is selected.' },
  { id: 'milBuilding', name: 'Military building', desc: 'Barracks, Archery Range, Stable, Blacksmith, Monastery, Siege Workshop.' },
  { id: 'ecoBuilding', name: 'Economic building', desc: 'Houses, farms, mills, camps and markets.' },
  { id: 'defBuilding', name: 'Defensive building', desc: 'Watchtowers, fortresses, castles, walls and gates.' },
  { id: 'garrison', name: 'Garrison', desc: 'Active while a stronghold that can shelter soldiers is selected.' },
  { id: 'automation', name: 'Automation', desc: 'Kingdom management shortcuts. Always active.' },
  { id: 'camera', name: 'Camera', desc: 'Camera and interface shortcuts. Always active.' },
  { id: 'dev', name: 'Developer mode', desc: 'Active only while developer mode is on.' },
];

/** Contexts that do not depend on the selection. They share one conflict domain. */
export const ALWAYS: KeyCtx[] = ['automation', 'camera', 'dev', 'global'];
export const isAlways = (c: KeyCtx) => ALWAYS.includes(c);

/** combo -> action id, per context. */
export type Binds = Record<KeyCtx, Record<string, string>>;
export function emptyBinds(): Binds {
  const b = {} as Binds;
  for (const c of KEY_CTXS) b[c.id] = {};
  return b;
}
export const cloneBinds = (b: Binds): Binds => { const o = emptyBinds(); for (const c of KEY_CTXS) o[c.id] = { ...(b[c.id] ?? {}) }; return o; };

// ------------------------------------------------------------------ key names
const CODE_NAMES: Record<string, string> = {
  Space: 'Space', Tab: 'Tab', Enter: 'Enter', Backquote: '`', Minus: '-', Equal: '=', Comma: ',', Period: '.', Slash: '/', Semicolon: ';', Quote: "'",
  BracketLeft: '[', BracketRight: ']', Backslash: '\\', Delete: 'Delete', Backspace: 'Backspace', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown', Insert: 'Insert',
  NumpadAdd: 'Num+', NumpadSubtract: 'Num-', NumpadMultiply: 'Num*', NumpadDivide: 'Num/', NumpadEnter: 'NumEnter', NumpadDecimal: 'Num.',
};
/** Keys the game keeps for itself (never bindable). */
export const RESERVED = ['Escape', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];

export const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
export const DIGITS = '1234567890'.split('');
export const FKEYS = ['F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10', 'F11', 'F12'];
export const OTHER_KEYS = ['Space', 'Tab', 'Enter', '`', '-', '=', ',', '.', '/', ';', "'", '[', ']', '\\', 'Delete', 'Backspace', 'Home', 'End', 'PageUp', 'PageDown', 'Insert'];
export const MODS = ['', 'Shift', 'Ctrl', 'Alt', 'Cmd', 'Ctrl+Shift', 'Alt+Shift', 'Cmd+Shift'];

/** The key name for a KeyboardEvent.code, or '' when the key cannot be bound. */
export function keyName(code: string): string {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  if (/^F([1-9]|1[0-2])$/.test(code)) return code;
  if (/^Numpad[0-9]$/.test(code)) return 'Num' + code.slice(6);
  return CODE_NAMES[code] ?? '';
}

export interface KeyLike { code: string; ctrlKey?: boolean; altKey?: boolean; shiftKey?: boolean; metaKey?: boolean }
/** Normalised combination such as "Ctrl+Shift+F" (modifier order: Ctrl, Alt, Shift, Cmd). */
export function comboOf(e: KeyLike): string {
  const k = keyName(e.code);
  if (!k) return '';
  return (e.ctrlKey ? 'Ctrl+' : '') + (e.altKey ? 'Alt+' : '') + (e.shiftKey ? 'Shift+' : '') + (e.metaKey ? 'Cmd+' : '') + k;
}
export function makeCombo(mod: string, key: string): string {
  const parts = mod ? mod.split('+') : [];
  return ['Ctrl', 'Alt', 'Shift', 'Cmd'].filter((m) => parts.includes(m)).map((m) => m + '+').join('') + key;
}
export function comboLabel(combo: string, mac = true): string {
  if (!combo) return '';
  return combo.replace('Cmd+', mac ? '⌘' : 'Win+').replace('Alt+', mac ? '⌥' : 'Alt+').replace('Ctrl+', mac ? '⌃' : 'Ctrl+').replace('Shift+', '⇧');
}
/** Combinations a browser or macOS usually keeps for itself; the game may never see them. */
export function likelyTaken(combo: string): boolean {
  if (/^F(5|11|12)$/.test(combo)) return true;
  if (!combo.includes('Cmd+')) return false;
  const k = combo.split('+').pop()!;
  return ['Q', 'W', 'T', 'N', 'R', 'L', 'H', 'M', 'Tab', 'Space', '`', ','].includes(k) || /^[0-9]$/.test(k);
}

// ------------------------------------------------------------------ lookups and edits
/** The action a combination triggers, searching the active contexts in priority order. */
export function lookup(b: Binds, ctxs: KeyCtx[], combo: string): { ctx: KeyCtx; id: string } | null {
  for (const c of ctxs) { const id = b[c]?.[combo]; if (id) return { ctx: c, id }; }
  return null;
}
/** Every combination that triggers an action in the given contexts (highest priority context first). */
export function keysFor(b: Binds, ctxs: KeyCtx[], id: string): string[] {
  const out: string[] = [];
  ctxs.forEach((c, i) => {
    for (const combo of Object.keys(b[c] ?? {})) {
      if (b[c][combo] !== id) continue;
      // hidden by a more specific context that uses the same keys for something else
      if (ctxs.slice(0, i).some((h) => b[h]?.[combo] && b[h][combo] !== id)) continue;
      if (!out.includes(combo)) out.push(combo);
    }
  });
  return out;
}
/**
 * What already uses `combo` where it would clash with a binding in `ctx`:
 * the same context, or — for the always-active contexts — any other always-active one.
 */
export function findConflict(b: Binds, ctx: KeyCtx, combo: string, id = ''): { ctx: KeyCtx; id: string } | null {
  const domain = isAlways(ctx) ? ALWAYS : [ctx];
  for (const c of domain) { const cur = b[c]?.[combo]; if (cur && cur !== id) return { ctx: c, id: cur }; }
  return null;
}
/** Bind (or with id '' unbind) a combination. Any clashing binding is removed and reported. */
export function assign(b: Binds, ctx: KeyCtx, combo: string, id: string): { ctx: KeyCtx; id: string } | null {
  if (!combo) return null;
  const clash = findConflict(b, ctx, combo, id);
  if (clash) delete b[clash.ctx][combo];
  if (id) b[ctx][combo] = id; else delete b[ctx][combo];
  return clash;
}
/** Every clash inside a set of bindings (used to validate profiles). */
export function conflicts(b: Binds): string[] {
  const out: string[] = [];
  const seen = new Map<string, string>();
  for (const c of ALWAYS) for (const combo of Object.keys(b[c] ?? {})) {
    const prev = seen.get(combo);
    if (prev) out.push(`${combo}: ${prev} and ${c}`); else seen.set(combo, c);
  }
  return out;
}

// ------------------------------------------------------------------ profiles
export interface KeyStorage { getItem(k: string): string | null; setItem(k: string, v: string): void }
export const HOTKEY_STORE = 'koc-hotkeys';
interface Saved { active: string; profiles: Record<string, Binds> }

/** Named shortcut profiles, remembered between sessions and independent of saved games. */
export class KeyStore {
  active: string;
  /** Bumped on every change so views know to redraw. */
  rev = 0;
  private custom: Record<string, Binds> = {};
  constructor(private builtins: Record<string, Binds>, private storage: KeyStorage | null, private known: (id: string) => boolean = () => true) {
    this.active = Object.keys(builtins)[0];
    this.load();
  }
  private load() {
    try {
      const raw = this.storage?.getItem(HOTKEY_STORE);
      if (!raw) return;
      const s = JSON.parse(raw) as Saved;
      for (const name of Object.keys(s.profiles ?? {})) this.custom[name] = this.clean(s.profiles[name]);
      if (this.has(s.active)) this.active = s.active;
    } catch { /* corrupt settings: fall back to the defaults */ }
  }
  private clean(b: Binds): Binds {
    const o = emptyBinds();
    for (const c of KEY_CTXS) for (const combo of Object.keys(b?.[c.id] ?? {})) { const id = b[c.id][combo]; if (typeof id === 'string' && this.known(id)) o[c.id][combo] = id; }
    return o;
  }
  save() { this.rev++; try { this.storage?.setItem(HOTKEY_STORE, JSON.stringify({ active: this.active, profiles: this.custom } as Saved)); } catch { /* storage unavailable */ } }

  names(): string[] { return [...Object.keys(this.builtins), ...Object.keys(this.custom).filter((n) => !this.builtins[n])]; }
  has(name: string) { return !!(this.builtins[name] || this.custom[name]); }
  isBuiltin(name: string) { return !!this.builtins[name] && !this.custom[name]; }
  /** A built-in profile that has been edited keeps its name but can be restored. */
  isModified(name: string) { return !!this.builtins[name] && !!this.custom[name]; }
  binds(name = this.active): Binds { return this.custom[name] ?? this.builtins[name] ?? emptyBinds(); }
  private editable(name = this.active): Binds { if (!this.custom[name]) this.custom[name] = cloneBinds(this.binds(name)); return this.custom[name]; }

  use(name: string): boolean { if (!this.has(name)) return false; this.active = name; this.save(); return true; }
  set(ctx: KeyCtx, combo: string, id: string): { ctx: KeyCtx; id: string } | null { const r = assign(this.editable(), ctx, combo, id); this.save(); return r; }
  /** Put one combination back to what the built-in profile says (unbound for user profiles). */
  resetKey(ctx: KeyCtx, combo: string) {
    const base = this.builtins[this.active];
    this.set(ctx, combo, base?.[ctx]?.[combo] ?? '');
  }
  restoreDefaults(name = this.active) {
    if (this.builtins[name]) delete this.custom[name]; else this.custom[name] = cloneBinds(this.builtins[Object.keys(this.builtins)[0]]);
    this.save();
  }
  private unique(name: string): string { let n = name.trim().slice(0, 40) || 'Profile'; let i = 2; while (this.has(n)) n = `${name.trim().slice(0, 36)} ${i++}`; return n; }
  duplicate(from = this.active, name = `${from} copy`): string { const n = this.unique(name); this.custom[n] = cloneBinds(this.binds(from)); this.active = n; this.save(); return n; }
  rename(from: string, to: string): string {
    if (this.builtins[from]) return 'Built-in profiles cannot be renamed — duplicate it first.';
    to = to.trim().slice(0, 40);
    if (!to) return 'Enter a name.';
    if (to === from) return '';
    if (this.has(to)) return 'A profile with that name already exists.';
    this.custom[to] = this.custom[from]; delete this.custom[from];
    if (this.active === from) this.active = to;
    this.save();
    return '';
  }
  remove(name: string): string {
    if (this.builtins[name]) return 'Built-in profiles cannot be deleted (use Restore defaults).';
    delete this.custom[name];
    if (this.active === name) this.active = Object.keys(this.builtins)[0];
    this.save();
    return '';
  }
  exportProfile(name = this.active): string { return JSON.stringify({ kind: 'koc-hotkeys', version: 1, name, binds: this.binds(name) }, null, 1); }
  /** Returns the new profile's name, or throws with a readable message. */
  importProfile(json: string): string {
    let o: { kind?: string; name?: string; binds?: Binds };
    try { o = JSON.parse(json); } catch { throw new Error('That file is not valid JSON.'); }
    if (!o || o.kind !== 'koc-hotkeys' || !o.binds) throw new Error('That is not a Kingdoms of Conquest hotkey profile.');
    const n = this.unique(String(o.name || 'Imported'));
    this.custom[n] = this.clean(o.binds);
    this.active = n; this.save();
    return n;
  }
}
