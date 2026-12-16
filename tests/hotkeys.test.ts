import { describe, it, expect } from 'vitest';
import { testGame, field, soldier, fortNear } from './helpers';
import type { Game } from '../src/core/game';
import type { Unit, Building } from '../src/core/types';
import { ACTIONS, ACTION_MAP, builtinProfiles, activeContexts, actionsFor } from '../src/ui/actions';
import { KEY_CTXS, KeyStore, assign, cloneBinds, comboOf, conflicts, findConflict, keysFor, lookup, makeCombo, likelyTaken, type KeyStorage, type KeyCtx } from '../src/ui/keybinds';
import type { App } from '../src/ui/app';

/** A stand-in for the browser app: real game, real registry, no DOM. */
function fakeApp(g: Game) {
  const notes: string[] = [];
  const app = {
    game: g, sel: [] as number[], mode: null as unknown, formation: 'box', speed: 1, paused: false, lastTrain: '', notes,
    ui: { batchLarge: 20, healthBars: 'injured' },
    hud: { tab: '', setTab(t: string) { this.tab = t; }, dirty() {} },
    sound: { ui() {} },
    menus: { opened: '', kingdom() { this.opened = 'kingdom'; }, diplomacy() { this.opened = 'diplomacy'; } },
    select(ids: number[]) { this.sel = ids; },
    selUnits(): Unit[] { return this.sel.map((id) => g.units.get(id)).filter((u): u is Unit => !!u && !u.dead && !u.inside); },
    myUnits(): Unit[] { return this.selUnits().filter((u) => u.owner === 0); },
    selBuildings(): Building[] { return this.sel.map((id) => g.buildings.get(id)).filter((b): b is Building => !!b && b.owner === 0); },
    setMode(m: unknown) { this.mode = m; },
    note(m: string) { notes.push(m); },
    centerOn() {}, togglePause() { this.paused = !this.paused; }, setSpeed(v: number) { this.speed = v; },
    /** What App.act does: unavailable actions explain themselves instead of running. */
    act(id: string, n = 1): string { const a = ACTION_MAP.get(id)!; const why = a.check(this as unknown as App); if (why) { notes.push(why); return why; } a.run(this as unknown as App, n); return ''; },
  };
  return app;
}
const asApp = (a: ReturnType<typeof fakeApp>) => a as unknown as App;
const memory = (): KeyStorage & { data: Record<string, string> } => ({ data: {}, getItem(k) { return this.data[k] ?? null; }, setItem(k, v) { this.data[k] = v; } });
const villagers = (g: Game) => g.s.units.filter((u) => u.owner === 0 && u.type === 'villager');

describe('action registry', () => {
  it('every action has a unique id, a name, contexts and handlers', () => {
    expect(ACTIONS.length).toBeGreaterThan(150);
    expect(new Set(ACTIONS.map((a) => a.id)).size).toBe(ACTIONS.length);
    for (const a of ACTIONS) {
      expect(a.name.length, a.id).toBeGreaterThan(2);
      expect(a.ctx.length, a.id).toBeGreaterThan(0);
      for (const c of a.ctx) expect(KEY_CTXS.some((k) => k.id === c), a.id).toBe(true);
      expect(typeof a.check).toBe('function'); expect(typeof a.run).toBe('function');
    }
    // names are what the editor matches on, so they must be unique within each context
    for (const c of KEY_CTXS) { const names = actionsFor(c.id).map((a) => a.name); expect(new Set(names).size, c.id).toBe(names.length); }
  });
  it('covers construction, selection, orders, production, automation, camera and game controls', () => {
    for (const id of ['build.farm', 'build.castle', 'build.palisade', 'build.cancel', 'cmd.repair', 'select.idleVillagers', 'select.rank3', 'cycle.townCenter', 'cycle.veteran',
      'cmd.move', 'cmd.attack', 'cmd.amove', 'cmd.stop', 'cmd.patrol', 'cmd.hold', 'cmd.guard', 'cmd.retreat', 'cmd.garrison', 'cmd.ungarrison', 'cmd.releaseHealed', 'stance.aggressive', 'stance.passive', 'formation.line', 'formation.spread',
      'train.villager', 'train.archer', 'train.knight', 'train.catapult', 'train.unique', 'age.advance', 'research.wood1', 'queue.repeat',
      'auto.toggle.eco', 'auto.toggle.army', 'auto.toggle.campaign', 'auto.toggle.defense', 'auto.toggle.research', 'auto.pauseAll', 'auto.resume', 'auto.assign', 'auto.manual', 'auto.dashboard',
      'cam.selection', 'cam.townCenter', 'cam.zoomIn', 'ui.toggleHud', 'ui.toggleMinimap', 'ui.healthBars', 'menu.diplomacy', 'menu.tech', 'menu.heroes', 'menu.stats', 'menu.settings',
      'game.pause', 'game.faster', 'game.slower', 'game.quickSave', 'menu.save', 'menu.load']) expect(ACTION_MAP.has(id), id).toBe(true);
  });
  it('nothing runs without a game', () => {
    const app = fakeApp(testGame());
    (app as { game: Game | null }).game = null;
    for (const a of ACTIONS) expect(a.check(asApp(app)), a.id).not.toBe('');
  });
});

describe('default profiles', () => {
  const profiles = builtinProfiles();
  it.each(Object.keys(profiles))('%s has no clashes and only binds real actions in valid contexts', (name) => {
    const b = profiles[name];
    expect(conflicts(b)).toEqual([]);
    for (const c of KEY_CTXS) for (const combo of Object.keys(b[c.id])) {
      const a = ACTION_MAP.get(b[c.id][combo]);
      expect(a, `${c.id} ${combo}`).toBeTruthy();
      expect(a!.ctx, `${a!.id} in ${c.id}`).toContain(c.id);
    }
  });
  it('the same key means different things for villagers, soldiers and strongholds', () => {
    const b = profiles['Classic RTS'];
    expect(b.villager.F).toBe('build.farm');
    expect(b.military.F).toBe('formation.cycle');
    expect(b.garrison.F).toBe('cmd.releaseHealed');
    expect(b.global.Space).toBe('game.pause');
  });
  it('the minimal profile is a small subset', () => {
    const count = (b: typeof profiles[string]) => KEY_CTXS.reduce((n, c) => n + Object.keys(b[c.id]).length, 0);
    expect(count(profiles['Minimal shortcuts'])).toBeLessThan(count(profiles['Classic RTS']) / 2);
    expect(profiles['Minimal shortcuts'].villager.F).toBeUndefined();
  });
});

describe('key combinations', () => {
  it('are normalised from keyboard events', () => {
    expect(comboOf({ code: 'KeyF' })).toBe('F');
    expect(comboOf({ code: 'KeyF', shiftKey: true })).toBe('Shift+F');
    expect(comboOf({ code: 'Digit1', ctrlKey: true })).toBe('Ctrl+1');
    expect(comboOf({ code: 'KeyS', metaKey: true, shiftKey: true, altKey: true, ctrlKey: true })).toBe('Ctrl+Alt+Shift+Cmd+S');
    expect(comboOf({ code: 'F5' })).toBe('F5');
    expect(comboOf({ code: 'Space' })).toBe('Space');
    expect(comboOf({ code: 'Tab' })).toBe('Tab');
    expect(comboOf({ code: 'Escape' })).toBe(''); // reserved
    expect(comboOf({ code: 'ArrowUp' })).toBe('');
    expect(makeCombo('Cmd+Shift', 'K')).toBe('Shift+Cmd+K');
    expect(makeCombo('', 'K')).toBe('K');
    expect(likelyTaken('Cmd+W')).toBe(true); expect(likelyTaken('F')).toBe(false);
  });
});

describe('contexts and conflicts', () => {
  it('a context-specific shortcut overrides a global one', () => {
    const b = cloneBinds(builtinProfiles()['Classic RTS']);
    const vil: KeyCtx[] = ['villager', 'automation', 'camera', 'global'];
    expect(lookup(b, vil, 'H')).toEqual({ ctx: 'camera', id: 'menu.heroes' });
    assign(b, 'villager', 'H', 'build.house');
    expect(lookup(b, vil, 'H')).toEqual({ ctx: 'villager', id: 'build.house' });
    // ...and only while that context is active
    expect(lookup(b, ['military', 'automation', 'camera', 'global'], 'H')!.id).toBe('menu.heroes');
    // the tooltip shows the key that actually works for the current selection
    expect(keysFor(b, vil, 'menu.heroes')).toEqual([]);
    expect(keysFor(b, vil, 'build.house')).toContain('H');
  });
  it('one key cannot do two things in the same context', () => {
    const b = cloneBinds(builtinProfiles()['Classic RTS']);
    expect(findConflict(b, 'villager', 'F', 'build.mill')).toEqual({ ctx: 'villager', id: 'build.farm' });
    const replaced = assign(b, 'villager', 'F', 'build.mill');
    expect(replaced).toEqual({ ctx: 'villager', id: 'build.farm' });
    expect(b.villager.F).toBe('build.mill');
    expect(Object.values(b.villager).filter((id) => id === 'build.farm')).toHaveLength(0);
  });
  it('the always-active contexts share one set of keys', () => {
    const b = cloneBinds(builtinProfiles()['Classic RTS']);
    expect(b.global.M).toBe('select.military');
    const replaced = assign(b, 'camera', 'M', 'cam.zoomIn');
    expect(replaced).toEqual({ ctx: 'global', id: 'select.military' });
    expect(b.global.M).toBeUndefined();
    expect(conflicts(b)).toEqual([]);
    // a selection context may reuse the key freely
    expect(findConflict(b, 'military', 'M', 'cmd.move')).toBeNull();
  });
  it('keys can be left unassigned', () => {
    const b = cloneBinds(builtinProfiles()['Classic RTS']);
    assign(b, 'villager', 'F', '');
    expect(b.villager.F).toBeUndefined();
    expect(lookup(b, ['villager', 'global'], 'F')).toBeNull();
  });
  it('the active contexts follow the selection', () => {
    const g = testGame(); const app = fakeApp(g); const f = field(g);
    expect(activeContexts(asApp(app))).toEqual(['automation', 'camera', 'global']);
    app.select([villagers(g)[0].id]);
    expect(activeContexts(asApp(app))[0]).toBe('villager');
    const k = soldier(g, 'knight', 0, f.x, f.y);
    app.select([k.id]);
    expect(activeContexts(asApp(app))[0]).toBe('military');
    app.select([k.id, villagers(g)[0].id]);
    expect(activeContexts(asApp(app)).slice(0, 2)).toEqual(['military', 'villager']);
    const tc = g.s.buildings.find((b) => b.owner === 0)!;
    app.select([tc.id]);
    expect(activeContexts(asApp(app)).slice(0, 2)).toEqual(['garrison', 'townCenter']);
    app.select([fortNear(g, 'barracks', 0, 8, 10).id]);
    expect(activeContexts(asApp(app))[0]).toBe('milBuilding');
    app.select([fortNear(g, 'mill', 0, -8, 12).id]);
    expect(activeContexts(asApp(app))[0]).toBe('ecoBuilding');
    g.s.settings.devMode = true;
    expect(activeContexts(asApp(app))).toContain('dev');
  });
});

describe('shortcut profiles are remembered', () => {
  const make = (st: KeyStorage) => new KeyStore(builtinProfiles(), st, (id) => ACTION_MAP.has(id));
  it('custom bindings persist between sessions and can be reset', () => {
    const st = memory();
    const a = make(st);
    expect(a.active).toBe('Classic RTS');
    a.set('villager', 'G', 'build.castle');
    expect(a.isModified('Classic RTS')).toBe(true);
    const b = make(st); // "restart the game"
    expect(b.binds().villager.G).toBe('build.castle');
    expect(b.binds().villager.F).toBe('build.farm');
    b.resetKey('villager', 'G');
    expect(make(st).binds().villager.G).toBeUndefined();
    b.set('villager', 'F', 'build.mill');
    b.restoreDefaults();
    expect(make(st).binds().villager.F).toBe('build.farm');
    expect(make(st).isModified('Classic RTS')).toBe(false);
  });
  it('profiles can be duplicated, renamed, switched, exported, imported and deleted', () => {
    const st = memory();
    const ks = make(st);
    const name = ks.duplicate('Classic RTS', 'Mine');
    expect(name).toBe('Mine'); expect(ks.active).toBe('Mine');
    ks.set('military', 'W', 'cmd.move');
    expect(ks.rename('Mine', 'Classic RTS')).not.toBe('');
    expect(ks.rename('Mine', 'Battle keys')).toBe('');
    expect(ks.names()).toEqual(['Classic RTS', 'Minimal shortcuts', 'Battle keys']);
    expect(ks.rename('Classic RTS', 'X')).not.toBe(''); // built-ins keep their names
    const json = ks.exportProfile();
    expect(ks.use('Minimal shortcuts')).toBe(true);
    expect(ks.binds().military.W).toBeUndefined();
    const again = make(st);
    expect(again.active).toBe('Minimal shortcuts');
    const imported = again.importProfile(json);
    expect(imported).toBe('Battle keys 2');
    expect(again.binds().military.W).toBe('cmd.move');
    expect(() => again.importProfile('{"kind":"other"}')).toThrow();
    expect(() => again.importProfile('garbage')).toThrow();
    expect(again.remove('Battle keys 2')).toBe('');
    expect(again.active).toBe('Classic RTS');
    expect(again.remove('Classic RTS')).not.toBe('');
  });
  it('ignores unknown actions and corrupt storage', () => {
    const st = memory();
    st.data['koc-hotkeys'] = JSON.stringify({ active: 'Old', profiles: { Old: { villager: { F: 'build.farm', Z: 'no.such.action' } } } });
    const ks = make(st);
    expect(ks.active).toBe('Old');
    expect(ks.binds().villager).toEqual({ F: 'build.farm' });
    st.data['koc-hotkeys'] = '{broken';
    expect(make(st).active).toBe('Classic RTS');
  });
  it('shortcuts are not part of a saved game', async () => {
    const { serialize } = await import('../src/save/serialize');
    expect(serialize(testGame())).not.toMatch(/koc-hotkeys|build\.farm/);
  });
});

describe('shortcut behaviour', () => {
  it('the farm shortcut goes straight to placement, and explains itself when it cannot', () => {
    const g = testGame(); const app = fakeApp(g);
    expect(app.act('build.farm')).toBe('No villager selected.');
    expect(app.mode).toBeNull();
    app.select([villagers(g)[0].id]);
    expect(app.act('build.farm')).toBe('');
    expect(app.mode).toEqual({ t: 'place', type: 'farm', drag: null });
    app.mode = null;
    g.human.res.wood = 10;
    expect(app.act('build.farm')).toBe('Insufficient wood.');
    expect(app.mode).toBeNull();
    g.human.res.wood = 5000; g.human.res.stone = 5000;
    expect(app.act('build.castle')).toBe('Requires the Castle Age.');
    g.human.age = 2;
    expect(app.act('build.castle')).toBe('');
    expect(app.mode).toEqual({ t: 'place', type: 'castle', drag: null });
  });
  it('training shortcuts queue at the selected buildings, spreading the orders', () => {
    const g = testGame(); const app = fakeApp(g);
    for (const r of ['food', 'wood', 'gold', 'stone'] as const) g.human.res[r] = 5000;
    expect(app.act('train.militia')).toMatch(/No Barracks/);
    const a = fortNear(g, 'barracks', 0, 8, 10), b = fortNear(g, 'barracks', 0, -8, 12);
    app.select([a.id, b.id]);
    expect(app.act('train.militia', 5)).toBe('');
    expect([a.queue.length, b.queue.length].sort()).toEqual([2, 3]);
    expect(app.lastTrain).toBe('militia');
    expect(app.act('train.again5')).toBe('');
    expect(a.queue.length + b.queue.length).toBe(10);
    expect(app.act('train.knight')).toMatch(/No Stable/);
    expect(app.act('train.swordsman')).toMatch(/Feudal Age/);
    g.human.res.food = 0;
    expect(app.act('train.militia')).toBe('Insufficient food.');
    // with nothing selected the least busy building is used
    g.human.res.food = 500; app.select([]);
    a.queue.length = 0;
    expect(app.act('train.militia')).toBe('');
    expect(a.queue.length).toBe(1);
  });
  it('orders, stances and garrison shortcuts act on the selection', () => {
    const g = testGame(); const app = fakeApp(g); const f = field(g);
    expect(app.act('cmd.stop')).toBe('No units selected.');
    const k = soldier(g, 'knight', 0, f.x, f.y);
    app.select([k.id]);
    expect(app.act('stance.defensive')).toBe(''); expect(k.stance).toBe('defensive');
    expect(app.act('cmd.amove')).toBe(''); expect(app.mode).toEqual({ t: 'target', cmd: 'amove' });
    expect(app.act('formation.cycle')).toBe(''); expect(app.formation).toBe('column');
    expect(app.act('cmd.repair')).toBe('No villager selected.');
    const tc = g.s.buildings.find((b) => b.owner === 0)!;
    app.select([tc.id]);
    expect(app.act('cmd.ungarrison')).toBe('Nobody is garrisoned here.');
    expect(app.act('queue.repeat')).toBe(''); expect(tc.repeat).toBe(true);
  });
  it('automation shortcuts toggle advisors and assign units', () => {
    const g = testGame(); const app = fakeApp(g); const f = field(g);
    expect(app.act('auto.toggle.eco')).toBe(''); expect(g.s.auto.eco.on).toBe(true);
    expect(app.act('auto.toggle.eco')).toBe(''); expect(g.s.auto.eco.on).toBe(false);
    expect(app.act('auto.toggle.campaign')).toMatch(/Choose a campaign target/);
    expect(app.act('auto.pauseAll')).toBe(''); expect(g.s.auto.paused).toBe(true);
    expect(app.act('auto.resume')).toBe(''); expect(g.s.auto.paused).toBe(false);
    expect(app.act('auto.dashboard')).toBe(''); expect(app.menus.opened).toBe('kingdom');
    const k = soldier(g, 'knight', 0, f.x, f.y), v = villagers(g)[0];
    app.select([k.id, v.id]);
    expect(app.act('auto.assign')).toBe('');
    expect(k.auto).toBe('army'); expect(v.auto).toBe('eco');
    expect(app.act('auto.manual')).toBe('');
    expect(k.manual).toBe(true); expect(k.auto).toBeUndefined();
    app.select([k.id]);
    expect(app.act('auto.defense')).toBe('');
    expect(k.auto).toBe('def'); expect(k.postX).toBe(k.x);
  });
  it('selection and game-control shortcuts work', () => {
    const g = testGame(); const app = fakeApp(g); const f = field(g);
    const a = soldier(g, 'archer', 0, f.x, f.y), k = soldier(g, 'knight', 0, f.x + 1, f.y, 100);
    app.act('select.military'); expect(app.sel).toContain(a.id); expect(app.sel).toContain(k.id); expect(app.sel.length).toBe(3); // with the starting scout
    app.act('select.archers'); expect(app.sel).toEqual([a.id]);
    app.act('select.rank3'); expect(app.sel).toEqual([k.id]);
    app.act('select.idleVillagers'); expect(app.sel.length).toBe(5);
    app.act('game.pause'); expect(app.paused).toBe(true);
    app.act('game.faster'); expect(app.speed).toBe(2);
    app.act('game.slower'); app.act('game.slower'); expect(app.speed).toBe(0.5);
  });
});

describe('jump to the last attack', () => {
  it('is an action with a free default key that centres the camera on g.alarm', () => {
    const a = ACTION_MAP.get('cam.lastAttack')!;
    const classic = builtinProfiles()['Classic RTS'];
    expect(classic.camera.J).toBe('cam.lastAttack');
    for (const c of KEY_CTXS) if (c.id !== 'camera') expect(classic[c.id].J, c.id).toBeUndefined();
    const g = testGame();
    const app = fakeApp(g);
    let at: number[] = [];
    (app as { centerOn: (x: number, y: number) => void }).centerOn = (x: number, y: number) => { at = [x, y]; };
    expect(app.act('cam.lastAttack')).toMatch(/not been attacked/);
    g.alarm = { x: 77, y: 88, t: g.s.time, by: 1 };
    expect(a.check(asApp(app))).toBe('');
    expect(app.act('cam.lastAttack')).toBe('');
    expect(at).toEqual([77, 88]);
    expect(app.notes.at(-1)).toMatch(/Last attack by .+, just now/);
  });
});
