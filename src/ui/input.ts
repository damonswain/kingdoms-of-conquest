// Mouse and keyboard: selection, context orders, building placement and the camera.
// Keyboard shortcuts are not hardcoded here: a key press is turned into a combination,
// looked up in the active shortcut profile for the current selection context, and run
// through the action registry (actions.ts).
import type { App, TargetCmd } from './app';
import { W, H, type Unit, type Building } from '../core/types';
import { TILE } from '../rendering/renderer';
import { btop } from '../rendering/buildingArt';
import { UNITS } from '../config/units';
import { BUILDINGS } from '../config/buildings';
import { canPlace, spawnUnit } from '../entities/factory';
import { isStronghold, buildingMaxHp } from '../entities/stats';
import * as cmd from '../core/commands';
import type { ClickTarget } from '../core/commands';
import { comboOf, lookup } from './keybinds';
import { activeContexts } from './actions';

export class Input {
  mx = 0; my = 0; mouseIn = false;
  hover = 0;
  private down: { x: number; y: number; btn: number } | null = null;
  private dragging = false;
  private keys = new Set<string>();
  private lastClick = { t: 0, id: 0 };
  private pan: { x: number; y: number } | null = null;
  private overUi = false;
  /** Set by the shortcut editor while it waits for a key press. */
  capture: ((combo: string) => void) | null = null;

  constructor(private app: App) {
    const c = app.canvas;
    c.addEventListener('mousedown', (e) => this.onDown(e));
    window.addEventListener('mouseup', (e) => this.onUp(e));
    document.documentElement.addEventListener('mouseleave', () => { this.mouseIn = false; });
    window.addEventListener('mousemove', (e) => { this.mouseIn = true; this.mx = e.clientX; this.my = e.clientY; this.overUi = e.target !== c; if (this.pan) this.doPan(e); });
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    c.addEventListener('wheel', (e) => { e.preventDefault(); app.zoomBy(e.deltaY < 0 ? 1.12 : 1 / 1.12, e.clientX, e.clientY); }, { passive: false });
    window.addEventListener('keydown', (e) => this.onKey(e));
    window.addEventListener('keyup', (e) => this.keys.delete(e.key.toLowerCase()));
    window.addEventListener('blur', () => { this.keys.clear(); this.down = null; this.pan = null; });
    const mini = document.getElementById('mini') as HTMLCanvasElement;
    let md = false;
    const go = (e: MouseEvent) => {
      const r = mini.getBoundingClientRect();
      const x = ((e.clientX - r.left) / r.width) * W, y = ((e.clientY - r.top) / r.height) * H;
      if (e.button === 2 || e.buttons === 2) { const g = app.game; const ids = app.myUnits().map((u) => u.id); if (g && ids.length) { cmd.orderMove(g, ids, x, y, e.shiftKey, false, app.formation); app.sound.ui('order'); } }
      else app.centerOn(x, y);
    };
    mini.addEventListener('mousedown', (e) => { md = e.button === 0; go(e); });
    mini.addEventListener('mousemove', (e) => { if (md && e.buttons === 1) go(e); });
    mini.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('mouseup', () => { md = false; });
  }

  private doPan(e: MouseEvent) {
    const a = this.app, ts = TILE * a.cam.zoom;
    a.cam.x -= (e.clientX - this.pan!.x) / ts; a.cam.y -= (e.clientY - this.pan!.y) / ts; a.clampCam();
    this.pan = { x: e.clientX, y: e.clientY };
  }

  /** Camera scrolling (arrow keys and screen edges). */
  update(dt: number) {
    const a = this.app;
    if (!a.game || a.menus.blocking) return;
    let dx = 0, dy = 0;
    if (this.keys.has('arrowleft')) dx--; if (this.keys.has('arrowright')) dx++;
    if (this.keys.has('arrowup')) dy--; if (this.keys.has('arrowdown')) dy++;
    if (a.ui.edgeScroll && this.mouseIn && document.hasFocus() && !this.pan) {
      const m = 4;
      if (this.mx <= m) dx--; else if (this.mx >= a.vw - m) dx++;
      if (this.my <= m) dy--; else if (this.my >= a.vh - m) dy++;
    }
    if (dx || dy) { const sp = (26 / a.cam.zoom) * dt; a.cam.x += dx * sp; a.cam.y += dy * sp; a.clampCam(); }
    // hover highlight
    if (!this.overUi && !this.dragging) { const w = a.toWorld(this.mx, this.my); const t = this.pick(w.x, w.y); this.hover = t.unit?.id ?? 0; } else this.hover = 0;
  }

  box() {
    if (!this.down || !this.dragging || this.down.btn !== 0 || this.app.mode) return null;
    return { x0: Math.min(this.down.x, this.mx), y0: Math.min(this.down.y, this.my), x1: Math.max(this.down.x, this.mx), y1: Math.max(this.down.y, this.my) };
  }

  /** What is under a world position (only things the player can currently see). */
  pick(wx: number, wy: number): ClickTarget {
    const g = this.app.game!;
    if (wx < 0 || wy < 0 || wx >= W || wy >= H) return {};
    let best: Unit | undefined, bd = 1e9;
    g.forNear(wx, wy, 1.6, (u) => {
      const dx = Math.abs(u.x - wx), dy = wy - u.y;
      if (dx > 0.5 || dy < -1.05 || dy > 0.35) return;
      if (u.owner !== 0 && !g.visible[(u.y | 0) * W + (u.x | 0)]) return;
      const d = dx * dx + (dy + 0.4) ** 2;
      if (d < bd) { bd = d; best = u; }
    });
    if (best) return { unit: best };
    const i = (wy | 0) * W + (wx | 0);
    const b = g.buildings.get(g.tileB[i]);
    if (b && (b.owner === 0 || b.seen & 1)) return { building: b };
    // the upper part of a tall building (keep, towers, roofs) stands over the tiles behind it
    for (let k = 1; k <= 4; k++) {
      const ty = (wy | 0) + k;
      if (ty >= H) break;
      const t = g.buildings.get(g.tileB[ty * W + (wx | 0)]);
      if (!t || t.y !== ty || BUILDINGS[t.type].walkable || BUILDINGS[t.type].wall || !(t.owner === 0 || t.seen & 1)) continue;
      if (t.y - wy < (btop(t.type) / 32) * 0.85) return { building: t };
    }
    if (!g.s.explored[i]) return {};
    const n = g.nodes.get(g.tileNode[i]);
    if (n) return { node: n };
    if (g.s.treeKind[i] === 1) return { tree: { x: wx | 0, y: wy | 0 } };
    return {};
  }

  /** Placement previews (green = valid, red = invalid). */
  ghosts(): { type: string; x: number; y: number; ok: boolean }[] {
    const a = this.app, g = a.game, m = a.mode;
    if (!g || !m || m.t !== 'place' || this.overUi) return [];
    const cfg = BUILDINGS[m.type];
    const w = a.toWorld(this.mx, this.my);
    const tx = Math.floor(w.x - cfg.w / 2 + 0.5), ty = Math.floor(w.y - cfg.h / 2 + 0.5);
    if (cfg.wall && m.drag) return wallLine(m.drag.x, m.drag.y, tx, ty).map(([x, y]) => ({ type: m.type, x, y, ok: canPlace(g, m.type, x, y, 0, true) }));
    return [{ type: m.type, x: tx, y: ty, ok: canPlace(g, m.type, tx, ty, 0, true) && g.canAfford(g.human, cfg.cost) }];
  }

  private onDown(e: MouseEvent) {
    const a = this.app, g = a.game;
    a.sound.unlock();
    if (!g || a.menus.blocking) return;
    this.mx = e.clientX; this.my = e.clientY; this.overUi = false;
    if (e.button === 1) { this.pan = { x: e.clientX, y: e.clientY }; e.preventDefault(); return; }
    this.down = { x: e.clientX, y: e.clientY, btn: e.button }; this.dragging = false;
    const m = a.mode;
    if (e.button === 0 && m?.t === 'place' && BUILDINGS[m.type].wall) {
      const gh = this.ghosts()[0];
      if (gh) m.drag = { x: gh.x, y: gh.y };
    }
  }

  private onUp(e: MouseEvent) {
    const a = this.app, g = a.game;
    if (e.button === 1) { this.pan = null; return; }
    const d = this.down;
    this.down = null;
    if (!g || !d || a.menus.blocking) return;
    const wasDrag = this.dragging;
    this.dragging = false;
    const w = a.toWorld(e.clientX, e.clientY);
    if (d.btn === 2) { this.rightClick(w.x, w.y, e.shiftKey); return; }
    if (d.btn !== 0) return;
    const m = a.mode;
    if (m?.t === 'place') { this.place(e.shiftKey); return; }
    if (m?.t === 'target') { this.targeted(m.cmd, w.x, w.y, e.shiftKey); return; }
    if (wasDrag) {
      const x0 = Math.min(d.x, e.clientX), x1 = Math.max(d.x, e.clientX), y0 = Math.min(d.y, e.clientY), y1 = Math.max(d.y, e.clientY);
      const ids: number[] = [];
      for (const u of g.s.units) {
        if (u.owner !== 0 || u.dead || u.inside) continue;
        const s = a.toScreen(u.x, u.y - 0.35);
        if (s.x >= x0 && s.x <= x1 && s.y >= y0 && s.y <= y1) ids.push(u.id);
      }
      // soldiers take priority over villagers in a mixed box
      const mil = ids.filter((id) => UNITS[g.units.get(id)!.type].military);
      let pickIds = mil.length && mil.length < ids.length ? mil : ids;
      if (!pickIds.length) {
        // no units in the box: buildings of one kind (the kind nearest to where the drag began)
        const inBox = g.s.buildings.filter((b) => { if (b.owner !== 0 || BUILDINGS[b.type].wall) return false; const s = a.toScreen(b.x + b.w / 2, b.y + b.h / 2); return s.x >= x0 && s.x <= x1 && s.y >= y0 && s.y <= y1; });
        if (inBox.length) {
          const first = inBox.slice().sort((p, q) => { const sp = a.toScreen(p.x, p.y), sq = a.toScreen(q.x, q.y); return Math.hypot(sp.x - d.x, sp.y - d.y) - Math.hypot(sq.x - d.x, sq.y - d.y); })[0];
          pickIds = inBox.filter((b) => b.type === first.type).map((b) => b.id);
        }
      }
      if (pickIds.length) { a.select(e.shiftKey ? [...new Set([...a.sel, ...pickIds])] : pickIds); a.sound.ui('select'); }
      return;
    }
    const t = this.pick(w.x, w.y);
    const id = t.unit?.id ?? t.building?.id ?? t.node?.id ?? 0;
    const now = performance.now();
    const dbl = now - this.lastClick.t < 350 && this.lastClick.id === id;
    const onScreen = (x: number, y: number) => { const s = a.toScreen(x, y); return s.x >= 0 && s.y >= 0 && s.x <= a.vw && s.y <= a.vh; };
    if (t.unit && t.unit.owner === 0 && dbl) {
      // double click: every unit of this type on screen
      const type = t.unit.type;
      a.select(g.s.units.filter((u) => u.owner === 0 && u.type === type && !u.inside && !u.dead && onScreen(u.x, u.y)).map((u) => u.id));
    } else if (t.building && t.building.owner === 0 && dbl) {
      const type = t.building.type;
      a.select(g.s.buildings.filter((b) => b.owner === 0 && b.type === type && onScreen(b.x + b.w / 2, b.y + b.h / 2)).map((b) => b.id));
    } else if (e.shiftKey && t.unit && t.unit.owner === 0) {
      a.select(a.sel.includes(id) ? a.sel.filter((x) => x !== id) : [...a.sel.filter((x) => g.units.has(x)), id]);
    } else if (e.shiftKey && t.building && t.building.owner === 0 && a.selBuildings().length && a.selBuildings()[0].type === t.building.type) {
      // shift-click adds buildings of the same kind, so they can share orders
      a.select(a.sel.includes(id) ? a.sel.filter((x) => x !== id) : [...a.sel, id]);
    } else a.select(id ? [id] : []);
    if (id) a.sound.ui('select');
    this.lastClick = { t: now, id };
  }

  private setRally(wx: number, wy: number) {
    const a = this.app, g = a.game!;
    const bs = a.selBuildings().filter((b) => BUILDINGS[b.type].trains || isStronghold(b.type));
    for (const b of bs) cmd.setRally(g, b, wx, wy);
    if (bs.length) { a.marker(wx, wy, '#ffffff'); a.sound.ui('order'); }
    return bs.length > 0;
  }

  private rightClick(wx: number, wy: number, shift: boolean) {
    const a = this.app, g = a.game!;
    if (a.mode) { a.setMode(null); return; }
    const us = a.myUnits();
    if (us.length) {
      const t = this.pick(wx, wy);
      const label = cmd.smartOrder(g, us.map((u) => u.id), wx, wy, t, shift, a.formation);
      a.marker(wx, wy, label === 'attack' ? '#ff5a4a' : label === 'gather' || label === 'build' ? '#f2c531' : label === 'garrison' || label === 'heal' ? '#6ab8ff' : '#7dff8a');
      a.sound.ui('order');
      return;
    }
    this.setRally(wx, wy);
  }

  private targeted(c: TargetCmd, wx: number, wy: number, shift: boolean) {
    const a = this.app, g = a.game!;
    const ids = a.myUnits().map((u) => u.id);
    const t = this.pick(wx, wy);
    let keep = false;
    switch (c) {
      case 'move': cmd.orderMove(g, ids, wx, wy, shift, false, a.formation); a.marker(wx, wy); break;
      case 'attack': {
        const tgt = t.unit && t.unit.owner !== 0 ? t.unit : t.building && t.building.owner !== 0 ? t.building : null;
        if (tgt) cmd.orderAttack(g, ids, tgt.id, shift); else cmd.orderMove(g, ids, wx, wy, shift, true, a.formation);
        a.marker(wx, wy, '#ff5a4a');
        break;
      }
      case 'amove': cmd.orderMove(g, ids, wx, wy, shift, true, a.formation); a.marker(wx, wy, '#ff5a4a'); break;
      case 'patrol': cmd.orderPatrol(g, ids, wx, wy); a.marker(wx, wy, '#6ab8ff'); break;
      case 'guard': { const id = t.unit?.id ?? t.building?.id; if (id) { cmd.orderGuard(g, ids, id); a.marker(wx, wy, '#6ab8ff'); } else { a.note('Choose a unit or building to guard.', 'bad'); keep = true; } break; }
      case 'garrison': if (t.building && isStronghold(t.building.type)) { cmd.orderGarrison(g, ids, t.building, shift); a.marker(wx, wy, '#6ab8ff'); } else { a.note('Choose a Castle, Fortress, Town Center or Watchtower.', 'bad'); keep = true; } break;
      case 'repair': {
        const b = t.building;
        if (b && b.owner === 0 && (b.progress < 1 || b.hp < buildingMaxHp(g, b) - 0.5)) { cmd.orderRepair(g, ids, b, shift); a.marker(wx, wy, '#f2c531'); }
        else { a.note(b && b.owner === 0 ? 'That building is not damaged.' : 'Choose one of your damaged buildings.', 'bad'); keep = true; }
        break;
      }
      case 'rally': this.setRally(wx, wy); break;
      case 'plant': if (!cmd.orderPlant(g, ids, wx | 0, wy | 0, true)) a.note('Trees can only be planted on open grass.', 'bad'); else a.marker(wx, wy, '#7dff8a'); keep = true; break;
      case 'area': g.s.auto.defense.areas.push({ x: Math.round(wx), y: Math.round(wy), r: 10 }); a.marker(wx, wy, '#6ab8ff'); a.note('Protected area added.', 'good'); a.setMode(null); a.menus.kingdom(); return;
      case 'armyRally': { const f = g.nearestFree(wx, wy, 0, 6); if (f) { g.s.auto.army.rally = { x: f.x, y: f.y }; a.marker(f.x, f.y, '#ffffff'); a.note('Army rally point set.', 'good'); } a.setMode(null); a.menus.kingdom(); return; }
      case 'spawn': {
        const sp = a.spawn;
        const kills = [0, ...g.s.settings.veteran.thresholds][sp.rank];
        for (let i = 0; i < sp.count; i++) {
          const f = g.nearestFree(wx + (Math.random() - 0.5) * Math.sqrt(sp.count), wy + (Math.random() - 0.5) * Math.sqrt(sp.count), sp.owner, 8);
          if (f) spawnUnit(g, sp.type, UNITS[sp.type].cls === 'animal' ? -1 : sp.owner, f.x, f.y, kills);
        }
        g.rebuildGrid(); keep = true; break;
      }
    }
    if (!keep) a.setMode(null);
    a.sound.ui('order');
  }

  private place(shift: boolean) {
    const a = this.app, g = a.game!, m = a.mode;
    if (!m || m.t !== 'place') return;
    const gh = this.ghosts();
    const builders = a.myUnits().filter((u) => u.type === 'villager').map((u) => u.id);
    let placed = 0, err = '';
    gh.forEach((t, i) => {
      const r = cmd.placeBuilding(g, 0, m.type, t.x, t.y, builders, shift || i > 0 || placed > 0);
      if (typeof r === 'string') err = r; else placed++;
    });
    m.drag = null;
    if (!placed) { a.note(err || 'Cannot build there.', 'bad'); a.sound.ui('error'); return; }
    a.sound.ui('place');
    if (!shift && !BUILDINGS[m.type].wall) a.setMode(null);
  }

  // ------------------------------------------------------------------ keyboard
  private onKey(e: KeyboardEvent) {
    const a = this.app, g = a.game;
    a.sound.unlock();
    // the shortcut editor is listening for the next key
    if (this.capture) {
      e.preventDefault(); e.stopPropagation();
      if (e.key === 'Escape') { const c = this.capture; this.capture = null; c(''); return; }
      if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return;
      const combo = comboOf(e);
      if (combo) { const c = this.capture; this.capture = null; c(combo); }
      return;
    }
    const el = e.target as HTMLElement;
    // never steal keys while the player is typing (names, numbers, search boxes)
    if (el && (el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) { if (e.key === 'Escape') el.blur(); return; }
    const k = e.key.toLowerCase();
    if (k.startsWith('arrow')) { this.keys.add(k); e.preventDefault(); return; }
    if (!g) return;
    if (k === 'escape') { if (a.menus.isOpen) a.menus.close(); else if (a.mode) a.setMode(null); else if (a.sel.length) a.select([]); else a.menus.pauseMenu(); return; }
    if (a.menus.blocking) return;
    const combo = comboOf(e);
    if (!combo) return;
    const hit = lookup(a.keys.binds(), activeContexts(a), combo);
    if (!hit) return;
    // a handled shortcut must not also trigger the browser's own (page search, scrolling, ...)
    e.preventDefault();
    if (e.repeat && !/^(cam\.zoom|game\.(faster|slower))/.test(hit.id)) return;
    a.act(hit.id);
  }

  /** Called on mouse movement to detect drags. */
  trackDrag() {
    if (this.down && !this.dragging && Math.hypot(this.mx - this.down.x, this.my - this.down.y) > 6) this.dragging = true;
  }
}

/** 4-connected line of tiles between two points (no diagonal gaps for walls). */
export function wallLine(x0: number, y0: number, x1: number, y1: number): [number, number][] {
  const out: [number, number][] = [[x0, y0]];
  let x = x0, y = y0;
  const dx = Math.abs(x1 - x0), dy = Math.abs(y1 - y0), sx = x1 > x0 ? 1 : -1, sy = y1 > y0 ? 1 : -1;
  let err = dx - dy;
  let guard = 0;
  while ((x !== x1 || y !== y1) && guard++ < 400) {
    const e2 = err * 2;
    if (e2 > -dy && x !== x1) { err -= dy; x += sx; } else if (y !== y1) { err += dx; y += sy; } else { x += sx; }
    out.push([x, y]);
  }
  return out;
}

export type { Building };
