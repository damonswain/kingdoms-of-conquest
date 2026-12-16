// Larger screens built from plain HTML strings: the Kingdom management dashboard, the
// settings tabs (game, interface, graphics, audio) and the keyboard shortcut editor.
// Menus (menus.ts) owns the window; these functions return markup and react to events.
import type { App, UISettings } from './app';
import { GFX_PRESETS, defaultUi } from './app';
import { SONG_TITLE } from './audio';
import type { Game } from '../core/game';
import { RES } from '../core/types';
import { UNITS } from '../config/units';
import { BUILDINGS } from '../config/buildings';
import { RANK_NAMES, RANK_COLORS } from '../config/veterans';
import { unitStats } from '../entities/stats';
import * as au from '../automation/index';
import { ECO_PRESETS, ARMY_PRESETS, STRATEGIES, CAT_NAMES, SYS_NAMES, AUTO_SYS, applyArmyPreset, exportPreset, importPreset, type AutoSys, type AutoCat, type TechKind } from '../automation/state';
import { armyCounts, resolveType, trainerOf } from '../automation/production';
import { needText, reservedAbove } from '../automation/budget';
import { esc, unitIcon } from './hud';
import { ACTIONS, ACTION_MAP, actionsFor } from './actions';
import { KEY_CTXS, LETTERS, DIGITS, FKEYS, OTHER_KEYS, MODS, makeCombo, comboLabel, likelyTaken, isAlways, type KeyCtx } from './keybinds';

const opt = (v: string | number, label: string, cur: string | number) => `<option value="${v}"${String(v) === String(cur) ? ' selected' : ''}>${label}</option>`;
const chk = (path: string, on: boolean, label: string, tip = '') => `<label${tip ? ` data-tip="${esc(tip)}"` : ''}><input type="checkbox" data-au="${path}"${on ? ' checked' : ''}> ${label}</label>`;
const num = (path: string, v: number, label: string, min = 0, max = 99999, step = 1, extra = '') => `<label>${label}<input type="number" data-au="${path}" value="${v}" min="${min}" max="${max}" step="${step}" ${extra}></label>`;
const getPath = (o: unknown, path: string): unknown => path.split('.').reduce((a: unknown, k) => (a as Record<string, unknown>)?.[k], o);
function setPath(o: unknown, path: string, v: unknown) { const ks = path.split('.'); const last = ks.pop()!; (ks.reduce((a: unknown, k) => (a as Record<string, unknown>)[k], o) as Record<string, unknown>)[last] = v; }
const PRESET_STORE = 'koc-auto-presets';
function presets(): Record<string, string> { try { return JSON.parse(localStorage.getItem(PRESET_STORE) ?? '{}'); } catch { return {}; } }
function download(name: string, text: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// =====================================================================================
// Kingdom management dashboard
// =====================================================================================
const SYS_DESC: Record<AutoSys, string> = {
  eco: 'Trains villagers, keeps everyone working, balances resources, builds farms and camps.',
  army: 'Trains soldiers until your army matches the composition you set, and replaces losses.',
  campaign: 'Leads the automated army against one enemy you choose.',
  defense: 'Sends defenders at intruders, shelters villagers, repairs fortifications, and can man castles with archers.',
  research: 'Researches the kinds of technology you allow.',
  age: 'Advances to the Feudal and Castle Ages when it can be afforded.',
};
const resRow = (path: string, v: Record<string, number>) => RES.map((r) => `<label class="c-${r}">${r}<input type="number" data-au="${path}.${r}" value="${v[r]}" min="0" max="99999" step="10" class="short"></label>`).join('');

function ecoForm(g: Game): string {
  const E = g.s.auto.eco;
  const sum = RES.reduce((s, r) => s + (Number(E.alloc[r]) || 0), 0) || 1;
  return `<div class="advgrid">
    ${chk('eco.manageAll', E.manageAll, 'Manage every villager that is not set to manual', 'Off: only villagers you assign to economic management are used.')}
    ${chk('eco.trainVillagers', E.trainVillagers, 'Train villagers')}
    ${num('eco.vilTarget', E.vilTarget, 'Target number of villagers', 0, 2000)}
    ${num('eco.vilMax', E.vilMax, 'Maximum villagers (0 = no limit)', 0, 5000)}
    ${chk('eco.vilEndless', E.vilEndless, 'Keep training past the target (up to the maximum)')}
    <label>Growth <select data-au="eco.growth" data-num="1">${opt(1, 'Steady', E.growth)}${opt(2, 'Fast', E.growth)}${opt(3, 'As fast as possible', E.growth)}</select></label></div>
    <p class="dim">These are limits for the advisor only. There is no population cap and you can always train more villagers yourself.</p>
    <div class="row"><label>Resource allocation <select data-au="eco.preset">${Object.keys(ECO_PRESETS).map((k) => opt(k, ECO_PRESETS[k].name, E.preset)).join('')}</select></label><span class="dim">${esc(ECO_PRESETS[E.preset]?.desc ?? '')}</span></div>
    ${E.preset === 'custom' ? `<div class="row resrow">${RES.map((r) => `<label class="c-${r}">${r} %<input type="number" data-au="eco.alloc.${r}" value="${E.alloc[r]}" min="0" max="100" step="5" class="short"></label>`).join('')}<span class="dim">= ${RES.map((r) => `${Math.round(((Number(E.alloc[r]) || 0) / sum) * 100)}%`).join(' / ')} of your gatherers</span></div>` : ''}
    <div class="row resrow"><b>Minimum reserves</b>${resRow('eco.reserve', E.reserve)}</div>
    <p class="dim">The advisor will not spend a stockpile below its reserve, and sends extra villagers to a resource that has fallen below it. If a resource cannot be reached, those villagers work on something else instead.</p>
    <div class="advgrid">${chk('eco.autoBuild', E.autoBuild, 'Build farms, mills, drop-off camps and houses')}${chk('eco.autoExpand', E.autoExpand, 'Expand to distant deposits (and new Town Centers)')}
    ${chk('eco.autoRepair', E.autoRepair, 'Repair damaged buildings')}${chk('eco.autoResearch', E.autoResearch, 'Research economic technologies')}${chk('eco.scout', E.scout, 'Send idle scouts to find new deposits')}</div>`;
}

function armyUnits(g: Game): string[] {
  const p = g.human;
  return Object.keys(UNITS).filter((t) => UNITS[t].military && trainerOf(t) && (!UNITS[t].unique || UNITS[t].unique === p.civ) && resolveType(p, t) === t);
}
function armyForm(g: Game): string {
  const M = g.s.auto.army, p = g.human;
  const have = armyCounts(g, 0);
  const target = M.mode === 'target';
  const rows = armyUnits(g).map((t) => {
    const u = UNITS[t];
    const v = target ? M.targets[t] ?? 0 : M.shares[t] ?? 0;
    return `<tr><td><img class="hp" src="${unitIcon(t, p.color)}"></td><td><b>${u.name}</b><br><span class="dim">${BUILDINGS[trainerOf(t)].name}${u.age > p.age ? ' · later age' : ''}</span></td><td>${have.get(t) ?? 0}</td>
      <td><input type="number" class="short" min="0" max="${target ? 5000 : 100}" step="${target ? 1 : 5}" value="${v}" data-au="army.${target ? 'targets' : 'shares'}.${t}"></td>
      <td><select data-au="army.priority.${t}" data-num="1">${opt(2, 'High', M.priority[t] ?? 1)}${opt(1, 'Normal', M.priority[t] ?? 1)}${opt(0, 'Low', M.priority[t] ?? 1)}</select></td></tr>`;
  }).join('');
  return `<div class="row"><label>Mode <select data-au="army.mode">${opt('target', 'Target army size (a number per unit)', M.mode)}${opt('percent', 'Percentage composition (total × shares)', M.mode)}${opt('continuous', 'Continuous production (no ceiling)', M.mode)}</select></label>
    <label>Preset <select data-k="armypreset">${Object.keys(ARMY_PRESETS).map((k) => opt(k, ARMY_PRESETS[k].name, M.preset)).join('')}</select></label>
    <label>Army size <input type="number" class="short" data-au="army.total" value="${M.total}" min="1" max="5000"></label><button data-k="armyapply" data-tip="Fill the table from the preset and army size">Apply preset</button></div>
    <table class="tbl compact"><tr><th></th><th>Unit</th><th>Have</th><th>${target ? 'Target' : 'Share'}</th><th>Priority</th></tr>${rows}</table>
    <p class="dim">Soldiers who are wounded or garrisoned still count — only the fallen are replaced. High-priority units are trained first; otherwise the emptiest line goes next. Units replaced by an upgrade are followed automatically.</p>
    <div class="advgrid">${num('army.maxQueue', M.maxQueue, 'Maximum simultaneous training orders', 1, 200)}
    ${chk('army.replace', M.replace, 'Replace fallen soldiers')}${chk('army.autoBuildings', M.autoBuildings, 'Build military buildings when needed', 'Uses villagers managed by the economy advisor.')}
    ${chk('army.autoResearch', M.autoResearch, 'Research attack and armour upgrades')}${chk('army.autoUpgrades', M.autoUpgrades, 'Research unit-line upgrades (changes what your army is made of)')}
    ${chk('army.joinArmy', M.joinArmy, 'Newly trained units join the automated army')}</div>
    <div class="row resrow"><b>Minimum reserves</b>${resRow('army.reserve', M.reserve)}</div>
    <div class="row"><b>Rally point:</b> ${M.rally ? `set (${Math.round(M.rally.x)}, ${Math.round(M.rally.y)})` : 'each building\'s own'} <button data-k="armyrally">Choose on map</button>${M.rally ? '<button data-k="armyrallyclear">Clear</button>' : ''}</div>`;
}

function campaignForm(g: Game, app: App): string {
  const C = g.s.auto.campaign;
  const mine = g.s.units.filter((u) => u.owner === 0 && u.auto === 'army' && !u.dead);
  const free = g.s.units.filter((u) => u.owner === 0 && !u.dead && UNITS[u.type].military && !u.auto && !u.manual && u.type !== 'scout').length;
  const selMil = app.myUnits().filter((u) => UNITS[u.type].military).length;
  const targets = g.s.players.filter((p) => p.id !== 0).map((p) => `<option value="${p.id}"${p.id === C.target ? ' selected' : ''}${!p.alive ? ' disabled' : ''}>${esc(p.name)} — ${!p.alive ? 'defeated' : g.hostile(0, p.id) ? 'at war' : g.allied(0, p.id) ? 'allied (cannot be attacked)' : 'neutral (cannot be attacked)'}</option>`).join('');
  return `<div class="row"><label>Enemy <select data-k="ctarget"><option value="-1">— choose —</option>${targets}</select></label>
    <label>Strategy <select data-au="campaign.strategy">${Object.keys(STRATEGIES).map((k) => opt(k, STRATEGIES[k as keyof typeof STRATEGIES].name, C.strategy)).join('')}</select></label>
    <label>Aggression <select data-au="campaign.aggression" data-num="1">${opt(0, 'Cautious', C.aggression)}${opt(1, 'Normal', C.aggression)}${opt(2, 'Relentless', C.aggression)}</select></label></div>
    <p class="dim">${esc(STRATEGIES[C.strategy].desc)} The army only ever attacks the enemy chosen here, and stops at once if that civilization is no longer at war with you.</p>
    <div class="advgrid">${num('campaign.minSize', C.minSize, 'Minimum army size before attacking', 1, 5000)}
    <label>Retreat when the army falls below <input type="number" class="short" data-au="campaign.retreatBelow" data-pct="1" value="${Math.round(C.retreatBelow * 100)}" min="0" max="95" step="5"> % of its starting size</label>
    ${chk('campaign.reinforce', C.reinforce, 'Send reinforcements to the front in groups')}
    ${chk('campaign.protectVets', C.protectVets, '<b>Protect veteran soldiers</b>', 'Wounded soldiers of the automated army and the defense leave the fight, heal in the nearest friendly stronghold with room and return. Your own retreat rules (Settings) are separate and unchanged.')}</div>
    <div class="row resrow"><b>Pull out to heal below</b>${RANK_NAMES.map((n, i) => `<label><span class="sw" style="background:${RANK_COLORS[i]}"></span> ${n}<input type="number" class="short" data-au="campaign.vetThresholds.${i}" data-pct="1" value="${Math.round(C.vetThresholds[i] * 100)}" min="0" max="95" step="5">%</label>`).join('')}</div>
    <div class="row"><b>Automated army: ${mine.length} soldier${mine.length === 1 ? '' : 's'}</b>
      <button data-k="armysel"${selMil ? '' : ' disabled'}>Assign selected soldiers (${selMil})</button><button data-k="armyall"${free ? '' : ' disabled'}>Assign all unassigned soldiers (${free})</button><button data-k="armyfree"${mine.length ? '' : ' disabled'}>Return the army to manual control</button></div>
    <div class="row">${C.on ? (C.paused ? '<button class="primary" data-k="cresume">Resume campaign</button>' : '<button data-k="cpause">Pause campaign</button>') + '<button data-k="ccancel">Cancel campaign</button>' : '<button class="primary" data-k="cstart">Start campaign</button>'}<span id="kcmsg" class="err"></span></div>`;
}

function defenseForm(g: Game, app: App): string {
  const D = g.s.auto.defense;
  const mine = g.s.units.filter((u) => u.owner === 0 && u.auto === 'def' && !u.dead).length;
  const selMil = app.myUnits().filter((u) => UNITS[u.type].military).length;
  return `<div class="advgrid">${chk('defense.useIdle', D.useIdle, 'Idle soldiers without an assignment help, then return to where they stood')}
    ${chk('defense.shelter', D.shelter, 'Villagers take cover in strongholds during a raid', 'Uses villagers managed by the economy advisor.')}
    ${chk('defense.repair', D.repair, 'Repair damaged defensive buildings')}${chk('defense.garrisonInjured', D.garrisonInjured, 'Wounded defenders heal in strongholds and return')}
    ${num('defense.radius', D.radius, 'Watch radius around strongholds (tiles)', 6, 40)}</div>
    <div class="row"><b>Defenders: ${mine}</b><button data-k="defsel"${selMil ? '' : ' disabled'}>Assign selected soldiers — posts are where they stand (${selMil})</button></div>
    <h5>Protected areas</h5>
    <p class="dim">Your buildings are always watched. Mark extra ground here — a mine, a bridge, a pass.</p>
    ${D.areas.map((a, i) => `<div class="row">Area ${i + 1} — ${esc(placeLabel(a.x, a.y))} <label>radius <input type="number" class="short" data-au="defense.areas.${i}.r" value="${a.r}" min="3" max="40"></label><button data-k="areago" data-i="${i}">Show</button><button data-k="areadel" data-i="${i}">Remove</button></div>`).join('') || '<p class="dim">No extra areas marked.</p>'}
    <div class="row"><button data-k="areaadd">Mark an area on the map</button></div>
    <h5>Staff defensive buildings</h5>
    <p class="dim">Archers garrisoned in a fortress or castle add arrows to every attack: one more at 25%, 50%, 75% and 100% of its garrison filled with archers, up to five. They also heal inside. Watchtowers always fire one arrow.</p>
    <div class="advgrid">${chk('defense.staff.on', D.staff.on, '<b>Staff defensive buildings</b>', 'Uses archers assigned to the defense (and idle unassigned archers, if idle soldiers may help). Archers you garrison yourself are never sent out, and if you release stationed archers by hand the advisor leaves that building alone for two minutes.')}
    ${D.staff.on ? `<label>Target archer occupancy <select data-au="defense.staff.target" data-num="1">${[0.25, 0.5, 0.75, 1].map((v) => opt(v, `${v * 100}%`, D.staff.target)).join('')}</select></label>
    <label>Fill first <select data-au="defense.staff.prefer">${opt('castle', 'Castles', D.staff.prefer)}${opt('fortress', 'Fortresses', D.staff.prefer)}</select></label>
    ${num('defense.staff.maxShare', D.staff.maxShare, 'Most of your archers to station (%)', 0, 100, 5)}
    ${chk('defense.staff.release', D.staff.release, 'Release archers when the threat disappears', 'On: archers go in when enemy soldiers come near a fortress or castle and return to their posts afterwards. Off: they stay inside as a standing garrison.')}` : ''}</div>
    <h5>Build fortifications (all off unless you tick them)</h5>
    <div class="advgrid">${chk('defense.build.watchtower', D.build.watchtower, 'Watchtowers')}${num('defense.maxTowers', D.maxTowers, 'Maximum watchtowers', 0, 40)}
    ${chk('defense.build.walls', D.build.walls, 'A palisade ring with gates around the main Town Center')}${chk('defense.build.fortress', D.build.fortress, 'One fortress')}${chk('defense.build.castle', D.build.castle, 'One castle')}</div>`;
}
function placeLabel(x: number, y: number): string { return `(${Math.round(x)}, ${Math.round(y)})`; }

function researchForm(g: Game): string {
  const R = g.s.auto.research;
  const names: Record<TechKind, string> = { eco: 'Economic technologies', military: 'Military technologies (blacksmith)', defensive: 'Defensive and healing technologies' };
  return `<p class="dim">Permitted kinds, in priority order:</p>${R.order.map((k, i) => `<div class="row">${chk(`research.${k}`, R[k], names[k])}<button class="mini" data-k="rup" data-i="${i}"${i ? '' : ' disabled'}>▲</button><button class="mini" data-k="rdown" data-i="${i}"${i < 2 ? '' : ' disabled'}>▼</button></div>`).join('')}
    <div class="row resrow"><b>Keep at least</b>${resRow('research.reserve', R.reserve)}<span class="dim">before starting research or an age</span></div>
    <p class="dim">Unit-line upgrades (for example Archers → Crossbowmen) are only researched when you allow them under Army production.</p>`;
}
const ageForm = (g: Game) => `<div class="advgrid">${chk('age.feudal', g.s.auto.age.feudal, 'Advance to the Feudal Age')}${chk('age.castle', g.s.auto.age.castle, 'Advance to the Castle Age')}</div><p class="dim">The Castle Age is the final age.</p>`;

export function kingdomHtml(app: App, open: Record<string, boolean>): string {
  const g = app.game!;
  const A = g.s.auto;
  const form: Record<AutoSys, () => string> = { eco: () => ecoForm(g), army: () => armyForm(g), campaign: () => campaignForm(g, app), defense: () => defenseForm(g, app), research: () => researchForm(g), age: () => ageForm(g) };
  const cards = AUTO_SYS.map((s) => {
    const on = au.isOn(A, s);
    return `<div class="kcard${on ? ' on' : ''}"><div class="khead"><label class="switch" data-tip="${on ? 'Switch off' : 'Switch on'}"><input type="checkbox" data-ksys="${s}"${on ? ' checked' : ''}><i></i></label><b>${SYS_NAMES[s]}</b><span class="kstat" id="ks-${s}"></span></div>
      <div class="kdesc dim">${SYS_DESC[s]}</div><div class="kobj" id="ko-${s}"></div><div class="kneed" id="kn-${s}"></div>
      <details data-kd="${s}"${open[s] ? ' open' : ''}><summary>Configure</summary>${form[s]()}</details></div>`;
  }).join('');
  const names = Object.keys(presets());
  const prios = A.priorities.map((c, i) => `<div class="prow"><span>${i + 1}.</span><b>${CAT_NAMES[c]}</b><button class="mini" data-k="pup" data-i="${i}"${i ? '' : ' disabled'}>▲</button><button class="mini" data-k="pdown" data-i="${i}"${i < A.priorities.length - 1 ? '' : ' disabled'}>▼</button><span class="dim" id="kr-${c}"></span></div>`).join('');
  return `<div class="row kbar">${A.paused ? '<button class="primary" data-k="resume">Resume enabled automation</button>' : '<button data-k="pause">Pause all automation</button>'}<button data-k="disable">Disable all automation</button>
      <span class="sep"></span><label>Preset <select id="kpreset">${names.map((n) => `<option>${esc(n)}</option>`).join('') || '<option value="">(none saved)</option>'}</select></label>
      <button data-k="pload"${names.length ? '' : ' disabled'}>Load</button><button data-k="psave">Save as…</button><button data-k="pdel"${names.length ? '' : ' disabled'}>Delete</button><button data-k="pexport">Export</button><label class="filebtn">Import<input type="file" accept=".json" data-k="pimport"></label></div>
    <p class="dim">Your advisors use the same resources, buildings and rules as you do — nothing is free and nothing is instant. Every advisor is optional. A unit you command yourself obeys you first.</p>
    <div class="kgrid">${cards}</div>
    <div class="cols"><div><h4>Shared resources: who gets them first</h4><p class="dim">When advisors want the same resources, the higher line wins; lower ones wait until it has what it needs.</p>${prios}</div>
    <div><h4>Manual control</h4><div class="advgrid one">${chk('resumeAfterManual', A.resumeAfterManual, 'An automated unit you command returns to its advisor when your order is finished', 'Off: it stays under your control until you hand it back (Advisors tab → Return to automation).')}
      <label><input type="checkbox" data-ui="autoIcons"${app.ui.autoIcons ? ' checked' : ''}> Mark automated units with a small icon</label></div>
      <p class="dim">Select units and use the <b>Advisors</b> tab in the command panel to assign them to the economy, the automated army or the defense — or to reserve them for <b>manual control</b>, which advisors never touch.</p></div></div>
    <div class="row end"><button data-a="close">Close</button></div>`;
}

/** Live status lines (called a few times a second while the dashboard is open). */
export function kingdomRefresh(app: App, root: HTMLElement) {
  const g = app.game;
  if (!g) return;
  const A = g.s.auto;
  for (const s of AUTO_SYS) {
    const st = A.status[s], on = au.isOn(A, s);
    const set = (id: string, v: string) => { const el = root.querySelector('#' + id); if (el && el.textContent !== v) el.textContent = v; };
    set('ks-' + s, on ? st.text : 'Off');
    set('ko-' + s, on ? [st.objective, st.units && s !== 'research' ? `${st.units} unit${st.units === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · ') : '');
    set('kn-' + s, on && st.need ? `Waiting for: ${st.need}` : '');
  }
  for (const c of A.priorities) {
    const t = needText(A, g.human.res, [c as AutoCat]);
    const el = root.querySelector('#kr-' + c);
    if (el) el.textContent = t ? `reserving ${t}` : '';
  }
  void reservedAbove;
}

/** Handles a click inside the dashboard. Returns true when the dashboard should be redrawn. */
export function kingdomClick(app: App, t: HTMLElement): boolean {
  const g = app.game!;
  const A = g.s.auto, k = t.dataset.k!, i = Number(t.dataset.i ?? -1);
  const swap = <T>(arr: T[], a: number, b: number) => { [arr[a], arr[b]] = [arr[b], arr[a]]; };
  const msg = (m: string) => { if (m) app.note(m, 'bad'); };
  switch (k) {
    case 'pause': au.pauseAll(g, true); break;
    case 'resume': au.pauseAll(g, false); break;
    case 'disable': au.disableAll(g); break;
    case 'pup': swap(A.priorities, i, i - 1); break;
    case 'pdown': swap(A.priorities, i, i + 1); break;
    case 'rup': swap(A.research.order, i, i - 1); break;
    case 'rdown': swap(A.research.order, i, i + 1); break;
    case 'armyapply': applyArmyPreset(A.army, A.army.preset === 'custom' ? 'balanced' : A.army.preset, A.army.total); break;
    case 'armyrally': app.menus.close(); app.setMode({ t: 'target', cmd: 'armyRally' }); return false;
    case 'armyrallyclear': A.army.rally = null; break;
    case 'armysel': au.assignUnits(g, app.myUnits().map((u) => u.id), 'army'); break;
    case 'armyall': au.assignUnits(g, g.s.units.filter((u) => u.owner === 0 && !u.dead && UNITS[u.type].military && !u.auto && !u.manual && u.type !== 'scout').map((u) => u.id), 'army'); break;
    case 'armyfree': au.cancelCampaign(g); au.assignUnits(g, g.s.units.filter((u) => u.owner === 0 && u.auto === 'army').map((u) => u.id), 'none'); break;
    case 'defsel': au.assignUnits(g, app.myUnits().map((u) => u.id), 'def'); break;
    case 'cstart': msg(au.startCampaign(g)); break;
    case 'cpause': msg(au.pauseCampaign(g, true)); break;
    case 'cresume': msg(au.pauseCampaign(g, false)); break;
    case 'ccancel': au.cancelCampaign(g); break;
    case 'areaadd': app.menus.close(); app.setMode({ t: 'target', cmd: 'area' }); return false;
    case 'areadel': A.defense.areas.splice(i, 1); break;
    case 'areago': { const a = A.defense.areas[i]; if (a) { app.menus.close(); app.centerOn(a.x, a.y); } return false; }
    case 'psave': {
      const name = prompt('Save these automation settings as:', 'My kingdom');
      if (name && name.trim()) { const all = presets(); all[name.trim().slice(0, 40)] = exportPreset(A); localStorage.setItem(PRESET_STORE, JSON.stringify(all)); app.note(`Automation preset "${name.trim()}" saved.`, 'good'); }
      break;
    }
    case 'pload': { const n = (document.getElementById('kpreset') as HTMLSelectElement).value; const j = presets()[n]; if (j) { const r = importPreset(A, j); if (r) msg(r); else app.note(`Automation preset "${n}" loaded.`, 'good'); } break; }
    case 'pdel': { const n = (document.getElementById('kpreset') as HTMLSelectElement).value; const all = presets(); if (n && confirm(`Delete the preset "${n}"?`)) { delete all[n]; localStorage.setItem(PRESET_STORE, JSON.stringify(all)); } break; }
    case 'pexport': download('kingdom-automation.koc.json', exportPreset(A)); return false;
    default: return false;
  }
  A.nextThink = 0;
  return true;
}

/** Handles an input change inside the dashboard. Returns true when it should be redrawn. */
export function kingdomChange(app: App, t: HTMLInputElement | HTMLSelectElement): boolean {
  const g = app.game!;
  const A = g.s.auto, ds = t.dataset;
  if (ds.ksys) {
    const sys = ds.ksys as AutoSys, on = (t as HTMLInputElement).checked;
    if (sys === 'campaign' && on) { const r = au.startCampaign(g); if (r) app.note(r, 'bad'); }
    else au.setSystem(g, sys, on);
    return true;
  }
  if (ds.k === 'ctarget') { const pid = Number(t.value); if (pid < 0) { au.cancelCampaign(g); A.campaign.target = -1; } else { const r = au.retargetCampaign(g, pid); if (r) app.note(r, 'bad'); } return true; }
  if (ds.k === 'armypreset') { A.army.preset = t.value; if (t.value !== 'custom') applyArmyPreset(A.army, t.value, A.army.total); return true; }
  if (ds.k === 'pimport') {
    const f = (t as HTMLInputElement).files?.[0];
    if (f) void f.text().then((txt) => { const r = importPreset(A, txt); if (r) app.note(r, 'bad'); else app.note('Automation preset imported.', 'good'); app.menus.kingdom(); });
    return false;
  }
  if (ds.ui) { (app.ui as unknown as Record<string, unknown>)[ds.ui] = (t as HTMLInputElement).checked; app.applyUi(); return false; }
  if (!ds.au) return false;
  let v: unknown;
  if (t.type === 'checkbox') v = (t as HTMLInputElement).checked;
  else if (t.type === 'number') { const n = Number(t.value); v = ds.pct ? Math.max(0, Math.min(0.95, (isFinite(n) ? n : 0) / 100)) : Math.max(Number((t as HTMLInputElement).min || 0), Math.min(Number((t as HTMLInputElement).max || 1e9), isFinite(n) ? n : 0)); }
  else v = ds.num ? Number(t.value) : t.value;
  setPath(A, ds.au, v);
  if (ds.au.startsWith('army.targets') || ds.au.startsWith('army.shares')) { A.army.preset = 'custom'; A.army.done = {}; }
  A.nextThink = 0;
  // selects and switches change what the form shows; plain numbers do not need a redraw
  return t.tagName === 'SELECT' || t.type === 'checkbox';
}
void getPath;

// =====================================================================================
// Settings tabs
// =====================================================================================
const slider = (key: keyof UISettings, v: number, label: string, min: number, max: number, step: number, fmt: (n: number) => string) => `<label>${label}<span class="sl"><input type="range" data-ui="${key}" min="${min}" max="${max}" step="${step}" value="${v}"><output>${fmt(v)}</output></span></label>`;
const uchk = (key: keyof UISettings, on: boolean, label: string, tip = '') => `<label${tip ? ` data-tip="${esc(tip)}"` : ''}><input type="checkbox" data-ui="${key}"${on ? ' checked' : ''}> ${label}</label>`;
const pctFmt = (n: number) => `${Math.round(n * 100)}%`;

export function interfaceHtml(ui: UISettings): string {
  return `<div class="advgrid">
    ${uchk('hudAuto', ui.hudAuto, 'Automatic HUD height (about a sixth of the window)')}
    ${slider('hudSize', ui.hudSize, 'HUD height when not automatic', 110, 240, 5, (n) => `${n}px`)}
    ${slider('miniSize', ui.miniSize, 'Minimap size', 110, 300, 5, (n) => `${n}px`)}
    ${slider('scale', ui.scale, 'Interface scale', 0.75, 1.5, 0.05, pctFmt)}
    ${slider('hudOpacity', ui.hudOpacity, 'HUD opacity', 0.35, 1, 0.05, pctFmt)}
    ${uchk('compact', ui.compact, 'Compact mode (icon-only buttons)')}
    ${uchk('autoCollapse', ui.autoCollapse, 'Fold the panels away when nothing is selected')}
    ${uchk('fullBattlefield', ui.fullBattlefield, 'Full battlefield mode (hide the panels and the top bar)')}
    ${uchk('showMini', ui.showMini, 'Show the minimap')}
    ${uchk('miniWhenHidden', ui.miniWhenHidden, 'Keep a minimap when the HUD is hidden')}
    ${uchk('notesCollapsed', ui.notesCollapsed, 'Collapse messages to a single line')}
    ${uchk('autoIcons', ui.autoIcons, 'Mark automated units with a small icon')}
    ${uchk('edgeScroll', ui.edgeScroll, 'Scroll at screen edges')}
    ${uchk('showFps', ui.showFps, 'Show frame rate and entity count')}
    <label>Large training batch (Ctrl/⌘-click) <input type="number" data-ui="batchLarge" value="${ui.batchLarge}" min="2" max="200" class="short"></label></div>
    <p class="dim">Hide or show them at any time with the <b>Toggle HUD</b> shortcut (Tab by default). <button class="mini" data-a="uidefaults">Restore interface defaults</button></p>`;
}
export function graphicsHtml(ui: UISettings): string {
  return `<div class="row"><label>Quality preset <select data-ui="gfx">${opt('low', 'Low', ui.gfx)}${opt('medium', 'Medium', ui.gfx)}${opt('high', 'High', ui.gfx)}${opt('custom', 'Custom', ui.gfx)}</select></label></div>
    <div class="advgrid">${uchk('sharp', ui.sharp, 'Sharp rendering on high-density (Retina) displays', 'Draws at the display\'s full resolution. Turn off if large battles feel slow.')}
    ${uchk('shadows', ui.shadows, 'Shadows')}${uchk('envAnim', ui.envAnim, 'Environmental animations (water, wind in the trees, flags, smoke, windmills, cloud shadows)')}
    ${uchk('particles', ui.particles, 'Particle effects (dust, sparks, debris)')}
    <label>Terrain detail <select data-ui="terrainDetail" data-num="1">${opt(0, 'Low', ui.terrainDetail)}${opt(1, 'Medium', ui.terrainDetail)}${opt(2, 'High', ui.terrainDetail)}</select></label>
    <label>Unit animation <select data-ui="unitAnim" data-num="1">${opt(0, 'Simple', ui.unitAnim)}${opt(1, 'Full', ui.unitAnim)}</select></label>
    ${uchk('fogSmooth', ui.fogSmooth, 'Smooth fog-of-war edges')}${uchk('vetFx', ui.vetFx, 'Veteran visual effects (glow, promotion flourish)')}
    <label>Health bars <select data-ui="healthBars">${opt('always', 'Always visible', ui.healthBars)}${opt('selected', 'Selected units only', ui.healthBars)}${opt('injured', 'Injured units only', ui.healthBars)}${opt('hidden', 'Hidden', ui.healthBars)}</select></label></div>
    <p class="dim">Everything is drawn from cached sprites and cached terrain, and only what is on screen is drawn. Lower the preset if very large armies slow down.</p>`;
}
export function audioHtml(ui: UISettings): string {
  return `<div class="advgrid">${slider('master', ui.master, 'Master volume', 0, 1, 0.05, pctFmt)}${slider('music', ui.music, 'Music', 0, 1, 0.05, pctFmt)}
    ${slider('ambient', ui.ambient, 'Environment (birds, wind, water, village)', 0, 1, 0.05, pctFmt)}${slider('combat', ui.combat, 'Combat and work sounds', 0, 1, 0.05, pctFmt)}
    ${slider('uiVol', ui.uiVol, 'Interface sounds', 0, 1, 0.05, pctFmt)}
    ${uchk('muted', ui.muted, '<b>Mute all audio</b>')}</div>
    <p class="dim">Music: “${SONG_TITLE}”, on repeat with a short pause between plays. The song is stored with the game and every other sound is generated on your computer — nothing is downloaded, so it works offline. Browsers only allow sound after your first click or key press.</p>`;
}
/** Apply a change from one of the settings tabs. Returns true when the tab should be redrawn. */
export function uiChange(app: App, t: HTMLInputElement | HTMLSelectElement): boolean {
  const key = t.dataset.ui as keyof UISettings;
  const ui = app.ui as unknown as Record<string, unknown>;
  const v = t.type === 'checkbox' ? (t as HTMLInputElement).checked : t.type === 'range' || t.type === 'number' || t.dataset.num ? Number(t.value) : t.value;
  ui[key] = v;
  if (key === 'hudSize') app.ui.hudAuto = false;
  let redraw = key === 'hudSize' || key === 'hudAuto';
  if (key === 'gfx') { if (GFX_PRESETS[String(v)]) Object.assign(app.ui, GFX_PRESETS[String(v)]); redraw = true; }
  else if (['sharp', 'shadows', 'envAnim', 'particles', 'terrainDetail', 'unitAnim', 'fogSmooth', 'vetFx'].includes(key)) { app.ui.gfx = 'custom'; redraw = true; }
  if (t.type === 'range') { const o = t.parentElement?.querySelector('output'); if (o) o.textContent = key === 'hudSize' || key === 'miniSize' ? `${v}px` : pctFmt(Number(v)); }
  app.applyUi();
  return redraw;
}
export function resetInterface(app: App) {
  const d = defaultUi();
  for (const k of ['hudAuto', 'hudSize', 'miniSize', 'scale', 'hudOpacity', 'compact', 'autoCollapse', 'fullBattlefield', 'showMini', 'miniWhenHidden', 'notesCollapsed', 'autoIcons', 'batchLarge'] as (keyof UISettings)[]) (app.ui as unknown as Record<string, unknown>)[k] = d[k];
  app.applyUi();
}

// =====================================================================================
// Keyboard shortcut editor
// =====================================================================================
export interface HotkeyView { ctx: KeyCtx; mod: string; search: string; msg: string }
export const newHotkeyView = (): HotkeyView => ({ ctx: 'global', mod: '', search: '', msg: '' });
const PRIORITY = 'Priority when a key is pressed: Military unit → Villager → Garrison → the selected building\'s context → Automation → Camera → Developer → Global. The first context that has the key wins, so a context-specific shortcut overrides a global one.';

export function hotkeysHtml(app: App, v: HotkeyView): string {
  const ks = app.keys, binds = ks.binds();
  const acts = actionsFor(v.ctx);
  const info = KEY_CTXS.find((c) => c.id === v.ctx)!;
  const nameOf = (id: string) => ACTION_MAP.get(id)?.name ?? '';
  const q = v.search.trim().toLowerCase();
  const row = (key: string) => {
    const combo = makeCombo(v.mod, key);
    const id = binds[v.ctx][combo] ?? '';
    const name = nameOf(id);
    if (q && !key.toLowerCase().includes(q) && !comboLabel(combo).toLowerCase().includes(q) && !name.toLowerCase().includes(q)) return '';
    // the same key in another always-active context, or shadowed by / shadowing other contexts
    let note = '';
    if (!id && !isAlways(v.ctx)) { const g = ['automation', 'camera', 'dev', 'global'].map((c) => binds[c as KeyCtx][combo]).find(Boolean); if (g) note = `<span class="dim">falls through to: ${esc(nameOf(g))}</span>`; }
    if (likelyTaken(combo)) note += ' <span class="bad" data-tip="The browser or macOS usually keeps this combination for itself, so the game may never receive it.">⚠ may be taken by the browser</span>';
    return `<tr><td class="nowrap"><kbd class="big">${esc(comboLabel(combo))}</kbd></td><td><input type="text" list="hkacts" data-hk="${esc(combo)}" value="${esc(name)}" placeholder="— unassigned —" spellcheck="false">${note}</td>
      <td class="nowrap"><button class="mini" data-h="reset" data-c="${esc(combo)}" data-tip="Reset this key to the profile default">Reset</button><button class="mini" data-h="clear" data-c="${esc(combo)}" data-tip="Unassign">✕</button></td></tr>`;
  };
  const block = (title: string, keys: string[], open: boolean) => { const rows = keys.map(row).join(''); return rows ? `<details${open || q ? ' open' : ''}><summary>${title}</summary><table class="tbl compact hk">${rows}</table></details>` : ''; };
  // every binding in this context that uses a modifier other than the one shown
  const others = Object.keys(binds[v.ctx]).filter((c) => { const parts = c.split('+'); const key = parts.pop()!; const mod = parts.join('+'); return mod !== v.mod && (!q || nameOf(binds[v.ctx][c]).toLowerCase().includes(q) || c.toLowerCase().includes(q)) && !!key; });
  const found = q ? acts.filter((a) => a.name.toLowerCase().includes(q) || a.group.toLowerCase().includes(q)).slice(0, 40) : [];
  return `<div class="row"><label>Profile <select data-h="profile">${ks.names().map((n) => opt(n, n + (ks.isModified(n) ? ' (edited)' : ks.isBuiltin(n) ? ' (built-in)' : ''), ks.active)).join('')}</select></label>
      <button data-h="dup" data-tip="Copy this profile under a new name">Duplicate…</button><button data-h="rename">Rename…</button><button data-h="del">Delete</button><button data-h="export">Export</button><label class="filebtn">Import<input type="file" accept=".json" data-h="import"></label><button data-h="defaults">Restore defaults</button></div>
    <div class="row"><label>Context <select data-h="ctx">${KEY_CTXS.map((c) => opt(c.id, c.name, v.ctx)).join('')}</select></label>
      <label>Modifier <select data-h="mod">${MODS.map((m) => opt(m, m ? m.replace('Cmd', '⌘ Cmd').replace('Alt', '⌥ Alt/Option') : 'None', v.mod)).join('')}</select></label>
      <label>Search actions or keys <input type="text" data-h="search" value="${esc(v.search)}" placeholder="farm, attack, F, Shift…"></label><button data-h="capture" data-tip="Press any key combination to jump to it">Find a key…</button></div>
    <p class="dim"><b>${info.name}:</b> ${info.desc} Pick an action from the list (type to search) or clear the box to leave a key unassigned. ${PRIORITY} Esc and the arrow keys are fixed (cancel / menu and camera scrolling).</p>
    <div id="hkmsg" class="${v.msg.startsWith('!') ? 'err' : 'good'}">${esc(v.msg.replace(/^!/, ''))}</div>
    <datalist id="hkacts">${acts.map((a) => `<option value="${esc(a.name)}">${esc(a.group)}</option>`).join('')}</datalist>
    ${found.length ? `<details open><summary>Matching actions (${found.length})</summary><table class="tbl compact hk">${found.map((a) => { const keys = Object.keys(binds[v.ctx]).filter((c) => binds[v.ctx][c] === a.id); return `<tr><td><b>${esc(a.name)}</b><br><span class="dim">${esc(a.group)}${a.desc ? ' — ' + esc(a.desc) : ''}</span></td><td class="nowrap">${keys.map((c) => `<kbd class="big">${esc(comboLabel(c))}</kbd>`).join(' ') || '<span class="dim">none</span>'}</td><td><button class="mini" data-h="bind" data-id="${a.id}">Press a key…</button></td></tr>`; }).join('')}</table></details>` : ''}
    ${block('Letters A – Z', LETTERS, true)}${block('Numbers', DIGITS, false)}${block('Function keys', FKEYS, false)}${block('Space, Tab and other keys', OTHER_KEYS, false)}
    ${others.length ? `<details><summary>Other shortcuts in this context (${others.length})</summary><table class="tbl compact hk">${others.sort().map((c) => `<tr><td class="nowrap"><kbd class="big">${esc(comboLabel(c))}</kbd></td><td>${esc(nameOf(binds[v.ctx][c]))}</td><td><button class="mini" data-h="clear" data-c="${esc(c)}">✕</button></td></tr>`).join('')}</table></details>` : ''}
    <p class="dim">Shortcuts are stored in this browser, separately from saved games: loading a game never changes them. ${ACTIONS.length} actions are available.</p>`;
}

/** Find the action a typed name refers to (exact name first, then a unique partial match). */
export function matchAction(ctx: KeyCtx, text: string): string | null {
  const q = text.trim().toLowerCase();
  if (!q) return '';
  const acts = actionsFor(ctx);
  const exact = acts.find((a) => a.name.toLowerCase() === q);
  if (exact) return exact.id;
  const part = acts.filter((a) => a.name.toLowerCase().includes(q));
  return part.length === 1 ? part[0].id : null;
}

/** Bind a combination in the editor's context and describe what happened. */
export function bindKey(app: App, v: HotkeyView, combo: string, id: string) {
  const clash = app.keys.set(v.ctx, combo, id);
  const name = id ? ACTION_MAP.get(id)!.name : '';
  v.msg = id ? `${comboLabel(combo)} → ${name}` : `${comboLabel(combo)} unassigned`;
  if (clash && clash.id !== id) v.msg += ` (was: ${ACTION_MAP.get(clash.id)?.name ?? clash.id}${clash.ctx !== v.ctx ? ` in ${KEY_CTXS.find((c) => c.id === clash.ctx)!.name}` : ''})`;
  if (id && likelyTaken(combo)) v.msg += ' — note: the browser may keep this combination for itself.';
  app.hud.dirty();
}

export function hotkeyChange(app: App, v: HotkeyView, t: HTMLInputElement | HTMLSelectElement): boolean {
  const h = t.dataset.h, ks = app.keys;
  if (t.dataset.hk !== undefined) {
    const combo = t.dataset.hk;
    const id = matchAction(v.ctx, t.value);
    if (id === null) { v.msg = `!No single action in this context matches "${t.value}". Pick one from the list.`; return true; }
    bindKey(app, v, combo, id);
    return true;
  }
  if (h === 'profile') { ks.use(t.value); v.msg = `Profile: ${t.value}`; app.hud.dirty(); return true; }
  if (h === 'ctx') { v.ctx = t.value as KeyCtx; v.msg = ''; return true; }
  if (h === 'mod') { v.mod = t.value; v.msg = ''; return true; }
  if (h === 'search') { v.search = t.value; return true; }
  if (h === 'import') {
    const f = (t as HTMLInputElement).files?.[0];
    if (f) void f.text().then((txt) => { try { v.msg = `Imported profile "${ks.importProfile(txt)}".`; } catch (e) { v.msg = '!' + (e as Error).message; } app.hud.dirty(); app.menus.settings('hotkeys'); });
  }
  return false;
}

export function hotkeyClick(app: App, v: HotkeyView, t: HTMLElement): boolean {
  const h = t.dataset.h, ks = app.keys, combo = t.dataset.c ?? '';
  switch (h) {
    case 'clear': bindKey(app, v, combo, ''); return true;
    case 'reset': ks.resetKey(v.ctx, combo); v.msg = `${comboLabel(combo)} reset to the profile default.`; app.hud.dirty(); return true;
    case 'dup': { const n = prompt('Name for the new profile:', `${ks.active} copy`); if (n && n.trim()) v.msg = `Now editing "${ks.duplicate(ks.active, n)}".`; return true; }
    case 'rename': { if (ks.isBuiltin(ks.active) || ks.isModified(ks.active)) { v.msg = '!Built-in profiles cannot be renamed — duplicate it first.'; return true; } const n = prompt('Rename profile:', ks.active); if (n) { const r = ks.rename(ks.active, n); v.msg = r ? '!' + r : `Renamed to "${n.trim()}".`; } return true; }
    case 'del': { const r = ks.remove(ks.active); v.msg = r ? '!' + r : 'Profile deleted.'; app.hud.dirty(); return true; }
    case 'export': download(`${ks.active.replace(/[^\w-]+/g, '_')}.hotkeys.json`, ks.exportProfile()); return false;
    case 'defaults': if (confirm(`Restore the default shortcuts for "${ks.active}"?`)) { ks.restoreDefaults(); v.msg = 'Default shortcuts restored.'; app.hud.dirty(); } return true;
    case 'bind': {
      const id = t.dataset.id!;
      v.msg = `Press the key combination for "${ACTION_MAP.get(id)!.name}" (Esc cancels)…`;
      app.input.capture = (c) => { if (c) bindKey(app, v, c, id); else v.msg = 'Cancelled.'; app.menus.settings('hotkeys'); };
      return true;
    }
    case 'capture':
      v.msg = 'Press a key combination to find it (Esc cancels)…';
      app.input.capture = (c) => {
        if (c) { const parts = c.split('+'); const key = parts.pop()!; v.mod = MODS.find((m) => m.split('+').filter(Boolean).sort().join() === parts.slice().sort().join()) ?? ''; v.search = key.length === 1 ? '' : key; v.msg = `${comboLabel(c)}: ${ACTION_MAP.get(ks.binds()[v.ctx][c] ?? '')?.name ?? 'unassigned in this context'}`; } else v.msg = 'Cancelled.';
        app.menus.settings('hotkeys');
      };
      return true;
  }
  return false;
}
void unitStats;
