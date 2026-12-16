// Application shell: owns the game, camera, selection, settings and the frame loop.
import { Game } from '../core/game';
import { TICK, W, H, type Formation, type Unit, type Building } from '../core/types';
import { UNITS } from '../config/units';
import { Renderer, TILE, type Camera } from '../rendering/renderer';
import { AudioEngine } from './audio';
import { Hud } from './hud';
import { Input } from './input';
import { Menus } from './menus';
import { saveGame } from '../save/storage';
import { KeyStore } from './keybinds';
import { ACTION_MAP, builtinProfiles, groupMembers } from './actions';

export interface UISettings {
  healthBars: string; edgeScroll: boolean; showFps: boolean;
  // audio
  master: number; music: number; ambient: number; combat: number; uiVol: number; muted: boolean;
  // interface
  hudAuto: boolean; hudSize: number; miniSize: number; scale: number; compact: boolean; autoCollapse: boolean; hudOpacity: number; fullBattlefield: boolean;
  showMini: boolean; miniWhenHidden: boolean; notesCollapsed: boolean; autoIcons: boolean; batchLarge: number;
  // graphics
  gfx: string; sharp: boolean; shadows: boolean; envAnim: boolean; particles: boolean; terrainDetail: number; unitAnim: number; fogSmooth: boolean; vetFx: boolean;
}
export const GFX_PRESETS: Record<string, Partial<UISettings>> = {
  low: { sharp: false, shadows: false, envAnim: false, particles: false, terrainDetail: 0, unitAnim: 0, fogSmooth: false, vetFx: false },
  medium: { sharp: true, shadows: true, envAnim: false, particles: true, terrainDetail: 1, unitAnim: 1, fogSmooth: true, vetFx: true },
  high: { sharp: true, shadows: true, envAnim: true, particles: true, terrainDetail: 2, unitAnim: 1, fogSmooth: true, vetFx: true },
};
export const defaultUi = (): UISettings => ({
  healthBars: 'injured', edgeScroll: true, showFps: false,
  master: 0.8, music: 0.3, ambient: 0.45, combat: 0.7, uiVol: 0.6, muted: false,
  hudAuto: true, hudSize: 150, miniSize: 170, scale: 1, compact: false, autoCollapse: true, hudOpacity: 0.94, fullBattlefield: false,
  showMini: true, miniWhenHidden: true, notesCollapsed: false, autoIcons: true, batchLarge: 20,
  gfx: 'high', sharp: true, shadows: true, envAnim: true, particles: true, terrainDetail: 2, unitAnim: 1, fogSmooth: true, vetFx: true,
});

export type TargetCmd = 'move' | 'attack' | 'amove' | 'patrol' | 'guard' | 'garrison' | 'rally' | 'plant' | 'repair' | 'spawn' | 'area' | 'armyRally';
export type Mode =
  | null
  | { t: 'place'; type: string; drag: { x: number; y: number } | null }
  | { t: 'target'; cmd: TargetCmd };

const UI_KEY = 'koc-ui-settings';
const safeStorage = (): Storage | null => { try { return window.localStorage; } catch { return null; } };

export class App {
  game: Game | null = null;
  cam: Camera = { x: W / 2, y: H / 2, zoom: 1 };
  sel: number[] = [];
  speed = 1;
  paused = false;
  mode: Mode = null;
  formation: Formation = 'box';
  ui: UISettings = defaultUi();
  renderer: Renderer;
  sound = new AudioEngine();
  hud: Hud;
  input: Input;
  menus: Menus;
  keys: KeyStore;
  markers: { x: number; y: number; t: number; color: string }[] = [];
  fps = 60;
  showPaths = false;
  spawn = { type: 'knight', owner: 0, rank: 0, count: 10 };
  /** The unit type of the last training order (for "queue more of the same"). */
  lastTrain = '';
  hudHidden = false;
  /** View size in CSS pixels (the canvas may have more device pixels than this). */
  vw = 800; vh = 600; dpr = 1;
  private acc = 0;
  private last = 0;
  private frames = 0;
  private fpsAt = 0;
  private hudAt = 0;
  private idleQ = false;
  private lastGroup = { n: -1, t: 0 };
  canvas: HTMLCanvasElement;

  constructor() {
    try { Object.assign(this.ui, JSON.parse(safeStorage()?.getItem(UI_KEY) ?? '{}')); } catch { /* defaults */ }
    this.keys = new KeyStore(builtinProfiles(), safeStorage(), (id) => ACTION_MAP.has(id));
    this.canvas = document.getElementById('game') as HTMLCanvasElement;
    this.renderer = new Renderer(this.canvas, document.getElementById('mini') as HTMLCanvasElement);
    this.hud = new Hud(this);
    this.input = new Input(this);
    this.menus = new Menus(this);
    this.applyUi();
    window.addEventListener('resize', () => this.resize());
    // browsers only allow sound after the player has clicked or pressed a key
    for (const ev of ['pointerdown', 'keydown']) window.addEventListener(ev, () => this.sound.unlock(), { capture: true });
    this.menus.mainMenu();
    requestAnimationFrame((t) => this.frame(t));
  }

  /** Apply and remember the interface, graphics and audio settings. */
  applyUi() {
    const u = this.ui, st = document.documentElement.style;
    u.hudSize = Math.max(110, Math.min(240, u.hudSize)); u.miniSize = Math.max(110, Math.min(300, u.miniSize)); u.scale = Math.max(0.75, Math.min(1.5, u.scale));
    st.setProperty('--s', String(u.scale));
    st.setProperty('--hud-h', `${Math.round(this.hudHeight() * u.scale)}px`);
    st.setProperty('--mini', `${Math.round(u.miniSize * u.scale)}px`);
    st.setProperty('--hud-a', String(Math.max(0.35, Math.min(1, u.hudOpacity))));
    const cl = document.body.classList;
    cl.toggle('compact', u.compact); cl.toggle('hudhidden', this.hudHidden || u.fullBattlefield); cl.toggle('fullfield', u.fullBattlefield);
    cl.toggle('nomini', !u.showMini || ((this.hudHidden || u.fullBattlefield) && !u.miniWhenHidden)); cl.toggle('notesmin', u.notesCollapsed);
    this.sound.configure(u);
    this.renderer.configure(u);
    this.resize();
    try { safeStorage()?.setItem(UI_KEY, JSON.stringify(u)); } catch { /* private mode */ }
    this.hud?.dirty();
  }
  /** Height of the bottom panels before scaling: about a sixth of the window unless the player fixed it. */
  hudHeight() { return this.ui.hudAuto ? Math.round(Math.max(128, Math.min(190, window.innerHeight * 0.16))) : this.ui.hudSize; }
  resize() {
    this.vw = window.innerWidth; this.vh = window.innerHeight;
    document.documentElement.style.setProperty('--hud-h', `${Math.round(this.hudHeight() * this.ui.scale)}px`);
    this.dpr = this.ui.sharp ? Math.min(2, window.devicePixelRatio || 1) : 1;
    this.canvas.width = Math.round(this.vw * this.dpr); this.canvas.height = Math.round(this.vh * this.dpr);
    this.canvas.style.width = this.vw + 'px'; this.canvas.style.height = this.vh + 'px';
    this.renderer.setView(this.vw, this.vh, this.dpr);
  }
  toggleHud() { this.hudHidden = !this.hudHidden; this.applyUi(); }

  startGame(g: Game) {
    this.game = g;
    this.renderer.reset();
    this.sel = []; this.mode = null; this.paused = false; this.speed = 1; this.acc = 0; this.lastTrain = '';
    const p = g.human;
    const tc = g.s.buildings.find((b) => b.owner === 0);
    this.cam = { x: p.startX, y: p.startY, zoom: 1 };
    document.body.classList.add('ingame');
    this.hud.reset();
    this.menus.close();
    if (tc) this.centerOn(tc.x + tc.w / 2, tc.y + tc.h / 2);
    this.sound.startGame();
    (window as unknown as { __game: Game }).__game = g;
  }
  quit() { this.game = null; document.body.classList.remove('ingame'); this.menus.mainMenu(); }

  // ---- selection helpers ----
  select(ids: number[]) { this.sel = ids; this.mode = null; this.hud.dirty(); }
  selUnits(): Unit[] { const g = this.game; return g ? this.sel.map((id) => g.units.get(id)).filter((u): u is Unit => !!u && !u.dead && !u.inside) : []; }
  myUnits(): Unit[] { return this.selUnits().filter((u) => u.owner === 0); }
  /** The single selected building of any owner (for inspection). */
  selBuilding(): Building | null { const g = this.game; if (!g || !this.sel.length) return null; const b = g.buildings.get(this.sel[0]); return b ?? null; }
  /** Every selected building that belongs to the player. */
  selBuildings(): Building[] { const g = this.game; if (!g) return []; const out: Building[] = []; for (const id of this.sel) { const b = g.buildings.get(id); if (b && b.owner === 0 && !b.dead) out.push(b); } return out; }
  recallGroup(n: number, add: boolean) {
    const g = this.game;
    if (!g) return;
    const ids = groupMembers(g, n);
    if (!ids.length) { this.note(`Control group ${n} is empty.`, 'info'); return; }
    const now = performance.now();
    if (!add && this.lastGroup.n === n && now - this.lastGroup.t < 400) { const u = g.units.get(ids[0]), b = g.buildings.get(ids[0]); if (u) this.centerOn(u.x, u.y); else if (b) this.centerOn(b.x + b.w / 2, b.y + b.h / 2); }
    this.lastGroup = { n, t: now };
    this.select(add ? [...new Set([...this.sel, ...ids])] : ids);
  }

  // ---- camera ----
  /** Screen space covered by the top bar and the bottom HUD, in CSS pixels. */
  insets() {
    const s = this.ui.scale;
    const hidden = this.hudHidden || this.ui.fullBattlefield;
    return { top: this.ui.fullBattlefield ? 0 : 30 * s, bottom: hidden ? 0 : this.hudHeight() * s + 8 };
  }
  /** Centre the visible battlefield (the part not covered by the HUD) on a world position. */
  centerOn(x: number, y: number) {
    const i = this.insets();
    this.cam.x = x; this.cam.y = y + (i.bottom - i.top) / 2 / (TILE * this.cam.zoom);
    this.clampCam();
  }
  clampCam() { this.cam.x = Math.max(0, Math.min(W, this.cam.x)); this.cam.y = Math.max(0, Math.min(H + 6, this.cam.y)); }
  toWorld(sx: number, sy: number) { const ts = TILE * this.cam.zoom; return { x: this.cam.x + (sx - this.vw / 2) / ts, y: this.cam.y + (sy - this.vh / 2) / ts }; }
  toScreen(x: number, y: number) { const ts = TILE * this.cam.zoom; return { x: (x - this.cam.x) * ts + this.vw / 2, y: (y - this.cam.y) * ts + this.vh / 2 }; }
  zoomBy(f: number, sx = this.vw / 2, sy = this.vh / 2) {
    const before = this.toWorld(sx, sy);
    this.cam.zoom = Math.max(0.45, Math.min(2.2, this.cam.zoom * f));
    const after = this.toWorld(sx, sy);
    this.cam.x += before.x - after.x; this.cam.y += before.y - after.y; this.clampCam();
  }
  marker(x: number, y: number, color = '#7dff8a') { this.markers.push({ x, y, t: performance.now() / 1000, color }); if (this.markers.length > 12) this.markers.shift(); }
  setSpeed(v: number) { this.speed = v; this.paused = false; this.hud.dirty(); }
  togglePause() { this.paused = !this.paused; this.hud.dirty(); }
  setMode(m: Mode) { this.mode = m; this.hud.dirty(); }
  note(msg: string, kind = 'info', x?: number, y?: number) { this.hud.note(msg, kind, x, y); }

  /** Run a registered action (button or shortcut). Unavailable actions explain themselves. */
  act(id: string, n = 1): boolean {
    const a = ACTION_MAP.get(id);
    if (!a) return false;
    const why = a.check(this);
    if (why) { this.note(why, 'bad'); this.sound.ui('error'); return false; }
    a.run(this, n);
    this.hud.dirty();
    return true;
  }
  quickSave() {
    const g = this.game;
    if (!g) return;
    void saveGame(g, 'Quick save').then(() => this.note('Quick save written.', 'good')).catch((e) => this.note('Quick save failed: ' + e, 'bad'));
  }

  private frame(t: number) {
    requestAnimationFrame((n) => this.frame(n));
    const now = t / 1000;
    const dt = Math.min(0.1, now - this.last || 0.016);
    this.last = now;
    this.frames++;
    if (now - this.fpsAt >= 0.5) { this.fps = Math.round(this.frames / (now - this.fpsAt)); this.frames = 0; this.fpsAt = now; }
    const g = this.game;
    if (!g) { this.sound.update(null, this, dt); return; }
    const running = !this.paused && !this.menus.blocking;
    if (running) {
      this.acc += dt * this.speed;
      let n = 0;
      while (this.acc >= TICK && n < 10) { g.tick(); this.acc -= TICK; n++; }
      if (n === 10) this.acc = 0; // the machine cannot keep up: slow the game rather than spiral
    }
    this.drain(g, now);
    this.input.update(dt);
    // drop dead selections
    if (this.sel.length) { const before = this.sel.length; this.sel = this.sel.filter((id) => { const u = g.units.get(id); if (u) return !u.dead && !u.inside; return g.buildings.has(id) || g.nodes.has(id); }); if (before !== this.sel.length) this.hud.dirty(); }
    const alpha = running ? Math.min(1, this.acc / TICK) : 1;
    const bs = this.selBuildings();
    const A = g.s.auto;
    this.renderer.draw(g, this.cam, alpha, {
      selected: new Set(this.sel), healthBars: this.ui.healthBars, box: this.input.box(), ghost: this.input.ghosts(), showPaths: this.showPaths,
      hover: this.input.hover, markers: this.markers, realTime: now, animate: running,
      rallies: bs.filter((b) => b.rallyX >= 0).slice(0, 12).map((b) => ({ x: b.rallyX, y: b.rallyY, bx: b.x + b.w / 2, by: b.y + b.h / 2 })),
      areas: this.menus.kind === 'kingdom' || this.mode?.t === 'target' && this.mode.cmd === 'area' || this.myUnits().some((u) => u.auto === 'def') ? A.defense.areas : [],
      armyRally: A.army.rally && (this.menus.kind === 'kingdom' || this.mode?.t === 'target' && this.mode.cmd === 'armyRally') ? A.army.rally : null,
      posts: this.myUnits().filter((u) => u.auto === 'def' && u.postX !== undefined).slice(0, 60).map((u) => ({ x: u.postX!, y: u.postY! })),
      autoIcons: this.ui.autoIcons,
    });
    if (!this.idleQ && typeof requestIdleCallback === 'function') {
      // terrain just off screen is painted in the browser's spare time
      this.idleQ = true;
      requestIdleCallback((d) => { this.idleQ = false; if (this.game) this.renderer.paintAhead(this.game, () => d.timeRemaining()); });
    }
    if (this.frames % 5 === 0 && this.ui.showMini) this.renderer.drawMinimap(g, this.cam, now);
    if (now - this.hudAt > 0.2) { this.hudAt = now; this.hud.update(); }
    this.sound.update(g, this, dt);
  }

  /** Turn simulation events into notifications, sounds, effects and dialogs. */
  private drain(g: Game, now: number) {
    if (!g.events.length) return;
    const ev = g.events.splice(0);
    const ts = TILE * this.cam.zoom;
    const span = Math.max(this.vw, this.vh) / ts;
    for (const e of ev) {
      switch (e.t) {
        case 'note': this.hud.note(e.msg, e.kind, e.x, e.y, e); break;
        case 'sfx': {
          const global = e.x === 0 && e.y === 0;
          const d = global ? 0 : Math.hypot(e.x - this.cam.x, e.y - this.cam.y) / span;
          this.sound.world(e.name, Math.max(0, d - 0.4) * 1.4, global ? 0 : Math.max(-1, Math.min(1, ((e.x - this.cam.x) * ts) / (this.vw / 2))));
          if (e.name === 'hit' && d < 0.6) this.renderer.spark(e.x, e.y);
          break;
        }
        case 'fx': this.renderer.addEvent(e, now, g); break;
        case 'alert': {
          const fresh = !this.renderer.alerts.some((a) => now - a.t < 8 && Math.hypot(a.x - e.x, a.y - e.y) < 14);
          this.renderer.addEvent(e, now, g);
          if (fresh && Math.hypot(e.x - this.cam.x, e.y - this.cam.y) > span * 0.5) { this.hud.note('We are under attack!', 'bad', e.x, e.y); this.sound.world('alert', 0, 0); }
          break;
        }
        case 'dialog': this.menus.offer(e.kind, e.from); break;
        case 'gameover': this.menus.gameOver(e.won); break;
        case 'autosave': void saveGame(g, 'Autosave').then(() => this.hud.note('Game autosaved.', 'info')).catch(() => {}); break;
      }
    }
  }
}
