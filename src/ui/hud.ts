// In-game HUD: compact top bar, context-sensitive selection and command panels with tabs,
// the automation indicator, collapsible messages and tooltips. Command buttons are thin
// views of the action registry (actions.ts): they show the action's name, its current
// shortcut and why it is unavailable, and clicking one runs the same code as the hotkey.
import type { App } from './app';
import type { Game } from '../core/game';
import { RES, type Unit, type Building, type Cost } from '../core/types';
import { UNITS } from '../config/units';
import { BUILDINGS, STRONGHOLDS } from '../config/buildings';
import { TECHS, AGES, AGE_NAMES } from '../config/technologies';
import { RANK_NAMES, RANK_COLORS } from '../config/veterans';
import { CIVS } from '../config/civilizations';
import { ECONOMY } from '../config/economy';
import { REGEN } from '../config/regen';
import { unitStats, buildingMaxHp, garrisonCapacity, healRate, isStronghold } from '../entities/stats';
import { killsToNext } from '../combat/veterans';
import { unitPortrait, buildingSprite, iconDataUrl } from '../rendering/sprites';
import { trainProblem, techProblem, techCost, trainTime } from '../systems/buildings';
import { releaseUnit, healEta } from '../healing/garrison';
import { volleyInfo, garrisonVillagers } from '../combat/volley';
import { wantsRetreat } from '../healing/retreat';
import { counterMult } from '../combat/combat';
import * as cmd from '../core/commands';
import { AUTO_SYS, SYS_NAMES, isOn, unitMode } from '../automation/index';
import { ACTION_MAP, activeContexts } from './actions';
import { keysFor, comboLabel } from './keybinds';
import { NoteGroups } from './notes';

interface Btn { id: string; label: string; img?: string; glyph?: string; tip: string; why?: string; active?: boolean; tab: string; batch?: boolean; badge?: string; run?: () => void }

const $ = (id: string) => document.getElementById(id)!;
export const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
export const fmtTime = (t: number) => { const s = Math.floor(t); const h = Math.floor(s / 3600); return (h ? h + ':' + String(Math.floor((s % 3600) / 60)).padStart(2, '0') : Math.floor(s / 60)) + ':' + String(s % 60).padStart(2, '0'); };
const urlCache = new Map<string, string>();
export function unitIcon(type: string, color: string, rank = 0): string {
  const k = `u${type}${color}${rank}`;
  let u = urlCache.get(k);
  if (!u) { u = unitPortrait(type, color, rank).toDataURL(); urlCache.set(k, u); }
  return u;
}
export function buildingIcon(type: string, civ: string, color: string, age = 2): string {
  const k = `b${type}${civ}${color}${age}`;
  let u = urlCache.get(k);
  if (!u) { u = buildingSprite(type, civ, color, 0, '', age).toDataURL(); urlCache.set(k, u); }
  return u;
}
export function costHtml(c: Cost, g?: Game): string {
  const parts: string[] = [];
  for (const r of RES) { const v = c[r]; if (!v) continue; const lack = g && g.human.res[r] < v; parts.push(`<span class="c-${r}${lack ? ' lack' : ''}">${v} ${r}</span>`); }
  return parts.join(' &nbsp;') || 'Free';
}
const pct = (v: number) => `${v > 1 ? '+' : ''}${Math.round((v - 1) * 100)}%`;
/** Civilization bonuses that apply to one unit type, for tooltips. */
function civNotes(civId: string, type: string): string {
  const civ = CIVS[civId], c = UNITS[type];
  const out: string[] = [];
  const get = (m: Record<string, number>) => m[type] ?? m[c.cls];
  if (get(civ.hpMult)) out.push(`${pct(get(civ.hpMult))} health`);
  if (get(civ.attackMult)) out.push(`${pct(get(civ.attackMult))} damage`);
  if (get(civ.rangeMult) && c.range > 0) out.push(`${pct(get(civ.rangeMult))} range`);
  if (get(civ.trainSpeed)) out.push(`trains ${pct(get(civ.trainSpeed))} faster`);
  if (c.unique === civId) out.push('unique unit');
  return out.length ? `<br><span class="good">${civ.name}: ${out.join(', ')}</span>` : '';
}
const TABS: Record<string, string> = { '': 'Orders', stance: 'Stance', eco: 'Economy', mil: 'Military', def: 'Defences', adv: 'Advisors', train: 'Train', research: 'Research', bld: 'Building' };
/** Short button captions (the full action name is in the tooltip). */
const SHORT: Record<string, string> = {
  'cmd.amove': 'Attack-move', 'cmd.stop': 'Stop', 'cmd.attack': 'Attack', 'cmd.hold': 'Hold', 'cmd.patrol': 'Patrol', 'cmd.guard': 'Guard', 'cmd.retreat': 'Retreat', 'cmd.garrison': 'Garrison', 'cmd.repair': 'Repair', 'cmd.plant': 'Plant tree',
  'stance.aggressive': 'Aggressive', 'stance.defensive': 'Defensive', 'stance.stand': 'Stand', 'stance.passive': 'Passive', 'formation.line': 'Line', 'formation.box': 'Box', 'formation.column': 'Column', 'formation.spread': 'Spread',
  'auto.assign': 'To advisors', 'auto.army': 'To army', 'auto.defense': 'To defense', 'auto.eco': 'To economy', 'auto.manual': 'Manual', 'auto.clear': 'Unassign', 'auto.resumeUnits': 'Hand back',
};
const MODE_HINT: Record<string, string> = {
  move: 'Move: click a destination', attack: 'Attack: click an enemy (or the ground to attack-move)', amove: 'Attack-move: click a destination', patrol: 'Patrol: click the other end of the route',
  guard: 'Guard: click a unit or building', garrison: 'Garrison: click a stronghold', rally: 'Rally point: click the map, a resource or a stronghold', plant: 'Plant trees: click open grass (right-click to finish)',
  repair: 'Repair: click a damaged building', spawn: 'Developer: click to spawn units (right-click to stop)', area: 'Protected area: click the centre of the area to defend', armyRally: 'Army rally point: click where new soldiers should gather',
};

export class Hud {
  private btns: Btn[] = [];
  private shown: Btn[] = [];
  private tab = '';
  private tabKind = '';
  private cmdSig = '';
  private infoSig = '';
  private autoSig = '';
  private force = true;
  private recent: { msg: string; t: number }[] = [];
  private groups = new NoteGroups();
  private fades = new Map<HTMLElement, number>();
  /** Everything that was announced this game (newest last), for the message log. */
  log: { msg: string; kind: string; time: number; x?: number; y?: number }[] = [];
  private tip: HTMLElement;

  constructor(private app: App) {
    const icons = ['food', 'wood', 'gold', 'stone'].map((r) => `<div class="res" data-tip="<b>${r[0].toUpperCase() + r.slice(1)}</b>"><img src="${iconDataUrl(r)}"><b id="r-${r}">0</b></div>`).join('');
    $('top').innerHTML = `${icons}
      <div class="res" id="popbox" data-tip="<b>Population</b><br>There is no population limit."><img src="${iconDataUrl('pop')}"><b id="pop">0</b><span id="popsplit"></span></div>
      <button id="idle" data-tipact="cycle.idleVillager" data-tip="<b>Idle villagers</b><br>Click to cycle through them; Shift-click selects them all."></button>
      <div class="ranks" data-tip="<b>Your soldiers by rank</b><br>Standard / Bronze / Silver / Gold<br>Click a number to select that rank."><span class="rk" data-rank="0" style="color:${RANK_COLORS[0]}">0</span><span class="rk" data-rank="1" style="color:${RANK_COLORS[1]}">0</span><span class="rk" data-rank="2" style="color:${RANK_COLORS[2]}">0</span><span class="rk" data-rank="3" style="color:${RANK_COLORS[3]}">0</span></div>
      <div id="autoind" data-act="auto.dashboard"></div>
      <div class="spacer"></div>
      <div id="civ"></div><div id="age"></div><div id="clock"></div>
      <div class="speed">${[0.5, 1, 2, 3, 5].map((v) => `<button data-speed="${v}">${v}×</button>`).join('')}<button id="pause" data-tipact="game.pause" data-tip="Pause / resume. You can still give orders while paused.">❚❚</button></div>
      <div class="menus"><button data-act="auto.dashboard" data-tipact="auto.dashboard" data-tip="<b>Kingdom management</b><br>Delegate the economy, army production, campaigns, defense and research to your advisors."><i>♛</i><span>Kingdom</span></button><button data-act="menu.diplomacy" data-tipact="menu.diplomacy" data-tip="Diplomacy"><i>⚖</i><span>Diplomacy</span></button><button data-act="menu.tech" data-tipact="menu.tech" data-tip="Technology tree"><i>⚗</i><span>Tech</span></button><button data-act="menu.heroes" data-tipact="menu.heroes" data-tip="Hall of Heroes"><i>★</i><span>Heroes</span></button><button data-act="menu.stats" data-tipact="menu.stats" data-tip="Statistics"><i>▤</i><span>Stats</span></button><button data-menu="menu" data-tip="Menu, settings and shortcuts (<kbd>Esc</kbd>)"><i>☰</i><span>Menu</span></button></div>`;
    $('noteshead').innerHTML = `<button data-n="toggle" data-tip="Collapse or expand messages">✉</button><button data-n="log" data-tip="Message log">▤</button>`;
    this.tip = $('tooltip');
    $('top').addEventListener('click', (e) => this.topClick(e));
    $('cmd').addEventListener('mousedown', (e) => this.cmdClick(e));
    $('info').addEventListener('mousedown', (e) => this.infoClick(e));
    $('noteswrap').addEventListener('click', (e) => {
      const t = e.target as HTMLElement;
      const n = (t.closest('[data-n]') as HTMLElement | null)?.dataset.n;
      if (n === 'toggle') { app.ui.notesCollapsed = !app.ui.notesCollapsed; app.applyUi(); return; }
      if (n === 'log') { app.menus.messages(); return; }
      const el = t.closest('[data-x]') as HTMLElement | null;
      if (el) app.centerOn(Number(el.dataset.x), Number(el.dataset.y));
    });
    document.addEventListener('mouseover', (e) => this.showTip(e));
    document.addEventListener('mousemove', (e) => { if (this.tip.style.display === 'block') this.placeTip(e); app.input.trackDrag(); });
  }

  reset() { this.tab = ''; this.cmdSig = ''; this.infoSig = ''; this.autoSig = ''; this.recent = []; this.log = []; this.groups.clear(); $('notes').innerHTML = ''; this.force = true; }
  dirty() { this.force = true; }
  setTab(t: string) { this.tab = t; this.dirty(); }

  /** The shortcut currently bound to an action for this selection, as a label ('' if none). */
  keyOf(id: string): string {
    const k = keysFor(this.app.keys.binds(), activeContexts(this.app), id)[0];
    return k ? comboLabel(k) : '';
  }

  // ------------------------------------------------------------------ tooltips & notifications
  private showTip(e: MouseEvent) {
    const el = (e.target as HTMLElement).closest?.('[data-tip]') as HTMLElement | null;
    if (!el) { this.tip.style.display = 'none'; return; }
    const i = el.dataset.i;
    let html: string;
    if (i !== undefined && el.closest('#cmd')) {
      const b = this.shown[Number(i)];
      if (!b) return;
      const key = b.run ? '' : this.keyOf(b.id);
      html = b.tip.replace('{key}', key ? ` <kbd>${esc(key)}</kbd>` : '') + (b.why ? `<br><span class="bad">${esc(b.why)}</span>` : '');
    } else {
      html = el.dataset.tip ?? '';
      const act = el.dataset.tipact;
      if (act && this.app.game) { const key = this.keyOf(act); if (key) html += ` <kbd>${esc(key)}</kbd>`; }
    }
    this.tip.innerHTML = html;
    this.tip.style.display = 'block';
    this.placeTip(e);
  }
  private placeTip(e: MouseEvent) {
    const r = this.tip.getBoundingClientRect();
    let x = e.clientX + 14, y = e.clientY - r.height - 12;
    if (x + r.width > window.innerWidth - 6) x = window.innerWidth - r.width - 6;
    if (y < 6) y = e.clientY + 18;
    this.tip.style.left = x + 'px'; this.tip.style.top = y + 'px';
  }

  /** Show a message (runs of veteran deaths and promotions share one line, see notes.ts); every message goes into the log. */
  note(msg: string, kind = 'info', x?: number, y?: number, meta?: { group?: string; rank?: number; who?: string }) {
    const now = performance.now();
    this.recent = this.recent.filter((n) => now - n.t < 2500);
    if (this.recent.some((n) => n.msg === msg)) return; // no spam
    this.recent.push({ msg, t: now });
    this.log.push({ msg, kind, time: this.app.game?.s.time ?? 0, x, y });
    if (this.log.length > 120) this.log.shift();
    const out = this.groups.add({ msg, kind, x, y, group: meta?.group, rank: meta?.rank, who: meta?.who }, now);
    const box = $('notes');
    let d = out.merged ? (box.querySelector(`[data-gid="${out.id}"]`) as HTMLDivElement | null) : null;
    if (d) { const t = this.fades.get(d); if (t !== undefined) clearTimeout(t); d.classList.remove('fade'); }
    else { d = document.createElement('div'); d.dataset.gid = String(out.id); }
    d.className = 'note ' + out.kind;
    d.textContent = out.text;
    if (out.x !== undefined && out.y !== undefined) { d.dataset.x = String(out.x); d.dataset.y = String(out.y); d.classList.add('link'); d.title = 'Click to jump there'; }
    box.appendChild(d); // a merged line moves down to the newest place
    while (box.children.length > 5) { const f = box.firstChild as HTMLElement; this.groups.close(Number(f.dataset.gid)); f.remove(); }
    const el = d;
    this.fades.set(el, window.setTimeout(() => { el.classList.add('fade'); this.fades.delete(el); setTimeout(() => { if (el.classList.contains('fade')) { this.groups.close(Number(el.dataset.gid)); el.remove(); } }, 600); }, out.kind === 'promo' || out.kind === 'war' ? 8000 : 5000));
  }

  private topClick(e: MouseEvent) {
    const a = this.app, g = a.game;
    const t = e.target as HTMLElement;
    if (!g) return;
    const sp = t.closest('[data-speed]') as HTMLElement | null;
    if (sp) { a.setSpeed(Number(sp.dataset.speed)); return; }
    if (t.closest('#pause')) { a.togglePause(); return; }
    if (t.closest('#idle')) { a.act(e.shiftKey ? 'select.idleVillagers' : 'cycle.idleVillager'); return; }
    const act = (t.closest('[data-act]') as HTMLElement | null)?.dataset.act;
    if (act) { a.act(act); return; }
    if ((t.closest('[data-menu]') as HTMLElement | null)?.dataset.menu === 'menu') a.menus.pauseMenu();
    const rk = (t.closest('[data-rank]') as HTMLElement | null)?.dataset.rank;
    if (rk !== undefined) a.select(g.s.units.filter((u) => u.owner === 0 && !u.inside && UNITS[u.type].military && u.rank === Number(rk)).map((u) => u.id));
  }

  private cmdClick(e: MouseEvent) {
    if (e.button !== 0) return;
    const a = this.app;
    const tabEl = (e.target as HTMLElement).closest('[data-tab]') as HTMLElement | null;
    if (tabEl) { this.setTab(tabEl.dataset.tab!); this.update(); return; }
    const el = (e.target as HTMLElement).closest('[data-i]') as HTMLElement | null;
    if (!el) return;
    const b = this.shown[Number(el.dataset.i)];
    if (!b) return;
    if (b.run) { if (b.why) { a.note(b.why, 'bad'); a.sound.ui('error'); } else { b.run(); a.sound.ui('click'); } }
    else {
      // shift-click queues five, Ctrl / Cmd-click a large batch
      const n = b.batch ? (e.ctrlKey || e.metaKey ? a.ui.batchLarge : e.shiftKey ? 5 : 1) : 1;
      if (a.act(b.id, n)) a.sound.ui('click');
    }
    this.dirty(); this.update();
  }

  private infoClick(e: MouseEvent) {
    const a = this.app, g = a.game;
    if (!g) return;
    const t = e.target as HTMLElement;
    const d = (t.closest('[data-act]') as HTMLElement | null)?.dataset;
    if (!d) return;
    const id = Number(d.id);
    switch (d.act) {
      case 'pick': { const u = g.units.get(id); if (u) { if (e.shiftKey) a.select(a.sel.filter((x) => x !== id)); else a.select([id]); } break; }
      case 'pickb': a.select([id]); break;
      case 'type': { const type = d.type!; const rank = Number(d.rank); a.select(a.selUnits().filter((u) => u.type === type && u.rank === rank).map((u) => u.id)); break; }
      case 'rename': { const u = g.units.get(id); if (u) { const n = prompt('Rename soldier:', u.name); if (n && n.trim()) u.name = n.trim().slice(0, 40); } break; }
      case 'cancel': { const b = g.buildings.get(Number(d.b)); if (b) cmd.cancelQueue(g, b, id); break; }
      case 'release': { const b = g.buildings.get(Number(d.b)); const u = g.units.get(id); if (b && u) { releaseUnit(g, b, u); g.rebuildGrid(); } break; }
    }
    this.dirty(); this.update();
  }

  // ------------------------------------------------------------------ periodic update
  update() {
    const a = this.app, g = a.game;
    if (!g) return;
    const p = g.human;
    for (const r of RES) $('r-' + r).textContent = String(Math.floor(p.res[r]));
    let pop = 0, vil = 0, mil = 0, idle = 0;
    const ranks = [0, 0, 0, 0];
    for (const u of g.s.units) {
      if (u.owner !== 0 || u.dead) continue;
      pop++;
      if (u.type === 'villager') { vil++; if (!u.inside && !u.order && !u.queue.length) idle++; }
      else if (UNITS[u.type].military) { mil++; ranks[u.rank]++; }
    }
    $('pop').textContent = String(pop);
    $('popsplit').innerHTML = `&nbsp;<span data-tip="Villagers">V ${vil}</span> · <span data-tip="Military">M ${mil}</span>`;
    const idleEl = $('idle');
    idleEl.textContent = `Idle ${idle}`; idleEl.classList.toggle('warn', idle > 0); idleEl.style.display = idle > 0 || vil > 0 ? '' : 'none';
    document.querySelectorAll('#top .rk').forEach((el, i) => { el.textContent = String(ranks[i]); });
    $('age').textContent = AGE_NAMES[p.age];
    const civ = CIVS[p.civ];
    const civEl = $('civ');
    if (civEl.dataset.c !== p.civ) { civEl.dataset.c = p.civ; civEl.innerHTML = `<span class="sw" style="background:${p.color}"></span> ${esc(civ.name)}`; civEl.dataset.tip = `<b>${esc(civ.name)}</b> — ${esc(civ.specialty)}<br>${civ.bonusText.map(esc).join('<br>')}`; }
    $('clock').textContent = fmtTime(g.s.time) + (a.ui.showFps ? `  ·  ${a.fps} fps · ${g.s.units.length} units · ${g.lastTickMs.toFixed(1)} ms` : '');
    document.querySelectorAll('#top [data-speed]').forEach((el) => el.classList.toggle('on', !a.paused && Number((el as HTMLElement).dataset.speed) === a.speed));
    $('pause').classList.toggle('on', a.paused);
    $('paused').style.display = a.paused ? 'block' : 'none';
    $('modehint').textContent = a.mode ? (a.mode.t === 'place' ? `Placing ${BUILDINGS[a.mode.type].name} — left-click to build${BUILDINGS[a.mode.type].wall ? ' (drag for a line)' : ', Shift for several'}, right-click to cancel` : MODE_HINT[a.mode.cmd]) : '';
    this.renderAuto(g);
    a.menus.refresh();
    this.renderInfo(g);
    this.renderCmd(g);
    // nothing selected: the unused panels fold away and the battlefield gets the room
    const empty = !a.sel.length && !a.mode;
    document.body.classList.toggle('hudempty', empty && a.ui.autoCollapse);
    this.force = false;
  }

  /** Small lights in the top bar: which advisors are on, and what they are doing. */
  private renderAuto(g: Game) {
    const A = g.s.auto;
    const L: Record<string, string> = { eco: 'E', army: 'A', campaign: 'C', defense: 'D', research: 'R', age: '⇧' };
    const sig = AUTO_SYS.map((s) => (isOn(A, s) ? 1 : 0) + A.status[s].text + A.status[s].objective).join('|') + A.paused;
    if (sig === this.autoSig) return;
    this.autoSig = sig;
    const el = $('autoind');
    el.innerHTML = AUTO_SYS.map((s) => {
      const on = isOn(A, s);
      const hot = s === 'campaign' && on && /Attack|March|Counter|Search/.test(A.status[s].text);
      const cls = !on ? 'off' : A.paused || (s === 'campaign' && A.campaign.paused) ? 'hold' : hot ? 'hot' : 'on';
      return `<span class="al ${cls}" data-tip="<b>${SYS_NAMES[s]}</b>: ${esc(on ? A.status[s].text : 'off')}${on && A.status[s].objective ? '<br>' + esc(A.status[s].objective) : ''}<br><span class='dim'>Click to open Kingdom management.</span>">${L[s]}</span>`;
    }).join('');
  }

  // ------------------------------------------------------------------ selection info
  private hpBar(f: number, w = 100): string {
    const col = f > 0.5 ? '#5fd45f' : f > 0.25 ? '#e8c04a' : '#e04a3a';
    return `<div class="hpbar" style="width:${w}%"><i style="width:${Math.max(0, Math.min(100, f * 100))}%;background:${col}"></i></div>`;
  }
  private rankBadge(rank: number): string { return `<span class="badge" style="background:${RANK_COLORS[rank]}">${RANK_NAMES[rank]}</span>`; }

  private unitInfo(g: Game, u: Unit): string {
    const cfg = UNITS[u.type], st = unitStats(g, u);
    const col = u.owner >= 0 ? g.s.players[u.owner].color : '#888888';
    const own = u.owner === 0;
    let h = `<div class="portrait" style="border-color:${cfg.military ? RANK_COLORS[u.rank] : '#6b5a3a'}"><img src="${unitIcon(u.type, col, u.rank)}"></div><div class="idata">`;
    h += `<div class="iname">${esc(u.name)} ${own && cfg.military ? `<a data-act="rename" data-id="${u.id}" data-tip="Rename this soldier">✎</a>` : ''}</div>`;
    h += `<div class="isub">${cfg.name}${u.owner > 0 ? ' · ' + esc(g.s.players[u.owner].name) : ''} ${cfg.military ? this.rankBadge(u.rank) : ''}</div>`;
    h += `<div class="hprow">${this.hpBar(u.hp / st.maxHp)}<span>${Math.ceil(u.hp)}/${st.maxHp}</span></div>`;
    if (cfg.cls !== 'animal') {
      h += `<div class="stats"><span data-tip="Attack damage">⚔ ${+st.attack.toFixed(1)}</span><span data-tip="Armour: melee / pierce">⛨ ${st.armor}/${st.pierceArmor}</span><span data-tip="Movement speed">➤ ${st.speed.toFixed(1)}</span>${st.range ? `<span data-tip="Attack range">◎ ${st.range.toFixed(1)}</span>` : ''}${cfg.military ? `<span data-tip="Lifetime kills">☠ ${u.kills}</span>` : ''}</div>`;
      if (cfg.military) {
        const need = killsToNext(g, u), th = g.s.settings.veteran.thresholds;
        const lo = u.rank === 0 ? 0 : th[u.rank - 1], hi = u.rank < 3 ? th[u.rank] : u.kills;
        if (u.rank < 3 && g.s.settings.veteran.enabled) h += `<div class="xpbar" data-tip="${need} more kills for ${RANK_NAMES[u.rank + 1]}"><i style="width:${Math.min(100, ((u.kills - lo) / Math.max(1, hi - lo)) * 100)}%;background:${RANK_COLORS[u.rank + 1]}"></i></div>`;
        const top = Object.entries(u.killsByType).sort((x, y) => y[1] - x[1]).slice(0, 3).map(([t, n]) => `${n} ${UNITS[t]?.name ?? BUILDINGS[t]?.name ?? t}`).join(', ');
        h += `<div class="ismall dim">${u.rank < 3 && g.s.settings.veteran.enabled ? `${need} to ${RANK_NAMES[u.rank + 1]} · ` : u.rank === 3 ? 'Highest rank · ' : ''}alive ${fmtTime(g.s.time - u.born)} · dealt ${Math.round(u.dmgDealt)}${top ? ' · defeated ' + top : ''}</div>`;
      } else if (u.type === 'villager' && own) {
        const o = u.order;
        const act = !o ? 'Idle' : o.t === 'gather' ? `Gathering ${o.kind}` : o.t === 'build' ? 'Building' : o.t === 'repair' ? 'Repairing' : o.t === 'hunt' ? 'Hunting' : o.t === 'plant' ? 'Planting' : 'Moving';
        h += `<div class="ismall">${act}${u.carry >= 1 ? ` · carrying ${Math.floor(u.carry)} ${u.carryKind}` : ''}</div>`;
      }
      if (own) {
        const m = unitMode(g, u);
        const who = u.auto === 'army' ? 'army advisor' : u.auto === 'def' ? 'defense advisor' : 'economy advisor';
        const mode = m === 'manual' ? '<b class="m-man">Manual control</b>' : m === 'auto' ? `<b class="m-auto">Automated</b> (${who})` : m === 'override' ? `<b class="m-ovr">Your order</b> — then back to the ${who}` : '';
        h += `<div class="ismall dim">${cfg.military ? `${u.stance}${u.retreating ? ' · <b>retreating</b>' : ''}${wantsRetreat(g, u) ? ' · auto-retreat' : ''}${mode ? ' · ' : ''}` : ''}${mode}</div>`;
      }
    } else h += `<div class="ismall dim">${cfg.desc}</div>`;
    return h + '</div>';
  }

  private queueHtml(g: Game, bs: Building[]): string {
    const p = g.human;
    let h = '';
    const withQ = bs.filter((b) => b.queue.length);
    if (!withQ.length) return '';
    const first = withQ[0].queue[0];
    h += `<div class="queue">`;
    // one row: the first few items, then a count of the rest
    const total = withQ.reduce((t, b) => t + b.queue.length, 0), room = total > 9 ? 8 : 9;
    let n = 0;
    for (const b of withQ) for (let i = 0; i < b.queue.length && n < room; i++, n++) {
      const it = b.queue[i];
      const icon = it.kind === 'unit' ? `<img src="${unitIcon(it.id, p.color)}">` : `<span class="qt">${it.kind === 'age' ? 'AGE' : 'R'}</span>`;
      const name = it.kind === 'unit' ? UNITS[it.id].name : it.kind === 'tech' ? TECHS[it.id].name : AGE_NAMES[Number(it.id)];
      h += `<div class="qi${i === 0 ? ' cur' : ''}" data-act="cancel" data-b="${b.id}" data-id="${i}" data-tip="<b>${name}</b><br>Click to cancel (full refund)">${icon}</div>`;
    }
    if (total > n) { const lb = withQ[withQ.length - 1]; h += `<div class="qi more" data-act="cancel" data-b="${lb.id}" data-id="${lb.queue.length - 1}" data-tip="${total - n} more queued<br>Click to cancel the last one (full refund)"><span class="qt">+${total - n}</span></div>`; }
    return h + `</div><div class="xpbar"><i style="width:${(first.t / first.total) * 100}%;background:#6ab8ff"></i></div>`;
  }

  private buildingInfo(g: Game, bs: Building[]): string {
    const b = bs[0];
    const cfg = BUILDINGS[b.type], p = g.s.players[b.owner], max = buildingMaxHp(g, b);
    let h = `<div class="portrait"><img src="${buildingIcon(b.type, p.civ, p.color, p.age)}"></div><div class="idata">`;
    if (bs.length > 1) {
      h += `<div class="iname">${bs.length} × ${cfg.name}</div><div class="ismall dim">Orders are shared: training is spread over the shortest queues.</div><div class="bgrid">`;
      for (const x of bs.slice(0, 30)) h += `<div class="bcell" data-act="pickb" data-id="${x.id}" data-tip="Select only this one">${this.hpBar(x.hp / buildingMaxHp(g, x))}<span>${x.queue.length || ''}</span></div>`;
      h += '</div>' + this.queueHtml(g, bs);
      return h + '</div>';
    }
    // a finished stronghold of ours drops the portrait so its garrison strip and fire get the full width
    const wide = b.owner === 0 && isStronghold(b.type) && b.progress >= 1;
    if (wide) h = `<div class="idata wide">`;
    h += wide
      ? `<div class="iname">${cfg.name}<span class="hpnum">${Math.ceil(b.hp)}/${max}</span></div><div class="hpthin">${this.hpBar(b.hp / max)}</div>`
      : `<div class="iname">${cfg.name}</div>${b.owner !== 0 ? `<div class="isub">${esc(p.name)}</div>` : ''}<div class="hprow">${this.hpBar(b.hp / max)}<span>${Math.ceil(b.hp)}/${max}</span></div>`;
    if (b.progress < 1) h += `<div class="ismall">Under construction: ${Math.floor(b.progress * 100)}%</div>`;
    if (b.owner !== 0) return h + '</div>';
    const bits: string[] = [];
    if (b.type === 'farm') bits.push(`${Math.floor(b.food)} food left`);
    if (cfg.attack && !(isStronghold(b.type) && b.progress >= 1)) bits.push(`fires at range ${cfg.attack.range}`);
    if (b.repeat) bits.push(`<b>repeating${b.repeatId ? ' ' + UNITS[b.repeatId].name : ''}</b>`);
    if (b.rallyMode) bits.push(b.rallyMode === 'army' ? 'units join the army' : b.rallyMode === 'def' ? 'units join the defense' : `units join group ${b.rallyGroup}`);
    if (bits.length) h += `<div class="ismall dim">${bits.join(' · ')}</div>`;
    h += this.queueHtml(g, bs);
    if (isStronghold(b.type) && b.progress >= 1) {
      const cap = garrisonCapacity(g, b), rate = healRate(g, b);
      // (a Town Center holding only villagers says so on its bell line: no second count)
      const crewOnly = !!cfg.attack && b.garrison.length > 0 && volleyInfo(g, b).crew === 'villager' && garrisonVillagers(g, b) === b.garrison.length;
      if (!crewOnly) h += `<div class="ismall"><b>Garrison ${b.garrison.length}/${cap}</b> · heals ${(rate * 100).toFixed(1)}%/s${b.autoRelease ? ' · auto-release' : ''}</div>`;
      if (cfg.attack) h += this.volleyHtml(g, b);
      // the garrison as a strip of small portraits: health under each, click one to let it out
      h += `<div class="gstrip">`;
      for (const id of b.garrison) {
        const u = g.units.get(id);
        if (!u) continue;
        const st = unitStats(g, u), eta = healEta(g, b, u), f = u.hp / st.maxHp;
        const state = eta <= 0 ? 'healed' : isFinite(eta) ? `healed in ${fmtTime(eta)}` : 'not healing here';
        h += `<div class="gi" data-act="release" data-b="${b.id}" data-id="${u.id}" style="border-color:${RANK_COLORS[u.rank]}" data-tip="<b>${esc(u.name)}</b><br>${UNITS[u.type].name}${UNITS[u.type].military ? ' · ' + RANK_NAMES[u.rank] : ''} · ${Math.ceil(u.hp)}/${Math.ceil(st.maxHp)} · ${state}<br><span class='dim'>Click to release</span>"><img src="${unitIcon(u.type, g.s.players[u.owner].color, u.rank)}">${this.hpBar(f)}</div>`;
      }
      h += '</div>';
    }
    return h + '</div>';
  }

  /** Defensive fire of a stronghold: archers inside, arrows per attack and what the next arrow takes. */
  private volleyHtml(g: Game, b: Building): string {
    const v = volleyInfo(g, b), set = g.s.settings.garrison.volley;
    const d = (x: number) => String(+x.toFixed(1));
    const names = set.eligible.map((t) => UNITS[t]?.name).filter(Boolean).join(', ');
    const range = BUILDINGS[b.type].attack?.range ?? 0;
    if (v.crew === 'villager') {
      // the Town Center is crewed by villagers called in by its bell
      const per = Math.max(1, Math.floor(set.villagersPerArrow?.[b.type] ?? 5));
      const ticks = v.steps.map((n) => `<u class="${v.archers >= n ? 'on' : ''}" style="left:${Math.min(100, (n / Math.max(1, v.capacity)) * 100)}%"></u>`).join('');
      const next = v.nextAt ? `next at <b>${v.nextAt}</b> villagers · <b>${v.need}</b> more` : v.arrows > v.base ? 'every arrow unlocked' : '';
      const tip = `<b>The town bell</b><br>Ring the bell and villagers within ${g.s.settings.garrison.bellRadius} tiles run inside. Every ${per} villagers add one arrow to each attack; the rate of fire and the range (${range}) stay the same. Ring again to send them back to work.`
        + `<br>Garrison ${v.garrison}/${v.capacity} · villagers ${v.archers}/${v.capacity}`
        + `<br>Arrows per attack ${v.arrows}/${v.max} · ${d(v.damage)} damage per arrow`
        + `<br>This attack ${d(v.volleyDamage)} damage · at most ${d(v.maxDamage)} with every arrow`
        + (v.steps.length ? `<br>Extra arrows at ${v.steps.join(', ')} villagers` : '')
        + `<br><span class='dim'>Soldiers inside do not add arrows here. Kills go to the building.</span>`;
      return `<div class="volley" data-tip="${tip}"><div class="ismall vrow"><span>${b.bell ? '<b class="bad">Bell rung</b> · ' : ''}Villagers <b>${v.archers}/${v.capacity}</b></span><div class="vbar"><i style="width:${v.occupancy * 100}%"></i>${ticks}</div></div>`
        + `<div class="ismall vline"><span>Arrows <b>${v.arrows}/${v.max}</b></span><span>${next}</span></div></div>`;
    }
    if (v.max <= v.base) {
      return `<div class="ismall" data-tip="<b>Defensive fire</b><br>Fires ${v.base} arrow${v.base === 1 ? '' : 's'} per attack at range ${range}, however many archers shelter inside. Fortresses and castles fire more when archers are garrisoned in them.">Arrows <b>${v.arrows}/${v.max}</b> · ${d(v.damage)} damage each · range ${range}</div>`;
    }
    const pctAt = (i: number) => Math.min(100, set.thresholds[i] * 100);
    const ticks = v.steps.map((n, i) => `<u class="${v.archers >= n ? 'on' : ''}" style="left:${pctAt(i)}%"></u>`).join('');
    const next = v.nextAt ? `next at <b>${v.nextAt}</b> archers · <b>${v.need}</b> more` : 'every arrow unlocked';
    const tip = `<b>Garrisoned archers</b><br>Archers inside add arrows to every attack; the rate of fire and the range (${range}) stay the same.`
      + `<br>Garrison ${v.garrison}/${v.capacity} · archers ${v.archers}/${v.capacity} · archer occupancy ${Math.floor(v.occupancy * 100)}%`
      + `<br>Arrows per attack ${v.arrows}/${v.max} · ${d(v.damage)} damage per arrow`
      + `<br>This attack ${d(v.volleyDamage)} damage · at most ${d(v.maxDamage)} with every arrow`
      + `<br>Extra arrows at ${v.steps.join(', ')} archers (${v.steps.map((_n, i) => Math.round(pctAt(i)) + '%').join(', ')} of the garrison)`
      + `<br><span class='dim'>Counted: ${esc(names)}. Each counts once whatever its rank; other soldiers and villagers do not count. Kills go to the building, not to the archers, and they keep healing inside.${b.autoRelease ? ' Auto-release is on here: healed archers will leave.' : ''}</span>`;
    return `<div class="volley" data-tip="${tip}"><div class="ismall vrow"><span>Archers <b>${v.archers}/${v.capacity}</b> · ${Math.floor(v.occupancy * 100)}%</span><div class="vbar"><i style="width:${v.occupancy * 100}%"></i>${ticks}</div></div>`
      + `<div class="ismall vline"><span>Arrows <b>${v.arrows}/${v.max}</b></span><span>${next}</span></div></div>`;
  }

  private renderInfo(g: Game) {
    const a = this.app, el = $('info');
    const units = a.selUnits();
    const mineB = a.selBuildings();
    const b = mineB.length ? mineB[0] : a.selBuilding();
    let sig: string, html = '';
    if (units.length === 1) {
      const u = units[0];
      sig = `u${u.id}|${Math.ceil(u.hp)}|${u.kills}|${u.rank}|${u.name}|${u.stance}|${u.order?.t}|${Math.floor(u.carry)}|${u.type}|${Math.floor(g.s.time / 5)}|${u.retreating}|${u.auto}|${u.manual}|${u.ovr}`;
      if (sig !== this.infoSig || this.force) html = this.unitInfo(g, u);
    } else if (units.length > 1) {
      sig = 'm' + units.length + '|' + units.reduce((s, u) => s + Math.ceil((u.hp / unitStats(g, u).maxHp) * 10) + u.rank, 0) + '|' + units[0].id;
      if (sig !== this.infoSig || this.force) {
        const auto = units.filter((u) => unitMode(g, u) === 'auto').length, man = units.filter((u) => u.manual).length;
        html = `<div class="multi"><div class="ismall"><b>${units.length}</b> units${auto ? ` · ${auto} automated` : ''}${man ? ` · ${man} manual` : ''}</div><div class="grid">`;
        if (units.length <= 24) {
          for (const u of units) { const f = u.hp / unitStats(g, u).maxHp; html += `<div class="cell" data-act="pick" data-id="${u.id}" style="border-color:${RANK_COLORS[u.rank]}" data-tip="<b>${esc(u.name)}</b><br>${UNITS[u.type].name}${UNITS[u.type].military ? ' · ' + RANK_NAMES[u.rank] + ' · ' + u.kills + ' kills' : ''}<br><span class='dim'>Click to select, Shift-click to remove</span>"><img src="${unitIcon(u.type, g.human.color, u.rank)}">${this.hpBar(f)}</div>`; }
        } else {
          const groups = new Map<string, number>();
          for (const u of units) { const k = u.type + '|' + u.rank; groups.set(k, (groups.get(k) ?? 0) + 1); }
          const cls = groups.size > 8 ? 'cell big mid' : 'cell big';
          for (const [k, n] of [...groups].sort((x, y) => y[1] - x[1])) { const [type, rank] = k.split('|'); html += `<div class="${cls}" data-act="type" data-type="${type}" data-rank="${rank}" style="border-color:${RANK_COLORS[Number(rank)]}" data-tip="<b>${UNITS[type].name}</b> · ${RANK_NAMES[Number(rank)]}<br>Click to select only these"><img src="${unitIcon(type, g.human.color, Number(rank))}"><b>${n}</b></div>`; }
        }
        html += '</div></div>';
      }
    } else if (b) {
      const bs = mineB.length ? mineB : [b];
      sig = `b${bs.map((x) => x.id).join(',')}|${bs.reduce((s, x) => s + Math.ceil(x.hp) + x.queue.length * 7 + Math.floor(x.progress * 100), 0)}|${b.queue[0] ? Math.floor((b.queue[0].t / b.queue[0].total) * 50) : 0}|${b.garrison.join(',')}|${Math.floor(g.s.time)}|${Math.floor(b.food)}|${b.autoRelease}${b.bell}|${b.repeat}|${b.rallyMode}${b.rallyGroup}`;
      if (sig !== this.infoSig || this.force) html = this.buildingInfo(g, bs);
    } else if (a.sel.length === 1 && g.nodes.get(a.sel[0])) {
      const n = g.nodes.get(a.sel[0])!;
      sig = `n${n.id}|${Math.floor(n.amount)}`;
      const name = { gold: 'Gold deposit', stone: 'Stone deposit', berries: 'Berry bush', carcass: 'Carcass' }[n.type];
      html = `<div class="idata"><div class="iname">${name}</div><div class="ismall">${Math.floor(n.amount)} ${n.type === 'gold' || n.type === 'stone' ? n.type : 'food'} remaining</div><div class="ismall dim">${n.type === 'berries' ? 'Berry bushes slowly replenish after being picked clean.' : n.type === 'carcass' ? '' : 'When deposits run out, new ones appear elsewhere on the map.'}</div></div>`;
    } else { sig = 'none'; html = ''; }
    if (sig !== this.infoSig || this.force) {
      // the panel is rebuilt as queues and health change: keep the player's scroll position while the selection is the same
      const same = sig.split('|')[0] === this.infoSig.split('|')[0], SCROLL = '.idata, .garr, .multi, .grid, .queue';
      const kept = same ? [...el.querySelectorAll(SCROLL)].map((x) => x.scrollTop) : [];
      el.innerHTML = html; this.infoSig = sig;
      if (kept.some((v) => v > 0)) el.querySelectorAll(SCROLL).forEach((x, i) => { if (kept[i]) x.scrollTop = kept[i]; });
    }
  }

  // ------------------------------------------------------------------ command panel
  private unitTip(g: Game, type: string): string {
    const c = UNITS[type];
    const time = trainTime(g, 0, type) / g.s.settings.trainSpeed;
    const st = unitStats(g, { type, owner: 0, rank: 0 });
    const strong = Object.entries(c.bonus).map(([k, v]) => `${k} ×${v}`).join(', ');
    const weak = Object.keys(UNITS).filter((t) => UNITS[t].military && counterMult(t, type) >= 1.5).map((t) => UNITS[t].name).slice(0, 4).join(', ');
    return `<b>${c.name}</b>{key}<br>${costHtml(c.cost, g)} · trains in ${Math.round(time)}s<br>${c.desc}<br><span class="dim">Health ${st.maxHp} · Attack ${+st.attack.toFixed(1)} · Armour ${st.armor}/${st.pierceArmor}${st.range ? ' · Range ' + st.range.toFixed(1) : ''} · Speed ${st.speed.toFixed(1)}</span>${strong ? `<br><span class="good">Strong against: ${strong}</span>` : ''}${weak ? `<br><span class="bad">Countered by: ${weak}</span>` : ''}${civNotes(g.human.civ, type)}${c.age > 0 ? `<br><span class="dim">Requires the ${AGE_NAMES[c.age]}.</span>` : ''}<br><span class="dim">Shift-click: five · Ctrl/⌘-click: ${this.app.ui.batchLarge}</span>`;
  }

  private act(tab: string, id: string, o: Partial<Btn> = {}): Btn {
    const a = ACTION_MAP.get(id)!;
    return { id, tab, label: o.label ?? SHORT[id] ?? a.name, glyph: a.icon, tip: o.tip ?? `<b>${esc(a.name)}</b>{key}${a.desc ? '<br>' + esc(a.desc) : ''}`, why: a.check(this.app), ...o };
  }

  private buildBtns(g: Game, cat: 'eco' | 'mil' | 'def'): Btn[] {
    const p = g.human, s = g.s.settings;
    const out: Btn[] = [];
    for (const type of Object.keys(BUILDINGS)) {
      const c = BUILDINGS[type];
      if (c.cat !== cat) continue;
      const heal = STRONGHOLDS.includes(type) ? `<br><span class="good">Garrison ${s.garrison.capacity[type]} · heals ${(s.healing.rates[type] * 100).toFixed(1)}% of max health per second</span>` : '';
      const fire = c.attack ? `<br><span class="dim">Attack ${c.attack.dmg} · range ${c.attack.range}</span>` : '';
      const trains = c.trains ? `<br><span class="dim">Trains: ${c.trains.filter((t) => !UNITS[t].unique || UNITS[t].unique === p.civ).map((t) => UNITS[t].name).join(', ')}</span>` : '';
      const civ = c.wall && CIVS[p.civ].wallHp !== 1 ? `<br><span class="good">${CIVS[p.civ].name}: ${pct(CIVS[p.civ].wallHp)} wall health</span>` : c.attack && CIVS[p.civ].buildingAttack !== 1 ? `<br><span class="good">${CIVS[p.civ].name}: ${pct(CIVS[p.civ].buildingAttack)} damage</span>` : '';
      out.push(this.act(cat, `build.${type}`, { label: c.name, img: buildingIcon(type, p.civ, p.color, p.age), tip: `<b>${c.name}</b>{key}<br>${costHtml(c.cost, g)} · builds in ${Math.round(c.buildTime / s.buildSpeed)}s (one villager)<br>${c.desc}<br><span class="dim">Health ${c.hp}</span>${fire}${trains}${heal}${civ}${c.age > 0 ? `<br><span class="dim">Requires the ${AGE_NAMES[c.age]}.</span>` : ''}` }));
    }
    return out;
  }

  private renderCmd(g: Game) {
    const a = this.app, p = g.human;
    const units = a.myUnits();
    const bs = a.selBuildings();
    const btns: Btn[] = [];
    let kind = '';
    if (units.length) {
      const vil = units.some((u) => u.type === 'villager');
      const sold = units.filter((u) => UNITS[u.type].military);
      kind = (vil ? 'v' : '') + (sold.length ? 'm' : '');
      btns.push(this.act('', 'cmd.amove'), this.act('', 'cmd.stop'));
      if (sold.length) btns.push(this.act('', 'cmd.attack'), this.act('', 'cmd.hold'), this.act('', 'cmd.patrol'), this.act('', 'cmd.guard'), this.act('', 'cmd.retreat'));
      btns.push(this.act('', 'cmd.garrison'));
      if (vil) {
        btns.push(this.act('', 'cmd.repair'), this.act('', 'cmd.plant', { tip: `<b>Plant trees</b>{key}<br>${REGEN.plantCost} wood each. Saplings grow into full trees.` }));
        btns.push(...this.buildBtns(g, 'eco'), ...this.buildBtns(g, 'mil'), ...this.buildBtns(g, 'def'));
      }
      if (sold.length) {
        for (const s of ['aggressive', 'defensive', 'stand', 'passive']) btns.push(this.act('stance', `stance.${s}`, { active: sold.every((u) => u.stance === s) }));
        if (units.length > 1) for (const f of ['line', 'box', 'column', 'spread']) btns.push(this.act('stance', `formation.${f}`, { active: a.formation === f }));
        const ar = sold.every((u) => u.autoRetreat === true) ? 'on' : sold.every((u) => u.autoRetreat === false) ? 'off' : 'rule';
        btns.push(this.act('stance', 'cmd.autoRetreat', { label: `Retreat: ${ar}`, active: ar === 'on', tip: '<b>Individual auto-retreat</b>{key}<br>rule = follow your retreat rules (Settings)<br>on = always retreat when badly hurt<br>off = never retreat automatically' }));
      }
      btns.push(this.act('adv', 'auto.assign'));
      if (sold.length) btns.push(this.act('adv', 'auto.army', { active: sold.every((u) => u.auto === 'army') }), this.act('adv', 'auto.defense', { active: sold.every((u) => u.auto === 'def') }));
      if (vil) btns.push(this.act('adv', 'auto.eco', { active: units.filter((u) => u.type === 'villager').every((u) => u.auto === 'eco') }));
      btns.push(this.act('adv', 'auto.manual', { active: units.every((u) => u.manual) }), this.act('adv', 'auto.clear'));
      if (units.some((u) => u.ovr)) btns.push(this.act('adv', 'auto.resumeUnits'));
    } else if (bs.length) {
      const b = bs[0], cfg = BUILDINGS[b.type];
      kind = 'b' + b.type;
      if (bs.some((x) => x.progress >= 1)) {
        for (const t of cfg.trains ?? []) {
          if (trainProblem(g, 0, b.type, t) === 'hidden') continue;
          btns.push(this.act('train', `train.${t}`, { label: UNITS[t].name, img: unitIcon(t, p.color), tip: this.unitTip(g, t), batch: true }));
        }
        if (b.type === 'townCenter') btns.push(this.act('train', 'tc.bell', { label: bs.some((x) => x.bell) ? 'All clear' : 'Ring bell', active: bs.some((x) => x.bell) }));
        if (b.type === 'townCenter' && p.age < 2) {
          const ag = AGES[p.age + 1];
          btns.push(this.act('train', 'age.advance', { label: AGE_NAMES[p.age + 1], tip: `<b>Advance to the ${AGE_NAMES[p.age + 1]}</b>{key}<br>${costHtml(ag.cost, g)} · ${Math.round(ag.time / g.s.settings.researchSpeed)}s<br>Unlocks new units, buildings and technologies.` }));
        }
        for (const id of Object.keys(TECHS)) {
          const t = TECHS[id];
          if (t.building !== b.type || p.techs[id]) continue;
          if (techProblem(g, 0, id) === 'Already being researched.') continue;
          btns.push(this.act('research', `research.${id}`, { label: t.name, glyph: t.fx.upgrade ? '⇑' : '✦', tip: `<b>${t.name}</b>{key}<br>${costHtml(techCost(g, 0, id), g)} · ${Math.round(t.time / g.s.settings.researchSpeed)}s<br>${t.desc}${t.requires ? `<br><span class="dim">Requires ${TECHS[t.requires].name}.</span>` : ''}${t.age > 0 ? `<br><span class="dim">Requires the ${AGE_NAMES[t.age]}.</span>` : ''}` }));
        }
        if (b.type === 'market') for (const r of ['food', 'wood', 'stone'] as const) {
          const price = g.s.prices[r];
          btns.push(this.act('bld', `market.sell.${r}`, { label: `Sell ${r}`, glyph: '↗', tip: `<b>Sell ${ECONOMY.marketLot} ${r}</b>{key}<br>for ${Math.round(price * (1 - ECONOMY.marketFee))} gold` }));
          btns.push(this.act('bld', `market.buy.${r}`, { label: `Buy ${r}`, glyph: '↙', tip: `<b>Buy ${ECONOMY.marketLot} ${r}</b>{key}<br>for ${Math.round(price * (1 + ECONOMY.marketFee))} gold` }));
        }
        if (cfg.trains || isStronghold(b.type)) {
          btns.push(this.act('bld', 'rally.set', { label: 'Rally point' }));
          if (cfg.trains && b.type !== 'townCenter') {
            btns.push(this.act('bld', 'queue.repeat', { label: 'Repeat', active: bs.every((x) => x.repeat) }));
            btns.push(this.act('bld', 'rally.army', { label: 'To army', active: bs.every((x) => x.rallyMode === 'army') }), this.act('bld', 'rally.defense', { label: 'To defense', active: bs.every((x) => x.rallyMode === 'def') }), this.act('bld', 'rally.group', { label: b.rallyMode === 'group' ? `Group ${b.rallyGroup}` : 'To group', active: b.rallyMode === 'group' }));
          }
        }
        if (isStronghold(b.type)) btns.push(this.act('bld', 'cmd.ungarrison', { label: 'Release all' }), this.act('bld', 'cmd.releaseHealed', { label: 'Release healed' }), this.act('bld', 'cmd.autoRelease', { label: `Auto-release`, active: bs.every((x) => x.autoRelease) }));
      }
      if (bs.some((x) => x.progress < 1)) btns.push(this.act('bld', 'build.cancel', { label: 'Cancel' }));
      btns.push(this.act('bld', 'select.delete', { label: 'Demolish', tip: '<b>Demolish</b>{key}<br>Unfinished foundations refund what is not yet built.' }));
    }
    // tabs: keep the current one if it still exists for this kind of selection
    const tabs = [...new Set(btns.map((x) => x.tab))];
    if (kind !== this.tabKind) { this.tabKind = kind; this.tab = tabs[0] ?? ''; }
    if (!tabs.includes(this.tab)) this.tab = tabs[0] ?? '';
    const shown = btns.filter((x) => x.tab === this.tab);
    this.btns = btns; this.shown = shown;
    const sig = this.tab + '|' + tabs.join(',') + '|' + shown.map((x) => x.id + x.label + (x.why ? 'd' : '') + (x.active ? 'a' : '')).join(',') + '|' + a.keys.active + a.keys.rev + a.ui.compact;
    if (sig === this.cmdSig && !this.force) return;
    this.cmdSig = sig;
    const strip = tabs.length > 1 ? `<div class="tabs">${tabs.map((t) => { const k = t === 'eco' || t === 'mil' || t === 'def' ? this.keyOf(`build.menu.${t}`) : ''; return `<button class="${t === this.tab ? 'on' : ''}" data-tab="${t}">${TABS[t]}${k ? ` <kbd>${esc(k)}</kbd>` : ''}</button>`; }).join('')}</div>` : '';
    $('cmd').innerHTML = strip + `<div class="cgrid">` + shown.map((x, i) => {
      const key = x.run ? '' : this.keyOf(x.id);
      const pic = x.img ? `<img src="${x.img}">` : `<i>${x.glyph ?? '•'}</i>`;
      // a long name gets two lines and a slightly smaller picture (or, as one long word, smaller letters) rather than being cut off
      const fit = x.label.length <= 9 ? '' : x.label.includes(' ') ? ' two' : ' tight';
      return `<button class="cb${x.why ? ' dis' : ''}${x.active ? ' act' : ''}${fit}" data-i="${i}" data-tip="1">${pic}<span>${esc(x.label)}</span>${key ? `<kbd>${esc(key)}</kbd>` : ''}</button>`;
    }).join('') + '</div>';
  }
}
