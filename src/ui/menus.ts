// Menus and modal screens: main menu, new game, pause, save/load, settings, diplomacy,
// technology tree, Hall of Heroes, statistics, shortcuts and the developer panel.
import type { App } from './app';
import type { Game } from '../core/game';
import { RES, type Res, type Unit } from '../core/types';
import { defaultSettings, applyPreset, settingsProblems, type SettingsProblem, PRESETS, PLAYER_COLORS, type GameSettings } from '../config/gameDefaults';
import { CIVS, CIV_IDS } from '../config/civilizations';
import { PERSONALITIES } from '../config/aiPersonalities';
import { DIFFICULTIES } from '../config/aiDifficulty';
import { UNITS } from '../config/units';
import { BUILDINGS } from '../config/buildings';
import { TECHS, AGE_NAMES, AGES } from '../config/technologies';
import { RANK_NAMES, RANK_COLORS } from '../config/veterans';
import { REGEN_PRESETS } from '../config/regen';
import { createGame } from '../core/setup';
import { spawnUnit as spawnHelper } from '../entities/factory';
import { unitStats, rankFor, buildingMaxHp } from '../entities/stats';
import { setKills, applyRank } from '../combat/veterans';
import { killUnit, destroyBuilding } from '../combat/combat';
import { advanceAge, completeBuilding } from '../systems/buildings';
import { eliminate } from '../systems/victory';
import { spawnDeposit, spawnAnimals } from '../resources/regen';
import * as dip from '../diplomacy/diplomacy';
import { saveGame, loadGame, listSaves, deleteSave, exportSave, importSave } from '../save/storage';
import { esc, fmtTime, unitIcon, costHtml } from './hud';
import { kingdomHtml, kingdomRefresh, kingdomClick, kingdomChange, interfaceHtml, graphicsHtml, audioHtml, uiChange, resetInterface, hotkeysHtml, hotkeyChange, hotkeyClick, newHotkeyView } from './panels';
import { ACTION_MAP, activeContexts } from './actions';
import { unitStrip, STRIPS, WORK, unitPortrait, buildingSprite, constructionSprite, treeSprite, nodeSprite } from '../rendering/sprites';
import { keysFor, comboLabel, KEY_CTXS } from './keybinds';

const $ = (id: string) => document.getElementById(id)!;
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
const opt = (v: string, label: string, cur: string) => `<option value="${v}"${v === cur ? ' selected' : ''}>${label}</option>`;

/** Advanced new-game settings: [section, path, label, kind, min, max, step]. */
const ADV: [string, string, string, 'num' | 'bool', number?, number?, number?][] = [
  ['Starting conditions', 'startRes.food', 'Starting food', 'num', 0, 100000, 50], ['Starting conditions', 'startRes.wood', 'Starting wood', 'num', 0, 100000, 50],
  ['Starting conditions', 'startRes.gold', 'Starting gold', 'num', 0, 100000, 50], ['Starting conditions', 'startRes.stone', 'Starting stone', 'num', 0, 100000, 50],
  ['Starting conditions', 'startVillagers', 'Starting villagers', 'num', 1, 200, 1],
  ['Economy', 'gatherSpeed', 'Gathering speed ×', 'num', 0.1, 20, 0.1], ['Economy', 'buildSpeed', 'Construction speed ×', 'num', 0.1, 20, 0.1],
  ['Economy', 'trainSpeed', 'Training speed ×', 'num', 0.1, 20, 0.1], ['Economy', 'researchSpeed', 'Research speed ×', 'num', 0.1, 20, 0.1],
  ['Economy', 'regen.trees', 'Tree regrowth × (custom preset)', 'num', 0, 50, 0.25], ['Economy', 'regen.gold', 'Gold regeneration × (custom)', 'num', 0, 50, 0.25],
  ['Economy', 'regen.stone', 'Stone regeneration × (custom)', 'num', 0, 50, 0.25], ['Economy', 'regen.animals', 'Animal respawn × (custom)', 'num', 0, 50, 0.25],
  ['Economy', 'regen.berries', 'Berry regrowth × (custom)', 'num', 0, 50, 0.25], ['Economy', 'freeReseed', 'Free farm reseeding', 'bool'],
  ['Economy', 'aiResourceBonus', 'AI gathering bonus × (1 = none; a disclosed handicap/cheat)', 'num', 0.25, 5, 0.05],
  ['Combat', 'healthMult', 'Global health ×', 'num', 0.1, 20, 0.1], ['Combat', 'damageMult', 'Global damage ×', 'num', 0.1, 20, 0.1],
  ['Combat', 'moveSpeedMult', 'Movement speed ×', 'num', 0.1, 5, 0.1], ['Combat', 'attackSpeedMult', 'Attack speed ×', 'num', 0.1, 5, 0.1],
  ['Combat', 'fog', 'Fog of war', 'bool'], ['Combat', 'friendlyFire', 'Friendly fire (siege splash)', 'bool'],
  ['Combat', 'aiAggression', 'AI aggression (0 = passive)', 'num', 0, 3, 0.1], ['Combat', 'maxPursuit', 'Pursuit distance (tiles)', 'num', 1, 100, 1],
  ['Veteran progression', 'veteran.enabled', 'Rank progression', 'bool'],
  ['Veteran progression', 'veteran.thresholds.0', 'Bronze at kills', 'num', 1, 100000, 1], ['Veteran progression', 'veteran.thresholds.1', 'Silver at kills', 'num', 1, 100000, 1], ['Veteran progression', 'veteran.thresholds.2', 'Gold at kills', 'num', 1, 100000, 1],
  ['Veteran progression', 'veteran.hpMult.1', 'Bronze health ×', 'num', 0.1, 100, 0.1], ['Veteran progression', 'veteran.hpMult.2', 'Silver health ×', 'num', 0.1, 100, 0.1], ['Veteran progression', 'veteran.hpMult.3', 'Gold health ×', 'num', 0.1, 100, 0.1],
  ['Veteran progression', 'veteran.atkMult.1', 'Bronze damage ×', 'num', 0.1, 100, 0.1], ['Veteran progression', 'veteran.atkMult.2', 'Silver damage ×', 'num', 0.1, 100, 0.1], ['Veteran progression', 'veteran.atkMult.3', 'Gold damage ×', 'num', 0.1, 100, 0.1],
  ['Veteran progression', 'veteran.villagersCount', 'Villager kills count', 'bool'], ['Veteran progression', 'veteran.buildingsCount', 'Destroyed buildings count', 'bool'], ['Veteran progression', 'veteran.aiRanks', 'AI soldiers gain ranks', 'bool'],
  ['Veteran progression', 'veteran.extraSpeed', 'Extra speed per rank (fraction)', 'num', 0, 1, 0.01], ['Veteran progression', 'veteran.extraRange', 'Extra range per rank (tiles)', 'num', 0, 5, 0.25], ['Veteran progression', 'veteran.extraArmor', 'Extra armour per rank', 'num', 0, 10, 1],
  ['Veteran progression', 'veteran.autoNames', 'Generate soldier names', 'bool'],
  ['Combat', 'garrison.volley.maxArrows.fortress', 'Fortress: most arrows per attack (with archers inside)', 'num', 1, 20, 1], ['Combat', 'garrison.volley.maxArrows.castle', 'Castle: most arrows per attack', 'num', 1, 20, 1],
  ['Combat', 'garrison.volley.maxArrows.watchtower', 'Watchtower: most arrows per attack', 'num', 1, 20, 1], ['Combat', 'garrison.volley.extraDamageMult', 'Damage of each extra arrow ×', 'num', 0, 10, 0.05],
  ['Combat', 'garrison.volley.villagersPerArrow.townCenter', 'Town Center: villagers per extra arrow', 'num', 1, 1000, 1], ['Combat', 'garrison.volley.maxArrows.townCenter', 'Town Center: most arrows per attack', 'num', 1, 20, 1],
  ['Combat', 'garrison.bellRadius', 'Town bell reach (tiles)', 'num', 1, 300, 1],
  ['Combat', 'garrison.volley.multiTarget', 'Volleys spread over several enemies', 'bool'], ['Combat', 'garrison.volley.veteranDamage', 'Veteran archers strengthen their extra arrow', 'bool'],
  ['Healing and retreat', 'healing.rates.castle', 'Castle healing (fraction of max HP / s)', 'num', 0, 1, 0.0025], ['Healing and retreat', 'healing.rates.fortress', 'Fortress healing', 'num', 0, 1, 0.0025],
  ['Healing and retreat', 'healing.rates.townCenter', 'Town Center healing', 'num', 0, 1, 0.0025], ['Healing and retreat', 'healing.rates.watchtower', 'Watchtower healing', 'num', 0, 1, 0.0025],
  ['Healing and retreat', 'garrison.capacityMult', 'Garrison capacity ×', 'num', 0.1, 20, 0.1], ['Healing and retreat', 'healing.monkRate', 'Monk healing (fraction / s)', 'num', 0, 1, 0.001],
  ['Healing and retreat', 'healing.passiveRegen', 'Passive battlefield regeneration (fraction / s)', 'num', 0, 1, 0.001], ['Healing and retreat', 'healing.destructionDamage', 'Damage when a stronghold falls (fraction)', 'num', 0, 1, 0.05],
  ['Healing and retreat', 'retreat.enabled', 'Automatic retreat', 'bool'],
  ['Healing and retreat', 'retreat.thresholds.0', 'Standard retreat below', 'num', 0, 0.95, 0.01], ['Healing and retreat', 'retreat.thresholds.1', 'Bronze retreat below', 'num', 0, 0.95, 0.01],
  ['Healing and retreat', 'retreat.thresholds.2', 'Silver retreat below', 'num', 0, 0.95, 0.01], ['Healing and retreat', 'retreat.thresholds.3', 'Gold retreat below', 'num', 0, 0.95, 0.01],
  ['Healing and retreat', 'healing.autoRelease', 'Release automatically when healed', 'bool'], ['Healing and retreat', 'healing.alliedStrongholds', 'Allies may use each other’s strongholds', 'bool'],
  ['Diplomacy', 'diplomacy.locked', 'Locked alliances', 'bool'], ['Diplomacy', 'diplomacy.aiAlliances', 'AI makes and breaks alliances', 'bool'], ['Diplomacy', 'diplomacy.sharedVision', 'Shared allied vision', 'bool'],
  ['Diplomacy', 'diplomacy.trading', 'Trading', 'bool'], ['Diplomacy', 'diplomacy.alliedVictory', 'Alliance victory', 'bool'],
  ['Sandbox and extras', 'respawnDefeated', 'Defeated civilizations return (sandbox)', 'bool'], ['Sandbox and extras', 'respawnDelay', 'Respawn delay (game seconds)', 'num', 30, 36000, 30],
  ['Sandbox and extras', 'omniscientStats', 'Omniscient statistics', 'bool'], ['Sandbox and extras', 'devMode', 'Developer mode (press ` in game)', 'bool'],
];
const getPath = (o: unknown, path: string): unknown => path.split('.').reduce((a: unknown, k) => (a as Record<string, unknown>)[k], o);
function setPath(o: unknown, path: string, v: unknown) { const ks = path.split('.'); const last = ks.pop()!; (ks.reduce((a: unknown, k) => (a as Record<string, unknown>)[k], o) as Record<string, unknown>)[last] = v; }

export class Menus {
  private el = $('modal');
  private dev = $('dev');
  kind = '';
  private kOpen: Record<string, boolean> = {};
  private setTab = 'game';
  private hk = newHotkeyView();
  private draft: GameSettings = defaultSettings();
  private heroSort = 'kills';
  private heroTab: 'living' | 'fallen' = 'living';
  private devTimer = 0;
  /** True while a screen that should freeze the simulation is open. */
  blocking = false;
  get isOpen() { return this.el.style.display === 'flex'; }

  constructor(private app: App) {
    this.el.addEventListener('mousedown', (e) => { if (e.target === this.el && this.app.game && this.kind !== 'gameover') this.close(); });
  }

  private open(kind: string, title: string, body: string, blocking = true, wide = false) {
    this.kind = kind;
    this.blocking = blocking;
    this.el.innerHTML = `<div class="win${wide ? ' wide' : ''}"><div class="wtitle"><span>${title}</span>${this.app.game && kind !== 'gameover' ? '<button class="x" data-a="close">✕</button>' : ''}</div><div class="wbody">${body}</div></div>`;
    this.el.style.display = 'flex';
    this.el.onclick = (e) => this.click(e);
    this.el.onchange = (e) => this.change(e);
  }
  close() { this.app.input.capture = null; if (!this.app.game) { if (this.kind !== 'main') this.mainMenu(); return; } this.el.style.display = 'none'; this.kind = ''; this.blocking = false; this.app.hud.dirty(); }
  /** Keep live screens current (called by the HUD a few times a second). */
  refresh() { if (this.kind === 'kingdom') kingdomRefresh(this.app, this.el); }
  private keep(render: () => void) {
    const body = this.el.querySelector('.wbody');
    const scroll = body?.scrollTop ?? 0;
    const openSecs = [...this.el.querySelectorAll('details')].map((x) => x.open);
    const act = document.activeElement as HTMLElement | null;
    const sel = act?.dataset.h === 'search' ? '[data-h="search"]' : '';
    render();
    this.el.querySelectorAll('details').forEach((x, i) => { if (openSecs[i] !== undefined && !x.dataset.kd) x.open = openSecs[i]; });
    const nb = this.el.querySelector('.wbody');
    if (nb) nb.scrollTop = scroll;
    if (sel) { const f = this.el.querySelector(sel) as HTMLInputElement | null; if (f) { f.focus(); f.setSelectionRange(f.value.length, f.value.length); } }
  }

  // ------------------------------------------------------------------ kingdom management
  kingdom() {
    const g = this.app.game;
    if (!g) return;
    const again = this.kind === 'kingdom';
    if (again) this.el.querySelectorAll('details[data-kd]').forEach((d) => { this.kOpen[(d as HTMLElement).dataset.kd!] = (d as HTMLDetailsElement).open; });
    const draw = () => { this.open('kingdom', 'Kingdom management', kingdomHtml(this.app, this.kOpen), false, true); kingdomRefresh(this.app, this.el); };
    if (again) this.keep(draw); else draw();
  }

  messages() {
    const g = this.app.game;
    if (!g) return;
    const rows = this.app.hud.log.slice().reverse().map((m, i) => `<tr${m.x !== undefined ? ` data-a="msggo" data-id="${this.app.hud.log.length - 1 - i}" class="link"` : ''}><td class="nowrap dim">${fmtTime(m.time)}</td><td class="mk-${m.kind}">${esc(m.msg)}</td></tr>`).join('');
    this.open('messages', 'Messages', `<table class="tbl hover compact">${rows || '<tr><td class="dim">Nothing has been announced yet.</td></tr>'}</table><p class="dim">Click a message to jump to where it happened.</p><div class="row end"><button data-a="close">Close</button></div>`, false);
  }

  // ------------------------------------------------------------------ main menu
  mainMenu() {
    const g = this.app.game;
    this.open('main', 'Kingdoms of Conquest', `<div class="mainmenu"><p class="tag">A medieval real-time strategy game of veterans, strongholds and renewable lands.</p>
      ${g ? '<button class="big" data-a="close">Return to game</button>' : ''}
      <button class="big" data-a="new">New game</button><button class="big" data-a="load">Load game</button>
      <button class="big" data-a="battlefield">Test battlefield</button><button class="big" data-a="settings">Settings &amp; keyboard shortcuts</button><button class="big" data-a="help">How to play</button></div>`);
  }

  pauseMenu() {
    this.open('pause', 'Game menu', `<div class="mainmenu"><button class="big" data-a="close">Resume</button><button class="big" data-a="save">Save game</button><button class="big" data-a="load">Load game</button>
      <button class="big" data-a="kingdom">Kingdom management</button><button class="big" data-a="settings">Settings, retreat rules &amp; shortcuts</button><button class="big" data-a="help">How to play</button>
      <button class="big" data-a="surrender">Surrender</button><button class="big" data-a="quit">Quit to main menu</button></div>`);
  }

  // ------------------------------------------------------------------ new game
  newGame() {
    const d = this.draft;
    const players = d.players.map((p, i) => `<tr><td>${i === 0 ? '<b>You</b>' : 'Computer ' + i}</td>
      <td><select data-p="${i}.civ">${CIV_IDS.map((c) => opt(c, CIVS[c].name, p.civ)).join('')}</select></td>
      <td><select data-p="${i}.color" style="background:${p.color};color:#fff">${PLAYER_COLORS.map((c) => `<option value="${c}" style="background:${c}"${c === p.color ? ' selected' : ''}>&nbsp;■■■&nbsp;</option>`).join('')}</select></td>
      <td>${i ? `<select data-p="${i}.personality">${Object.keys(PERSONALITIES).map((k) => opt(k, PERSONALITIES[k].name, p.personality)).join('')}</select>` : ''}</td>
      <td>${i ? `<select data-p="${i}.difficulty">${Object.keys(DIFFICULTIES).map((k) => opt(k, DIFFICULTIES[k].name, p.difficulty)).join('')}</select>` : ''}</td>
      <td><select data-p="${i}.team">${[0, 1, 2].map((t) => opt(String(t), t ? 'Team ' + t : 'No team', String(p.team))).join('')}</select></td></tr>`).join('');
    const sections = [...new Set(ADV.map((a) => a[0]))].map((sec) => `<details><summary>${sec}</summary><div class="advgrid">${ADV.filter((a) => a[0] === sec).map(([, path, label, kind, min, max, step]) => {
      const v = getPath(d, path);
      return kind === 'bool' ? `<label><input type="checkbox" data-s="${path}"${v ? ' checked' : ''}> ${label}</label>` : `<label>${label}<input type="number" data-s="${path}" value="${v}" min="${min}" max="${max}" step="${step}"></label>`;
    }).join('')}</div></details>`).join('');
    const civ = CIVS[d.players[0].civ];
    this.open('new', 'New game', `
      <div class="row"><label>Preset <select data-g="preset">${Object.keys(PRESETS).map((k) => opt(k, PRESETS[k].name, d.preset)).join('')}</select></label>
        <label>Game mode <select data-g="mode">${opt('conquest', 'Conquest', d.mode)}${opt('sandbox', 'Endless sandbox', d.mode)}</select></label>
        <label>Computer opponents <select data-g="ai">${[0, 1, 2, 3].map((n) => opt(String(n), String(n), String(d.players.length - 1))).join('')}</select></label>
        <label>Starting age <select data-s="startAge" data-int="1">${AGE_NAMES.map((n, i) => opt(String(i), n, String(d.startAge))).join('')}</select></label>
        <label>Resource regeneration <select data-g="regen">${[...Object.keys(REGEN_PRESETS), 'custom'].map((k) => opt(k, k === 'veryfast' ? 'Very fast' : cap(k), d.regenPreset)).join('')}</select></label></div>
      <p class="dim">${PRESETS[d.preset]?.desc ?? ''} ${d.mode === 'conquest' ? 'Conquest: eliminate every hostile civilization (allies share the victory).' : 'Endless sandbox: no victory condition — build, fight and make peace for as long as you like.'}</p>
      <table class="tbl"><tr><th>Player</th><th>Civilization</th><th>Colour</th><th>Personality</th><th>Difficulty</th><th>Alliance</th></tr>${players}</table>
      <p class="dim"><b>${civ.name}</b> — ${civ.specialty}. ${civ.bonusText.join(' · ')}.<br>Players on the same team start allied; everyone else starts at war (or neutral when AI aggression is 0).</p>
      <h4>Advanced settings</h4>${sections}
      <div id="nerr" class="err"></div>
      <div class="row end"><button data-a="defaults">Restore defaults</button><button data-a="back">Back</button><button class="primary" data-a="start">Start game</button></div>`, true, true);
  }

  /** New game: list what is wrong in plain words, mark each field at fault, open its section and scroll to the first. */
  private showProblems(errs: SettingsProblem[]) {
    this.el.querySelectorAll('.badfield').forEach((x) => x.classList.remove('badfield'));
    let first: HTMLElement | null = null;
    for (const e of errs) {
      if (!e.path) continue;
      const m = /^p(\d+)\.(\w+)$/.exec(e.path);
      const f = this.el.querySelector<HTMLElement>(m ? `[data-p="${m[1]}.${m[2]}"]` : `[data-s="${e.path}"]`);
      if (!f) continue;
      f.classList.add('badfield'); f.title = e.msg;
      const det = f.closest('details'); if (det) det.open = true;
      first ??= f;
    }
    $('nerr').innerHTML = errs.map((e) => esc(e.msg)).join('<br>');
    (first ?? $('nerr')).scrollIntoView({ block: 'center', behavior: 'smooth' });
    first?.focus({ preventScroll: true });
  }

  private change(e: Event) {
    const t = e.target as HTMLInputElement | HTMLSelectElement;
    const ds = t.dataset;
    const d = this.draft;
    t.classList.remove('badfield');
    if (this.kind === 'new') {
      if (ds.g === 'preset') this.draft = applyPreset(d, t.value);
      else if (ds.g === 'mode') d.mode = t.value as GameSettings['mode'];
      else if (ds.g === 'regen') d.regenPreset = t.value;
      else if (ds.g === 'ai') {
        const n = Number(t.value) + 1, def = defaultSettings().players;
        while (d.players.length > n) d.players.pop();
        while (d.players.length < n) { const np = { ...def[d.players.length] }; np.color = PLAYER_COLORS.find((c) => !d.players.some((p) => p.color === c)) ?? np.color; d.players.push(np); }
      } else if (ds.p) {
        const [i, k] = ds.p.split('.');
        const pl = d.players[Number(i)] as unknown as Record<string, unknown>;
        pl[k] = k === 'team' ? Number(t.value) : t.value;
        if (k === 'civ') { const c = CIVS[t.value].color; if (!d.players.some((p, j) => j !== Number(i) && p.color === c)) pl.color = c; }
      } else if (ds.s) { setPath(d, ds.s, t.type === 'checkbox' ? (t as HTMLInputElement).checked : Number(t.value)); if (!ds.int) return; }
      const scroll = this.el.querySelector('.wbody')!.scrollTop;
      const openSecs = [...this.el.querySelectorAll('details')].map((x) => x.open);
      this.newGame();
      this.el.querySelectorAll('details').forEach((x, i) => { x.open = openSecs[i]; });
      this.el.querySelector('.wbody')!.scrollTop = scroll;
      return;
    }
    const g = this.app.game;
    if (this.kind === 'kingdom' && g) { if (kingdomChange(this.app, t)) this.kingdom(); this.app.hud.dirty(); return; }
    if (this.kind === 'settings') {
      if (ds.h !== undefined || ds.hk !== undefined) { if (hotkeyChange(this.app, this.hk, t)) this.settings(); return; }
      if (ds.ui) { if (uiChange(this.app, t)) this.settings(); return; }
      if (!g) return;
      if (ds.r) { setPath(g.human.retreat, ds.r, t.type === 'checkbox' ? (t as HTMLInputElement).checked : Number(t.value) / 100); }
      else if (ds.rt) { g.human.retreat.types[ds.rt] = (t as HTMLInputElement).checked; }
      else if (ds.gs) { setPath(g.s.settings, ds.gs, (t as HTMLInputElement).checked); if (ds.gs === 'healing.autoRelease') for (const b of g.s.buildings) if (b.owner === 0) b.autoRelease = (t as HTMLInputElement).checked; if (ds.gs === 'devMode' && !(t as HTMLInputElement).checked) this.dev.style.display = 'none'; }
      this.app.hud.dirty();
    }
    if (this.kind === 'diplomacy' && g && ds.gs) { setPath(g.s.settings, ds.gs, (t as HTMLInputElement).checked); }
    if (this.kind === 'load' && ds.a === 'importfile') { const f = (t as HTMLInputElement).files?.[0]; if (f) importSave(f).then((ng) => this.app.startGame(ng)).catch((err) => alert('Import failed: ' + err.message)); }
  }

  private click(e: MouseEvent) {
    const raw = e.target as HTMLElement;
    if (this.kind === 'kingdom') { const k = raw.closest('[data-k]') as HTMLElement | null; if (k && k.tagName === 'BUTTON') { if (kingdomClick(this.app, k)) this.kingdom(); this.app.hud.dirty(); return; } }
    if (this.kind === 'settings') {
      const h = raw.closest('button[data-h]') as HTMLElement | null;
      if (h) { if (hotkeyClick(this.app, this.hk, h)) this.settings(); return; }
      const tab = raw.closest('[data-stab]') as HTMLElement | null;
      if (tab) { this.setTab = tab.dataset.stab!; this.app.input.capture = null; this.settings(); return; }
    }
    const t = raw.closest('[data-a]') as HTMLElement | null;
    if (!t) return;
    const a = t.dataset.a!, app = this.app, g = app.game;
    const id = Number(t.dataset.id ?? -1);
    switch (a) {
      case 'close': this.close(); break;
      case 'galage': this.galleryAge = Number(t.dataset.n); this.gallery(); break;
      case 'new': this.newGame(); break;
      case 'back': this.mainMenu(); break;
      case 'defaults': { const pl = this.draft.players; this.draft = defaultSettings(); this.draft.players = this.draft.players.slice(0, Math.max(1, pl.length)); this.newGame(); break; }
      case 'start': {
        const errs = settingsProblems(this.draft);
        if (errs.length) { this.showProblems(errs); break; }
        app.startGame(createGame(this.draft));
        if (this.draft.devMode) app.hud.note('Developer mode is on — press ` to open the tools.', 'info');
        break;
      }
      case 'battlefield': { const s = defaultSettings(); s.mode = 'battlefield'; s.players = s.players.slice(0, 2); s.players[0] = { ...this.draft.players[0] }; if (s.players[1].color === s.players[0].color) s.players[1].color = PLAYER_COLORS.find((c) => c !== s.players[0].color)!; app.startGame(createGame(s)); this.toggleDev(true); app.hud.note('Test battlefield: use the developer panel to spawn armies, then watch them fight.', 'info'); break; }
      case 'help': this.help(); break;
      case 'save': case 'load': this.saves(a); break;
      case 'settings': this.settings(); break;
      case 'kingdom': this.kingdom(); break;
      case 'uidefaults': resetInterface(app); this.settings(); break;
      case 'msggo': { const m = app.hud.log[id]; if (m && m.x !== undefined) { this.close(); app.centerOn(m.x, m.y!); } break; }
      case 'quit': app.quit(); break;
      case 'surrender': if (g && confirm('Surrender this game?')) { eliminate(g, g.human, true); this.close(); } break;
      case 'dosave': if (g) { const name = ((this.el.querySelector('#savename') as HTMLInputElement).value || 'Save').trim().slice(0, 40); saveGame(g, name).then(() => { app.hud.note(`Game saved as "${name}".`, 'good'); this.saves('save'); }).catch((err) => alert('Save failed: ' + err)); } break;
      case 'overwrite': if (g) saveGame(g, t.dataset.n!).then(() => { app.hud.note(`Saved over "${t.dataset.n}".`, 'good'); this.saves('save'); }); break;
      case 'doload': loadGame(t.dataset.n!).then((ng) => app.startGame(ng)).catch((err) => alert('Load failed: ' + err.message)); break;
      case 'delsave': if (confirm(`Delete the save "${t.dataset.n}"?`)) deleteSave(t.dataset.n!).then(() => this.saves(this.kind)); break;
      case 'export': if (g) exportSave(g, t.dataset.n ?? 'kingdoms'); break;
      case 'exportslot': loadGame(t.dataset.n!).then((ng) => exportSave(ng, t.dataset.n!)); break;
      case 'continue': this.close(); break;
      case 'herosort': this.heroSort = t.dataset.k!; this.heroes(); break;
      case 'herotab': this.heroTab = t.dataset.k as 'living' | 'fallen'; this.heroes(); break;
      case 'hero': if (g) { const u = g.units.get(id); if (u) { this.close(); if (u.inside) { const b = g.buildings.get(u.inside); if (b) { app.select([b.id]); app.centerOn(b.x + b.w / 2, b.y + b.h / 2); } } else { app.select([u.id]); app.centerOn(u.x, u.y); } } } break;
      // ---- diplomacy ----
      case 'ally': if (g) { dip.proposeAlliance(g, 0, id); this.diplomacy(); } break;
      case 'break': if (g) { dip.breakAlliance(g, 0, id); this.diplomacy(); } break;
      case 'war': if (g) { dip.declareWar(g, 0, id); this.diplomacy(); } break;
      case 'peace': if (g) { dip.proposePeace(g, 0, id); this.diplomacy(); } break;
      case 'send': if (g) { if (!dip.sendResources(g, 0, id, t.dataset.r as Res, 100)) app.hud.note('Not enough to send.', 'bad'); this.diplomacy(); } break;
      case 'ask': if (g) { dip.requestResources(g, id, t.dataset.r as Res); this.diplomacy(); } break;
      case 'trade': if (g) { dip.toggleTrade(g, 0, id); this.diplomacy(); } break;
      case 'help-vs': if (g) { dip.requestHelp(g, id, Number(t.dataset.e)); this.diplomacy(); } break;
      case 'offer-yes': case 'offer-no': if (g) { dip.answerOffer(g, t.dataset.k as 'alliance' | 'peace', id, a === 'offer-yes'); this.close(); } break;
      default: if (a.startsWith('dev-')) this.devAction(a.slice(4), t);
    }
  }

  // ------------------------------------------------------------------ save / load
  saves(mode: string) {
    const g = this.app.game;
    this.open(mode, mode === 'save' ? 'Save game' : 'Load game', '<p class="dim">Reading saves…</p>');
    listSaves().then((list) => {
      if (this.kind !== mode) return;
      const rows = list.map((m) => `<tr><td><b>${esc(m.name)}</b></td><td>${CIVS[m.civ]?.name ?? m.civ}</td><td>${AGE_NAMES[m.age]}</td><td>${fmtTime(m.gameTime)}</td><td>${new Date(m.savedAt).toLocaleString()}</td>
        <td class="nowrap">${mode === 'save' ? `<button data-a="overwrite" data-n="${esc(m.name)}">Overwrite</button>` : `<button class="primary" data-a="doload" data-n="${esc(m.name)}">Load</button>`}<button data-a="exportslot" data-n="${esc(m.name)}">Export</button><button data-a="delsave" data-n="${esc(m.name)}">Delete</button></td></tr>`).join('');
      const head = mode === 'save' && g
        ? `<div class="row"><input id="savename" type="text" maxlength="40" value="${esc(CIVS[g.human.civ].name)} ${fmtTime(g.s.time)}"><button class="primary" data-a="dosave">Save to new slot</button><button data-a="export" data-n="kingdoms-${Math.floor(g.s.time)}">Export to file</button></div>`
        : `<div class="row"><label class="filebtn">Import a save file… <input type="file" accept=".json" data-a="importfile"></label></div>`;
      const body = `${head}<table class="tbl">${rows ? '<tr><th>Name</th><th>Civilization</th><th>Age</th><th>Game time</th><th>Saved</th><th></th></tr>' + rows : '<tr><td class="dim">No saved games yet.</td></tr>'}</table>
        <p class="dim">Saves are stored in this browser (IndexedDB). The game autosaves every five game minutes into the “Autosave” slot. Export a file to keep a backup.</p>
        <div class="row end"><button data-a="${g ? 'close' : 'back'}">Back</button></div>`;
      this.el.querySelector('.wbody')!.innerHTML = body;
    }).catch((err) => { this.el.querySelector('.wbody')!.innerHTML = `<p class="err">Could not open the save database: ${esc(String(err))}</p><div class="row end"><button data-a="${g ? 'close' : 'back'}">Back</button></div>`; });
  }

  // ------------------------------------------------------------------ settings
  settings(tab?: string) {
    const g = this.app.game;
    if (tab) this.setTab = tab;
    if (!g && this.setTab === 'game') this.setTab = 'interface';
    const ui = this.app.ui;
    const tabs: [string, string][] = [['game', 'Game'], ['interface', 'Interface'], ['graphics', 'Graphics'], ['audio', 'Audio'], ['hotkeys', 'Keyboard shortcuts']];
    const strip = `<div class="tabs">${tabs.filter(([k]) => g || k !== 'game').map(([k, n]) => `<button class="${this.setTab === k ? 'on' : ''}" data-stab="${k}">${n}</button>`).join('')}</div>`;
    let body = '';
    if (this.setTab === 'interface') body = interfaceHtml(ui);
    else if (this.setTab === 'graphics') body = graphicsHtml(ui);
    else if (this.setTab === 'audio') body = audioHtml(ui);
    else if (this.setTab === 'hotkeys') body = hotkeysHtml(this.app, this.hk);
    else if (g) {
      const r = g.human.retreat, s = g.s.settings;
      const types = Object.keys(UNITS).filter((t) => UNITS[t].military && (!UNITS[t].unique || UNITS[t].unique === g.human.civ));
      body = `<h4>Automatic retreat (your own rule)</h4>
      <p class="dim">When enabled, wounded soldiers stop fighting, fall back to the nearest stronghold with room, garrison and heal. Any manual order overrides it; individual soldiers can be set to always / never retreat from the command panel. This rule is separate from the advisors' veteran protection (Kingdom management → Military campaign).</p>
      <div class="advgrid"><label><input type="checkbox" data-r="enabled"${r.enabled ? ' checked' : ''}> <b>Enable automatic retreat</b></label>
        <label><input type="checkbox" data-gs="healing.autoRelease"${s.healing.autoRelease ? ' checked' : ''}> Leave strongholds once fully healed</label>
        ${RANK_NAMES.map((n, i) => `<label><input type="checkbox" data-r="ranks.${i}"${r.ranks[i] ? ' checked' : ''}> <span class="sw" style="background:${RANK_COLORS[i]}"></span> ${n} retreat below <input type="number" min="0" max="95" step="1" value="${Math.round(r.thresholds[i] * 100)}" data-r="thresholds.${i}" class="short"> %</label>`).join('')}</div>
      <details><summary>Unit types that obey the retreat rule</summary><div class="advgrid">${types.map((t) => `<label><input type="checkbox" data-rt="${t}"${r.types[t] !== false ? ' checked' : ''}> ${UNITS[t].name}</label>`).join('')}</div></details>
      <h4>Developer</h4>
      <div class="advgrid"><label><input type="checkbox" data-gs="devMode"${s.devMode ? ' checked' : ''}> Developer mode (developer tools shortcut: <kbd>\`</kbd> by default)</label></div>`;
    }
    const draw = () => this.open('settings', 'Settings', `${strip}${body}<div class="row end"><button data-a="${g ? 'close' : 'back'}">Done</button></div>`, true, true);
    if (this.kind === 'settings') this.keep(draw); else draw();
  }

  // ------------------------------------------------------------------ diplomacy
  diplomacy() {
    const g = this.app.game;
    if (!g) return;
    const s = g.s, me = dip.militaryStrength(g, 0);
    const enemiesOfMine = s.players.filter((p) => p.alive && g.hostile(0, p.id));
    const rows = s.players.filter((p) => p.id !== 0).map((p) => {
      const rel = s.diplo[0][p.id], st = s.ai[p.id];
      const known = s.settings.omniscientStats || g.allied(0, p.id);
      const str = dip.militaryStrength(g, p.id);
      const op = st ? st.opinion[0] : 0;
      const mood = op > 30 ? 'Friendly' : op > 8 ? 'Warm' : op > -8 ? 'Indifferent' : op > -30 ? 'Wary' : 'Hostile';
      let acts = '';
      if (!p.alive) acts = '<span class="dim">Eliminated</span>';
      else {
        if (rel === 'ally') acts += `<button data-a="break" data-id="${p.id}">Break alliance</button>`;
        else acts += `<button data-a="ally" data-id="${p.id}">Propose alliance</button>`;
        if (rel === 'war') acts += `<button data-a="peace" data-id="${p.id}">Request peace</button>`; else acts += `<button data-a="war" data-id="${p.id}">Declare war</button>`;
        if (rel !== 'war') acts += `<button data-a="trade" data-id="${p.id}">${dip.tradeIndex(g, 0, p.id) >= 0 ? 'End trade agreement' : 'Trade agreement'}</button>`;
        acts += `<br><span class="dim">Send 100:</span> ${RES.map((r) => `<button class="mini" data-a="send" data-r="${r}" data-id="${p.id}">${r}</button>`).join('')}`;
        if (rel === 'ally') {
          acts += `<br><span class="dim">Request 200:</span> ${RES.map((r) => `<button class="mini" data-a="ask" data-r="${r}" data-id="${p.id}">${r}</button>`).join('')}`;
          if (enemiesOfMine.length) acts += `<br><span class="dim">Call to arms against:</span> ${enemiesOfMine.filter((e2) => e2.id !== p.id).map((e2) => `<button class="mini" data-a="help-vs" data-e="${e2.id}" data-id="${p.id}">${esc(e2.name)}</button>`).join('')}`;
        }
      }
      return `<tr><td><span class="sw" style="background:${p.color}"></span> <b>${esc(p.name)}</b><br><span class="dim">${p.isAI ? PERSONALITIES[p.personality].name + ' · ' + DIFFICULTIES[p.difficulty].name : ''}</span></td>
        <td class="rel-${rel}">${rel === 'ally' ? 'Allied' : rel === 'war' ? 'At war' : 'Neutral'}</td><td>${p.alive ? mood : '—'}</td>
        <td>${!p.alive ? '—' : known ? Math.round(str) : str > me * 1.3 ? 'Stronger' : str < me * 0.7 ? 'Weaker' : 'Comparable'}</td><td>${acts}</td></tr>`;
    }).join('');
    const others = s.players.filter((p) => p.id !== 0 && p.alive);
    let web = '';
    for (let i = 0; i < others.length; i++) for (let j = i + 1; j < others.length; j++) { const r = s.diplo[others[i].id][others[j].id]; web += `<span class="rel-${r}">${esc(others[i].name)} – ${esc(others[j].name)}: ${r === 'ally' ? 'allied' : r === 'war' ? 'at war' : 'neutral'}</span> &nbsp; `; }
    this.open('diplomacy', 'Diplomacy', `${s.players.length < 2 ? '<p class="dim">There are no other civilizations in this game.</p>' : `<table class="tbl"><tr><th>Civilization</th><th>Relationship</th><th>Attitude</th><th>Military</th><th>Actions</th></tr>${rows}</table>`}
      ${web ? `<p class="dim">Between the others: ${web}</p>` : ''}
      <p class="dim">Your military strength: ${Math.round(me)}. ${s.settings.diplomacy.locked ? '<b>Alliances are locked in this game.</b>' : 'Gifts improve attitudes; attacks and broken alliances sour them. Trade agreements need a Market on both sides and pay gold every minute.'}</p>
      <div class="advgrid"><label><input type="checkbox" data-gs="diplomacy.sharedVision"${s.settings.diplomacy.sharedVision ? ' checked' : ''}> Share vision with allies</label>
      <label><input type="checkbox" data-gs="healing.alliedStrongholds"${s.settings.healing.alliedStrongholds ? ' checked' : ''}> Allies may heal in each other's strongholds</label></div>
      <div class="row end"><button data-a="close">Close</button></div>`, false, true);
  }

  offer(kind: 'alliance' | 'peace', from: number) {
    const g = this.app.game;
    if (!g || this.kind === 'gameover') return;
    const p = g.s.players[from];
    this.app.sound.world('diplomacy', 0, 0);
    this.open('offer', kind === 'alliance' ? 'An offer of alliance' : 'An offer of peace', `<p><span class="sw" style="background:${p.color}"></span> <b>${esc(p.name)}</b> ${kind === 'alliance' ? 'proposes an alliance with you.' : 'asks to end the war with you.'}</p>
      <div class="row end"><button data-a="offer-no" data-k="${kind}" data-id="${from}">Decline</button><button class="primary" data-a="offer-yes" data-k="${kind}" data-id="${from}">Accept</button></div>`);
  }

  // ------------------------------------------------------------------ technology tree
  techTree() {
    const g = this.app.game;
    if (!g) return;
    const p = g.human;
    let h = `<p>You are in the <b>${AGE_NAMES[p.age]}</b>. ${p.age < 2 ? `Next: ${AGE_NAMES[p.age + 1]} — ${costHtml(AGES[p.age + 1].cost, g)} at a Town Center.` : 'This is the final age: keep researching, expanding and fighting.'}</p>`;
    for (let age = 0; age < 3; age++) {
      h += `<h4>${AGE_NAMES[age]}</h4><div class="techrow"><b>Units:</b> ${Object.keys(UNITS).filter((t) => UNITS[t].age === age && UNITS[t].cls !== 'animal' && (!UNITS[t].unique || UNITS[t].unique === p.civ)).map((t) => `<span class="chip${age <= p.age ? ' ok' : ''}" data-tip="${esc(`<b>${UNITS[t].name}</b><br>${costHtml(UNITS[t].cost)}<br>${UNITS[t].desc}`)}"><img src="${unitIcon(t, p.color)}">${UNITS[t].name}</span>`).join('')}</div>
        <div class="techrow"><b>Buildings:</b> ${Object.keys(BUILDINGS).filter((t) => BUILDINGS[t].age === age).map((t) => `<span class="chip${age <= p.age ? ' ok' : ''}" data-tip="${esc(`<b>${BUILDINGS[t].name}</b><br>${costHtml(BUILDINGS[t].cost)}<br>${BUILDINGS[t].desc}`)}">${BUILDINGS[t].name}</span>`).join('')}</div>
        <div class="techrow"><b>Technologies:</b> ${Object.keys(TECHS).filter((t) => TECHS[t].age === age).map((t) => `<span class="chip${p.techs[t] ? ' done' : age <= p.age ? ' ok' : ''}" data-tip="${esc(`<b>${TECHS[t].name}</b> (${BUILDINGS[TECHS[t].building].name})<br>${costHtml(TECHS[t].cost)}<br>${TECHS[t].desc}`)}">${p.techs[t] ? '✓ ' : ''}${TECHS[t].name}</span>`).join('') || '<span class="dim">none</span>'}</div>`;
    }
    h += `<p class="dim">Gold border = researched · bright = available in your current age · dim = locked. Hover for details. Technologies apply to existing and future units; unit upgrades keep every soldier's name, kills and rank.</p><div class="row end"><button data-a="close">Close</button></div>`;
    this.open('tech', 'Technology tree', h, false, true);
  }

  // ------------------------------------------------------------------ Hall of Heroes
  heroes() {
    const g = this.app.game;
    if (!g) return;
    const tabs = `<div class="tabs"><button class="${this.heroTab === 'living' ? 'on' : ''}" data-a="herotab" data-k="living">Hall of Heroes</button><button class="${this.heroTab === 'fallen' ? 'on' : ''}" data-a="herotab" data-k="fallen">Fallen Heroes</button></div>`;
    let body: string;
    if (this.heroTab === 'living') {
      const list = g.s.units.filter((u) => u.owner === 0 && !u.dead && UNITS[u.type].military);
      const key: Record<string, (u: Unit) => number | string> = { kills: (u) => -u.kills, rank: (u) => -(u.rank * 1e6 + u.kills), type: (u) => UNITS[u.type].name, damage: (u) => -u.dmgDealt, time: (u) => u.born };
      const f = key[this.heroSort];
      list.sort((a, b) => { const x = f(a), y = f(b); return x < y ? -1 : x > y ? 1 : b.kills - a.kills; });
      const th = (k: string, label: string) => `<th><a data-a="herosort" data-k="${k}" class="${this.heroSort === k ? 'on' : ''}">${label}${this.heroSort === k ? ' ▾' : ''}</a></th>`;
      body = `<table class="tbl hover"><tr><th></th><th>Name</th>${th('rank', 'Rank')}${th('type', 'Unit')}${th('kills', 'Kills')}${th('damage', 'Damage dealt')}${th('time', 'Time alive')}<th>Health</th><th>Next rank</th></tr>` +
        list.slice(0, 150).map((u) => { const st = unitStats(g, u); const t = g.s.settings.veteran.thresholds; return `<tr data-a="hero" data-id="${u.id}"><td><img class="hp" style="border-color:${RANK_COLORS[u.rank]}" src="${unitIcon(u.type, g.human.color, u.rank)}"></td><td><b>${esc(u.name)}</b>${u.inside ? ' <span class="dim">(garrisoned)</span>' : ''}</td><td style="color:${RANK_COLORS[u.rank]}">${RANK_NAMES[u.rank]}</td><td>${UNITS[u.type].name}</td><td>${u.kills}</td><td>${Math.round(u.dmgDealt)}</td><td>${fmtTime(g.s.time - u.born)}</td><td>${Math.ceil(u.hp)}/${st.maxHp}</td><td>${u.rank < 3 ? t[u.rank] - u.kills + ' kills' : '—'}</td></tr>`; }).join('') + '</table>' +
        (list.length ? `<p class="dim">${list.length} living soldiers${list.length > 150 ? ' (top 150 shown)' : ''}. Click a soldier to select it and jump to its location.</p>` : '<p class="dim">You have no soldiers yet.</p>');
    } else {
      const list = g.s.fallen.slice().sort((a, b) => b.kills - a.kills);
      body = list.length ? `<table class="tbl"><tr><th></th><th>Name</th><th>Rank</th><th>Unit</th><th>Final kills</th><th>Survived</th><th>Fell at</th></tr>` + list.map((f) => `<tr><td><img class="hp" style="border-color:${RANK_COLORS[f.rank]}" src="${unitIcon(f.type, g.human.color, f.rank)}"></td><td><b>${esc(f.name)}</b></td><td style="color:${RANK_COLORS[f.rank]}">${RANK_NAMES[f.rank]}</td><td>${UNITS[f.type]?.name ?? f.type}</td><td>${f.kills}</td><td>${fmtTime(f.lived)}</td><td>${fmtTime(f.diedAt)}</td></tr>`).join('') + '</table>' : '<p class="dim">No veterans have fallen. Long may it last.</p>';
    }
    this.open('heroes', 'Hall of Heroes', tabs + body + '<div class="row end"><button data-a="close">Close</button></div>', false, true);
  }

  // ------------------------------------------------------------------ statistics
  private statsTable(g: Game, full: boolean): string {
    const s = g.s;
    const cols = s.players;
    const data = cols.map((p) => {
      let pop = 0, vil = 0, mil = 0, top = 0;
      const rk = [0, 0, 0, 0];
      for (const u of s.units) { if (u.owner !== p.id || u.dead) continue; pop++; if (u.type === 'villager') vil++; else if (UNITS[u.type].military) { mil++; rk[u.rank]++; if (u.kills > top) top = u.kills; } }
      return { p, pop, vil, mil, rk, top: Math.max(top, p.stats.topKills), str: Math.round(dip.militaryStrength(g, p.id)) };
    });
    const sum = (r: Record<Res, number>) => Math.round(r.food + r.wood + r.gold + r.stone);
    const rows: [string, (d: (typeof data)[0]) => string | number][] = [
      ['Total population', (d) => d.pop], ['Villagers', (d) => d.vil], ['Military', (d) => d.mil], ['Military strength', (d) => d.str],
      ['Bronze soldiers', (d) => d.rk[1]], ['Silver soldiers', (d) => d.rk[2]], ['Gold soldiers', (d) => d.rk[3]], ['Highest individual kills', (d) => d.top],
      ['Resources gathered', (d) => sum(d.p.stats.gathered)], ['Resources spent', (d) => sum(d.p.stats.spent)], ['Units trained', (d) => d.p.stats.trained],
      ['Enemy units defeated', (d) => d.p.stats.kills], ['Units lost', (d) => d.p.stats.losses], ['Buildings constructed', (d) => d.p.stats.built],
      ['Buildings destroyed', (d) => d.p.stats.razed], ['Buildings lost', (d) => d.p.stats.lostBuildings], ['Health restored', (d) => Math.round(d.p.stats.healed)],
      ['Current age', (d) => AGE_NAMES[d.p.age]], ['Reached Feudal Age', (d) => (d.p.stats.ageTimes[1] >= 0 ? fmtTime(d.p.stats.ageTimes[1]) : '—')], ['Reached Castle Age', (d) => (d.p.stats.ageTimes[2] >= 0 ? fmtTime(d.p.stats.ageTimes[2]) : '—')],
      ['Time in Dark Age', (d) => fmtTime((d.p.stats.ageTimes[1] >= 0 ? d.p.stats.ageTimes[1] : s.time) - 0)],
      ['Time in Feudal Age', (d) => (d.p.stats.ageTimes[1] < 0 ? '—' : fmtTime((d.p.stats.ageTimes[2] >= 0 ? d.p.stats.ageTimes[2] : s.time) - d.p.stats.ageTimes[1]))],
      ['Time in Castle Age', (d) => (d.p.stats.ageTimes[2] < 0 ? '—' : fmtTime(s.time - d.p.stats.ageTimes[2]))],
    ];
    const known = (p: (typeof cols)[0]) => full || p.id === 0 || s.settings.omniscientStats || g.allied(0, p.id);
    return `<table class="tbl"><tr><th></th>${data.map((d) => `<th><span class="sw" style="background:${d.p.color}"></span> ${esc(d.p.name)}${d.p.alive ? '' : ' ✝'}</th>`).join('')}</tr>${rows.map(([label, f]) => `<tr><td>${label}</td>${data.map((d) => `<td>${known(d.p) ? f(d) : '?'}</td>`).join('')}</tr>`).join('')}</table>`;
  }

  stats(full: boolean) {
    const g = this.app.game;
    if (!g) return;
    this.open('stats', 'Civilization statistics', this.statsTable(g, full) + `<p class="dim">Game time ${fmtTime(g.s.time)}. ${full || g.s.settings.omniscientStats ? '' : 'Details of civilizations that are not your allies stay hidden (enable “Omniscient statistics” in a new game to see everything).'}</p><div class="row end"><button data-a="close">Close</button></div>`, false, true);
  }

  gameOver(won: boolean) {
    const g = this.app.game;
    if (!g) return;
    this.app.sound.stinger(won ? 'victory' : 'defeat');
    this.open('gameover', won ? 'Victory!' : 'Defeat', `<p class="tag">${won ? 'Every hostile civilization has fallen. The realm is yours.' : 'Your kingdom has been conquered.'}</p><h4>Post-game summary</h4>${this.statsTable(g, true)}
      <div class="row end"><button data-a="quit">Main menu</button><button class="primary" data-a="continue">${won ? 'Continue playing' : 'Keep watching'}</button></div>`, true, true);
  }

  // ------------------------------------------------------------------ help
  help() {
    const app = this.app;
    const k = (keys: string, what: string) => `<tr><td class="nowrap">${keys}</td><td>${what}</td></tr>`;
    // the shortcut tables are generated from the active profile, so they are always current
    const binds = app.keys.binds();
    const table = (ctxs: string[], title: string) => {
      const rows: string[] = [];
      for (const c of ctxs) for (const combo of Object.keys(binds[c as keyof typeof binds] ?? {})) { const a = ACTION_MAP.get(binds[c as keyof typeof binds][combo]); if (a && !/^group\./.test(a.id)) rows.push(k(`<kbd>${esc(comboLabel(combo))}</kbd>`, esc(a.name))); }
      return rows.length ? `<h4>${title}</h4><table class="tbl keys compact">${rows.join('')}</table>` : '';
    };
    void activeContexts; void keysFor; void KEY_CTXS;
    this.open('help', 'How to play', `<div class="cols"><div>
      <h4>The basics</h4><p>Gather <b>food, wood, gold and stone</b> with villagers, construct buildings, advance through the Dark, Feudal and Castle Ages, and raise an army. There is <b>no population limit</b>.</p>
      <h4>Veterans</h4><p>Every soldier keeps a lifetime kill count. At <b>25 / 50 / 100</b> kills he becomes <span style="color:${RANK_COLORS[1]}">Bronze</span>, <span style="color:${RANK_COLORS[2]}">Silver</span> and <span style="color:${RANK_COLORS[3]}">Gold</span> — with exactly 2×, 3× and 4× base health and attack. Promotion keeps his current health percentage.</p>
      <h4>Strongholds</h4><p>Right-click a Castle, Fortress, Town Center or Watchtower to garrison soldiers. Inside they cannot be attacked and heal a percentage of their maximum health every second (Castle 2%, Fortress 1.5%, Town Center 1%, Watchtower 0.5%).</p>
      <p><b>The town bell.</b> When raiders come, select a Town Center and ring its bell (the <i>Ring bell</i> button). Your villagers within 24 tiles drop their work and run inside, where they are safe. Every five villagers inside add one arrow to the Town Center's fire — two arrows with 5, three with 10, four with 15, which is all it holds. If it is full, the rest make for another stronghold nearby. Press the button again for the <i>all clear</i>: they come out and go back to exactly what they were doing.</p>
      <p><b>Archers on the walls.</b> Every defensive building fires one arrow per attack. A Fortress or Castle fires one more for each quarter of its garrison filled with archers, crossbowmen or longbowmen — two arrows at 25%, three at 50%, four at 75% and five when it is full of them (5, 10, 15 and 20 archers in a Fortress; 8, 15, 23 and 30 in a Castle). The arrows spread over nearby enemies, soldiers first. Other soldiers and villagers inside do not count, a veteran archer counts once, the rate of fire does not change, and kills go to the building, not to the archers. A Watchtower always fires one arrow. Select the building to see its archers, arrows and what the next arrow needs. The Defense advisor can do this for you: <i>Staff defensive buildings</i> in Kingdom management (off unless you switch it on).</p>
      <h4>Kingdom management</h4><p>Open <b>Kingdom</b> in the top bar to hand jobs to advisors: the economy, army production, a campaign against one enemy, defense, research and age advancement. Each can be switched on and off separately, they pay for everything exactly as you do, and any unit you command yourself obeys you first. Select units and use the <b>Advisors</b> tab to assign them or to reserve them for manual control.</p>
      <h4>Renewable land</h4><p>Trees regrow, new gold and stone deposits appear, animals return and berry bushes replenish. Villagers can plant trees.</p>
      <h4>Mouse</h4><table class="tbl keys compact">${k('Left-click', 'Select')}${k('Drag', 'Box select (soldiers first; buildings of one kind if no units)')}${k('Shift + click', 'Add / remove from selection (units, or buildings of the same kind)')}${k('Double-click', 'Select all of that type on screen')}${k('Right-click', 'Move · attack · gather · build · repair · garrison · set rally point')}${k('Shift + right-click', 'Queue commands')}${k('Shift / Ctrl-click a unit button', `Train five / ${app.ui.batchLarge}`)}${k('Wheel', 'Zoom')}${k('Middle-drag / arrows / screen edge', 'Scroll the map')}${k('<kbd>Esc</kbd>', 'Cancel / deselect / menu')}</table></div><div>
      <p class="dim">Shortcuts below are your current profile (<b>${esc(app.keys.active)}</b>). Change any of them in <b>Settings → Keyboard shortcuts</b>; the same key can do different things for villagers, soldiers and each kind of building.</p>
      ${table(['global', 'camera', 'automation'], 'Always available')}${table(['villager'], 'With villagers selected')}${table(['military'], 'With soldiers selected')}${table(['townCenter', 'milBuilding', 'defBuilding', 'garrison'], 'With a building selected')}
      <h4>Control groups</h4><table class="tbl keys compact">${k('<kbd>Ctrl</kbd> or <kbd>⌥</kbd> + <kbd>0-9</kbd>', 'Assign')}${k('<kbd>0-9</kbd>', 'Select (twice to centre)')}${k('<kbd>⇧</kbd> + <kbd>0-9</kbd>', 'Add to selection')}</table></div></div>
      <div class="row end"><button data-a="settings">Settings &amp; shortcuts</button><button data-a="${this.app.game ? 'close' : 'back'}">Back</button></div>`, true, true);
  }

  /** The age whose buildings the sprite gallery shows (0 Dark, 1 Feudal, 2 Castle). */
  private galleryAge = 2;
  /** Developer aid: every sprite on one page. */
  gallery() {
    const g = this.app.game;
    if (!g) return;
    const col = g.human.color, foe = g.s.players[1]?.color ?? '#2f62c9';
    const img = (c: HTMLCanvasElement, h: number) => `<img src="${c.toDataURL()}" style="height:${h}px;background:#5f8f48;margin:2px;border-radius:3px">`;
    let h = '<h4>Units — strips: base (idle, breathing, walk ×8), attack (guard, wind-up, strike, follow-through, recover), death (hit, knees go, falling, impact, lying); Standard, then Gold</h4>';
    for (const t of Object.keys(UNITS)) h += `<div><b>${UNITS[t].name}</b><br>${['base', 'attack', 'death'].map((st) => img(unitStrip(t, col, 0, st), 64)).join('')}${UNITS[t].military ? '<br>' + ['base', 'attack', 'death'].map((st) => img(unitStrip(t, foe, 3, st), 64)).join('') : ''}</div>`;
    h += '<h4>Villager at work (chop, mine, farm, build, gather), then hunting</h4>' + STRIPS.filter((st) => st in WORK).map((st) => img(unitStrip('villager', col, 0, st), 64)).join('<br>') + '<br>' + img(unitStrip('villager', col, 0, 'base', 'huntspear'), 64) + img(unitStrip('villager', col, 0, 'attack', 'huntspear'), 64);
    h += '<h4>Ranks side by side</h4>' + ['swordsman', 'archer', 'knight', 'spearman', 'monk'].map((t) => [0, 1, 2, 3].map((r) => img(unitPortrait(t, col, r), 80)).join('')).join('<br>');
    const age = this.galleryAge, bimg = (c: HTMLCanvasElement) => img(c, Math.round((c.height / 2) * 0.8));
    h += `<h4>Buildings by civilization (sound, battered, ruined, construction stages) — ${['<b>Dark Age</b>', '<b>Feudal Age</b>', '<b>Castle Age</b>'][age]} ${[0, 1, 2].map((a) => `<button data-a="galage" data-n="${a}"${a === age ? ' class="primary"' : ''}>${['Dark', 'Feudal', 'Castle'][a]}</button>`).join('')}</h4>`;
    for (const civ of CIV_IDS) { h += `<div><b>${CIVS[civ].name}</b><br>`; for (const t of Object.keys(BUILDINGS)) h += bimg(buildingSprite(t, civ, CIVS[civ].color, 0, '', age)); h += '</div>'; }
    h += '<div>' + [0, 1, 2].map((st) => bimg(constructionSprite('barracks', 'english', col, st, age))).join('') + [1, 2].map((d) => bimg(buildingSprite('barracks', 'english', col, d, '', age))).join('') + [1, 2].map((d) => bimg(buildingSprite('castle', 'english', col, d, '', age))).join('') + '</div>';
    h += '<h4>Trees and resources</h4>' + [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((v) => img(treeSprite(v, 0, true), 120)).join('') + ['gold', 'stone', 'berries', 'carcass'].map((n) => img(nodeSprite(n, 0, false), 64)).join('');
    this.open('gallery', 'Sprite gallery', h + '<div class="row end"><button data-a="close">Close</button></div>', false, true);
  }

  // ------------------------------------------------------------------ developer panel
  toggleDev(on?: boolean) {
    const show = on ?? this.dev.style.display !== 'block';
    this.dev.style.display = show ? 'block' : 'none';
    clearInterval(this.devTimer);
    if (show) { this.renderDev(); this.dev.onclick = (e) => this.click(e); this.dev.onchange = () => this.readDev(); this.devTimer = window.setInterval(() => this.devInfo(), 500); }
  }
  private readDev() {
    const q = (id: string) => this.dev.querySelector('#' + id) as HTMLSelectElement | HTMLInputElement;
    const sp = this.app.spawn;
    sp.type = q('dv-type').value; sp.owner = Number(q('dv-owner').value); sp.rank = Number(q('dv-rank').value); sp.count = Math.max(1, Math.min(500, Number(q('dv-count').value) || 1));
    const g = this.app.game;
    if (!g) return;
    const d = g.s.settings.dev;
    d.noAiAttacks = (q('dv-noatk') as HTMLInputElement).checked; d.instantBuild = (q('dv-instant') as HTMLInputElement).checked; d.noAi = (q('dv-noai') as HTMLInputElement).checked;
    const fogOn = !(q('dv-nofog') as HTMLInputElement).checked;
    if (g.s.settings.fog !== fogOn) { g.s.settings.fog = fogOn; }
    this.app.showPaths = (q('dv-paths') as HTMLInputElement).checked;
  }
  private renderDev() {
    const g = this.app.game;
    if (!g) return;
    const sp = this.app.spawn, d = g.s.settings.dev;
    this.dev.innerHTML = `<div class="wtitle"><span>Developer tools</span><button class="x" data-a="dev-close">✕</button></div>
      <div id="dv-info" class="mono"></div>
      <b>Resources</b><div class="row"><button data-a="dev-res" data-n="1000">+1,000 each</button><button data-a="dev-res" data-n="10000">+10,000 each</button></div>
      <b>Spawn units</b><div class="row"><select id="dv-type">${Object.keys(UNITS).map((t) => opt(t, UNITS[t].name, sp.type)).join('')}</select><select id="dv-owner">${g.s.players.map((p) => opt(String(p.id), esc(p.name), String(sp.owner))).join('')}</select></div>
      <div class="row"><select id="dv-rank">${RANK_NAMES.map((n, i) => opt(String(i), n, String(sp.rank))).join('')}</select><input id="dv-count" type="number" min="1" max="500" value="${sp.count}" class="short"><button data-a="dev-spawn">Click map to spawn</button></div>
      <div class="row"><button data-a="dev-battle" data-n="20">Battle 20 v 20</button><button data-a="dev-battle" data-n="100">100 v 100</button><button data-a="dev-battle" data-n="500">500 v 500</button></div>
      <b>Selected units</b><div class="row">Kills: ${[24, 25, 49, 50, 99, 100].map((n) => `<button class="mini" data-a="dev-kills" data-n="${n}">${n}</button>`).join('')}</div>
      <div class="row">Health: ${[10, 25, 50, 100].map((n) => `<button class="mini" data-a="dev-hp" data-n="${n}">${n}%</button>`).join('')}<button class="mini" data-a="dev-promote">Promote</button><button class="mini" data-a="dev-kill">Destroy</button></div>
      <b>World</b><div class="row"><button data-a="dev-age">Advance my age</button><button data-a="dev-reveal">Reveal map</button><button data-a="dev-regen">Trigger regeneration</button></div>
      <div class="row"><button data-a="dev-gallery">Sprite gallery</button><button data-a="dev-finish">Finish my buildings</button><button data-a="dev-heal">Test healing: wound selection</button></div>
      <div class="row">Speed: ${[0.5, 1, 2, 3, 5].map((n) => `<button class="mini" data-a="dev-speed" data-n="${n}">${n}×</button>`).join('')}</div>
      <label><input type="checkbox" id="dv-nofog"${g.s.settings.fog ? '' : ' checked'}> Disable fog of war</label><label><input type="checkbox" id="dv-noatk"${d.noAiAttacks ? ' checked' : ''}> Disable AI attacks</label>
      <label><input type="checkbox" id="dv-noai"${d.noAi ? ' checked' : ''}> Freeze AI completely</label><label><input type="checkbox" id="dv-instant"${d.instantBuild ? ' checked' : ''}> Instant construction</label>
      <label><input type="checkbox" id="dv-paths"${this.app.showPaths ? ' checked' : ''}> Show paths of selected units</label>
      <b>Force diplomacy (you ↔ them)</b>${g.s.players.filter((p) => p.id !== 0).map((p) => `<div class="row"><span class="sw" style="background:${p.color}"></span>${['ally', 'neutral', 'war'].map((r) => `<button class="mini" data-a="dev-dip" data-id="${p.id}" data-r="${r}">${r}</button>`).join('')}<button class="mini" data-a="dev-ai" data-id="${p.id}">Inspect AI</button></div>`).join('')}
      <pre id="dv-ai" class="mono"></pre>
      <p class="dim">Gameplay numbers live in <code>src/config/*.ts</code>; the dev server reloads the page when you save one.</p>`;
    this.devInfo();
  }
  private devInfo() {
    const g = this.app.game, el = this.dev.querySelector('#dv-info');
    if (!g || !el) return;
    el.textContent = `${this.app.fps} fps · draw ${this.app.renderer.drawMs.toFixed(1)} ms · tick ${g.lastTickMs.toFixed(2)} ms · ${g.s.units.length} units · ${g.s.buildings.length} buildings · ${g.s.projectiles.length} projectiles\ndrawn ${this.app.renderer.drawn} · path searches ${g.paths.searches} (${g.paths.expanded} nodes) · game time ${fmtTime(g.s.time)}`;
  }
  private devAction(a: string, t: HTMLElement) {
    const app = this.app, g = app.game;
    if (!g) return;
    const n = Number(t.dataset.n ?? 0), id = Number(t.dataset.id ?? 0);
    const sel = app.selUnits();
    switch (a) {
      case 'close': this.toggleDev(false); break;
      case 'res': for (const r of RES) g.human.res[r] += n; break;
      case 'spawn': this.readDev(); app.mode = { t: 'target', cmd: 'spawn' }; break;
      case 'battle': {
        const w = app.toWorld(app.vw / 2, app.vh / 2);
        const foe = g.s.players.find((p) => p.id !== 0 && p.alive);
        if (!foe) { app.hud.note('There is no opponent in this game.', 'bad'); break; }
        if (!g.hostile(0, foe.id)) dip.setDiplo(g, 0, foe.id, 'war');
        const types = ['swordsman', 'spearman', 'archer', 'knight', 'crossbowman', 'lightCavalry'];
        const side = Math.ceil(Math.sqrt(n));
        for (let i = 0; i < n * 2; i++) {
          const mine = i < n, k = mine ? i : i - n;
          const x = w.x + (mine ? -8 - (k % side) : 8 + (k % side)), y = w.y - side / 2 + Math.floor(k / side);
          const f = g.nearestFree(x, y, 0, 12);
          if (f) { const u = spawnHelper(g, types[k % types.length], mine ? 0 : foe.id, f.x, f.y); if (!mine) u.order = { t: 'amove', x: w.x - 8, y: w.y, gx: w.x - 8, gy: w.y }; else u.order = { t: 'amove', x: w.x + 8, y: w.y, gx: w.x + 8, gy: w.y }; }
        }
        g.rebuildGrid();
        break;
      }
      case 'kills': for (const u of sel) setKills(g, u, n); break;
      case 'hp': for (const u of sel) u.hp = Math.max(1, (unitStats(g, u).maxHp * n) / 100); break;
      case 'heal': for (const u of sel) u.hp = Math.max(1, unitStats(g, u).maxHp * 0.2); app.hud.note('Selection wounded to 20%: right-click a stronghold to watch them heal.', 'info'); break;
      case 'promote': for (const u of sel) if (u.rank < 3 && UNITS[u.type].military) { u.kills = Math.max(u.kills, g.s.settings.veteran.thresholds[u.rank]); applyRank(g, u, rankFor(u.kills, g.s.settings), true); } break;
      case 'kill': for (const u of sel) killUnit(g, u, null); for (const bid of app.sel.slice()) { const b = g.buildings.get(bid); if (b) destroyBuilding(g, b); } break;
      case 'age': advanceAge(g, 0); break;
      case 'reveal': g.s.settings.dev.revealed = !g.s.settings.dev.revealed; break;
      case 'regen': spawnDeposit(g, 'gold'); spawnDeposit(g, 'stone'); spawnAnimals(g, 'deer', 4); spawnAnimals(g, 'boar', 1); for (const i of g.s.stumps) g.s.treeRegrow[i] = 0; for (const nd of g.s.nodes) if (nd.type === 'berries') { nd.amount = nd.max; nd.regrowAt = 0; } app.hud.note('Regeneration triggered: stumps regrow, new deposits and animals appear.', 'good'); break;
      case 'gallery': this.gallery(); break;
      case 'finish': for (const b of g.s.buildings) if (b.owner === 0 && b.progress < 1) { completeBuilding(g, b); b.hp = buildingMaxHp(g, b); } break;
      case 'speed': app.setSpeed(n); break;
      case 'dip': dip.setDiplo(g, 0, id, t.dataset.r as 'ally'); break;
      case 'ai': { const st = g.s.ai[id], p = g.s.players[id]; (this.dev.querySelector('#dv-ai') as HTMLElement).textContent = st ? `${p.name} — ${p.personality}/${p.difficulty}\nmode ${st.mode} · target ${st.targetPlayer >= 0 ? g.s.players[st.targetPlayer].name : '—'} · age ${AGE_NAMES[p.age]}\nres ${RES.map((r) => r + ' ' + Math.floor(p.res[r])).join(' · ')}\nvillagers ${g.s.units.filter((u) => u.owner === id && u.type === 'villager').length} · army ${g.s.units.filter((u) => u.owner === id && UNITS[u.type].military).length}\nopinion of you ${st.opinion[0].toFixed(0)}\n` + st.log.slice(-10).join('\n') : 'No AI state.'; break; }
    }
    app.hud.dirty();
  }
}

