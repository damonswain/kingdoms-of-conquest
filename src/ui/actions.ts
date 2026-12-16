// The central action registry. Every gameplay action the player can trigger has one entry
// here: an id, a name, the contexts it is valid in, a default shortcut, an availability
// check that explains itself, and the handler. HUD buttons and keyboard shortcuts both go
// through App.act(id), so they can never drift apart. To add an action, add it here.
import type { App } from './app';
import type { Game } from '../core/game';
import { RES, type Unit, type Building, type Cost, type Stance, type Formation } from '../core/types';
import { UNITS } from '../config/units';
import { BUILDINGS } from '../config/buildings';
import { TECHS, AGES, AGE_NAMES } from '../config/technologies';
import { RANK_NAMES } from '../config/veterans';
import { unitStats, isStronghold } from '../entities/stats';
import { trainProblem, techProblem, techCost } from '../systems/buildings';
import { releaseAll } from '../healing/garrison';
import { marketTrade, hasMarket } from '../diplomacy/diplomacy';
import * as cmd from '../core/commands';
import * as au from '../automation/index';
import { emptyBinds, type Binds, type KeyCtx } from './keybinds';

export interface Action {
  id: string;
  name: string;
  desc: string;
  /** Heading in the shortcut editor. */
  group: string;
  /** Contexts in which this action may be given a shortcut. */
  ctx: KeyCtx[];
  /** Default shortcuts of the Classic RTS profile, per context. */
  keys?: Partial<Record<KeyCtx, string | string[]>>;
  /** Also part of the Minimal profile. */
  minimal?: boolean;
  /** Glyph shown on the HUD button when there is no picture. */
  icon?: string;
  /** '' when the action can run now, otherwise a short explanation for the player. */
  check(app: App): string;
  run(app: App, n: number): void;
}

const ALL_SEL: KeyCtx[] = ['global', 'villager', 'military', 'townCenter', 'milBuilding', 'ecoBuilding', 'defBuilding', 'garrison'];
const BLD: KeyCtx[] = ['townCenter', 'milBuilding', 'ecoBuilding', 'defBuilding', 'global'];
const NO_GAME = 'Start a game first.';
export const ACTIONS: Action[] = [];
const def = (a: Omit<Action, 'desc' | 'check'> & { desc?: string; check?: (app: App) => string }) => {
  const check = a.check;
  ACTIONS.push({ desc: '', ...a, check: (app) => (!app.game ? NO_GAME : check ? check(app) : '') });
};

// ------------------------------------------------------------------ helpers
const G = (app: App) => app.game as Game;
const isVil = (u: Unit) => u.type === 'villager';
const isMil = (u: Unit) => UNITS[u.type].military;
const vils = (app: App) => app.myUnits().filter(isVil);
const soldiers = (app: App) => app.myUnits().filter(isMil);
const ids = (us: Unit[]) => us.map((u) => u.id);
const needVil = (app: App): string => (vils(app).length ? '' : 'No villager selected.');
const needMil = (app: App): string => (soldiers(app).length ? '' : 'No soldiers selected.');
const needUnits = (app: App): string => (app.myUnits().length ? '' : 'No units selected.');
const needOwn = (app: App): string => (app.myUnits().length || app.selBuildings().length ? '' : 'Nothing of yours is selected.');
export function lacking(g: Game, cost: Cost): string {
  for (const r of RES) if ((cost[r] ?? 0) > g.human.res[r] + 1e-6) return `Insufficient ${r}.`;
  return '';
}
const own = (app: App, f: (u: Unit) => boolean) => G(app).s.units.filter((u) => u.owner === 0 && !u.dead && !u.inside && f(u)).map((u) => u.id);
const pick = (app: App, f: (u: Unit) => boolean, what: string) => { const l = own(app, f); if (l.length) { app.select(l); app.sound.ui('select'); } else app.note(`You have no ${what}.`, 'info'); };
const idleVil = (u: Unit) => isVil(u) && !u.order && !u.queue.length;
const cycles: Record<string, number> = {};
function cycleUnits(app: App, key: string, f: (u: Unit) => boolean, what: string) {
  const l = own(app, f);
  if (!l.length) { app.note(`You have no ${what}.`, 'info'); return; }
  const id = l[(cycles[key] = ((cycles[key] ?? -1) + 1) % l.length)];
  const u = G(app).units.get(id)!;
  app.select([id]); app.centerOn(u.x, u.y);
}
function cycleBuildings(app: App, type: string) {
  const l = G(app).s.buildings.filter((b) => b.owner === 0 && b.type === type);
  if (!l.length) { app.note(`You have no ${BUILDINGS[type].name}.`, 'info'); return; }
  const cur = l.findIndex((b) => app.sel[0] === b.id);
  const b = l[(cur + 1) % l.length];
  app.select([b.id]); app.centerOn(b.x + b.w / 2, b.y + b.h / 2);
}
const strongholds = (app: App) => app.selBuildings().filter((b) => isStronghold(b.type) && b.progress >= 1);
const needStronghold = (app: App) => (strongholds(app).length ? '' : 'Select a Castle, Fortress, Town Center or Watchtower.');

/** Buildings that will carry out a production or research order: the selection if it can, otherwise every building of that kind. */
export function trainersFor(app: App, type: string): Building[] {
  const g = G(app);
  const can = (b: Building) => b.owner === 0 && b.progress >= 1 && !!BUILDINGS[b.type].trains?.includes(type);
  const sel = app.selBuildings().filter(can);
  return sel.length ? sel : g.s.buildings.filter(can);
}
function trainerType(type: string): string { for (const b of Object.keys(BUILDINGS)) if (BUILDINGS[b].trains?.includes(type)) return b; return ''; }

// ------------------------------------------------------------------ construction
const BUILD_KEYS: Record<string, string> = { farm: 'F', house: 'E', palisade: 'W', mill: 'M', lumberCamp: 'L', miningCamp: 'N', barracks: 'K', watchtower: 'T', castle: 'C' };
for (const type of Object.keys(BUILDINGS)) {
  const c = BUILDINGS[type];
  def({
    id: `build.${type}`, name: `Build ${c.name}`, desc: c.desc, group: 'Construction', ctx: ['villager'],
    keys: BUILD_KEYS[type] ? { villager: BUILD_KEYS[type] } : undefined,
    check: (app) => {
      const g = G(app);
      if (needVil(app)) return 'No villager selected.';
      const rebuilding = type === 'townCenter' && !g.s.buildings.some((b) => b.owner === 0 && b.type === 'townCenter');
      if (c.age > g.human.age && !rebuilding) return `Requires the ${AGE_NAMES[c.age]}.`;
      return lacking(g, c.cost);
    },
    run: (app) => app.setMode({ t: 'place', type, drag: null }),
  });
}
for (const [tab, name, key] of [['eco', 'economy', 'B'], ['mil', 'military', 'V'], ['def', 'defences', 'X']] as const) {
  def({ id: `build.menu.${tab}`, name: `Open construction menu: ${name}`, group: 'Construction', ctx: ['villager'], keys: { villager: key }, check: needVil, run: (app) => app.hud.setTab(tab) });
}
def({ id: 'build.menu.back', name: 'Back to villager commands', group: 'Construction', ctx: ['villager'], keys: { villager: 'Q' }, check: needVil, run: (app) => app.hud.setTab('') });
def({
  id: 'build.cancel', name: 'Cancel construction', desc: 'Remove an unfinished building and refund what has not been built.', group: 'Construction', ctx: BLD, icon: '✕',
  check: (app) => (app.selBuildings().some((b) => b.progress < 1) ? '' : 'Select an unfinished building.'),
  run: (app) => { const g = G(app); for (const b of app.selBuildings()) if (b.progress < 1) cmd.deleteEntity(g, b.id); app.select([]); },
});
def({ id: 'cmd.repair', name: 'Repair building', desc: 'Click a damaged building (or an unfinished one) to send the selected villagers.', group: 'Construction', ctx: ['villager'], keys: { villager: 'R' }, icon: '⚒', check: needVil, run: (app) => app.setMode({ t: 'target', cmd: 'repair' }) });
def({ id: 'cmd.plant', name: 'Plant trees', desc: 'Click open grass to plant saplings.', group: 'Construction', ctx: ['villager'], icon: '♣', check: needVil, run: (app) => app.setMode({ t: 'target', cmd: 'plant' }) });

// ------------------------------------------------------------------ selection
const sel = (id: string, name: string, f: (u: Unit) => boolean, what: string, key?: string | string[], minimal = false) =>
  def({ id, name, group: 'Unit selection', ctx: ['global'], keys: key ? { global: key } : undefined, minimal, run: (app) => pick(app, f, what) });
sel('select.military', 'Select all military units', isMil, 'soldiers', 'M');
sel('select.villagers', 'Select all villagers', isVil, 'villagers');
sel('select.idleVillagers', 'Select idle villagers', idleVil, 'idle villagers', '.', true);
sel('select.idleMilitary', 'Select idle military units', (u) => isMil(u) && !u.order && !u.target, 'idle soldiers');
sel('select.archers', 'Select all archers', (u) => UNITS[u.type].cls === 'archer', 'archers');
sel('select.infantry', 'Select all infantry', (u) => UNITS[u.type].cls === 'infantry', 'infantry');
sel('select.cavalry', 'Select all cavalry', (u) => UNITS[u.type].cls === 'cavalry', 'cavalry');
sel('select.siege', 'Select all siege units', (u) => UNITS[u.type].cls === 'siege', 'siege engines');
sel('select.monks', 'Select all monks', (u) => UNITS[u.type].cls === 'monk', 'monks');
def({ id: 'select.injured', name: 'Select injured soldiers', group: 'Unit selection', ctx: ['global'], keys: { global: 'U' }, run: (app) => { const g = G(app); pick(app, (u) => isMil(u) && u.hp < unitStats(g, u).maxHp * 0.999, 'injured soldiers'); } });
for (const r of [1, 2, 3]) sel(`select.rank${r}`, `Select ${RANK_NAMES[r]} soldiers`, (u) => isMil(u) && u.rank === r, `${RANK_NAMES[r]} soldiers`, `Shift+${'BSG'[r - 1]}`);
for (const [id, type, name] of [['townCenters', 'townCenter', 'Town Centers'], ['castles', 'castle', 'castles']] as const) {
  def({ id: `select.${id}`, name: `Select all ${name}`, group: 'Unit selection', ctx: ['global'], run: (app) => { const l = G(app).s.buildings.filter((b) => b.owner === 0 && b.type === type).map((b) => b.id); if (l.length) app.select(l); else app.note(`You have no ${name}.`, 'info'); } });
}
def({ id: 'cycle.townCenter', name: 'Cycle through Town Centers', group: 'Unit selection', ctx: ['global'], keys: { global: 'T' }, run: (app) => cycleBuildings(app, 'townCenter') });
def({ id: 'cycle.castle', name: 'Cycle through castles', group: 'Unit selection', ctx: ['global'], keys: { global: 'C' }, run: (app) => cycleBuildings(app, 'castle') });
def({ id: 'cycle.idleVillager', name: 'Cycle through idle villagers', group: 'Unit selection', ctx: ['global'], keys: { global: ',' }, minimal: true, run: (app) => cycleUnits(app, 'idle', idleVil, 'idle villagers') });
def({ id: 'cycle.veteran', name: 'Cycle through veteran soldiers', group: 'Unit selection', ctx: ['global'], run: (app) => cycleUnits(app, 'vet', (u) => isMil(u) && u.rank > 0, 'veterans') });
def({ id: 'select.delete', name: 'Delete selected', desc: 'Dismiss the selected units or demolish the selected buildings.', group: 'Unit selection', ctx: ['global'], keys: { global: ['Delete', 'Backspace'] }, minimal: true, icon: '✕',
  check: (app) => (app.myUnits().length || app.selBuildings().length ? '' : 'Nothing of yours is selected.'),
  run: (app) => { const g = G(app); for (const id of app.sel.slice()) { const u = g.units.get(id), b = g.buildings.get(id); if ((u && u.owner === 0) || (b && b.owner === 0)) cmd.deleteEntity(g, id); } app.select([]); } });

// ------------------------------------------------------------------ control groups
/** What a control group would select now: its units in the field and the player's own standing buildings. */
export function groupMembers(g: Game, n: number): number[] {
  return (g.s.groups[n] ?? []).filter((id) => {
    const u = g.units.get(id);
    if (u) return !u.dead && !u.inside;
    const b = g.buildings.get(id);
    return !!b && !b.dead && b.owner === 0;
  });
}
for (let n = 0; n <= 9; n++) {
  def({ id: `group.select.${n}`, name: `Select control group ${n}`, desc: 'Press twice to centre the camera on it.', group: 'Control groups', ctx: ['global'], keys: { global: String(n) }, minimal: true, run: (app) => app.recallGroup(n, false) });
  def({ id: `group.add.${n}`, name: `Add control group ${n} to the selection`, group: 'Control groups', ctx: ['global'], keys: { global: `Shift+${n}` }, run: (app) => app.recallGroup(n, true) });
  def({ id: `group.assign.${n}`, name: `Assign control group ${n}`, desc: 'Units and your own buildings: recall a barracks with its number and train from it.', group: 'Control groups', ctx: ['global'], keys: { global: [`Ctrl+${n}`, `Alt+${n}`] }, minimal: true, check: needOwn,
    run: (app) => {
      const g = G(app), us = ids(app.myUnits()), bs = app.selBuildings().map((b) => b.id);
      g.s.groups[n] = [...us, ...bs];
      const what = [us.length ? `${us.length} unit${us.length === 1 ? '' : 's'}` : '', bs.length ? `${bs.length} building${bs.length === 1 ? '' : 's'}` : ''].filter(Boolean).join(', ');
      app.note(`Group ${n} assigned (${what}).`, 'info');
    } });
}

// ------------------------------------------------------------------ military commands
const UNIT_CTX: KeyCtx[] = ['military', 'villager'];
const target = (id: string, name: string, desc: string, mode: 'move' | 'attack' | 'amove' | 'patrol' | 'guard' | 'garrison', icon: string, keys: Action['keys'], ctx = UNIT_CTX, need = needUnits, minimal = false) =>
  def({ id, name, desc, group: 'Military commands', ctx, keys, icon, minimal, check: need, run: (app) => app.setMode({ t: 'target', cmd: mode }) });
target('cmd.move', 'Move', 'Click a destination. Right-clicking the map does the same.', 'move', '➜', undefined);
target('cmd.attack', 'Attack', 'Click an enemy unit or building.', 'attack', '⚔', undefined, ['military'], needMil);
target('cmd.amove', 'Attack-move', 'March to a point, fighting anything hostile on the way.', 'amove', '⚔', { military: 'A', villager: 'A' }, UNIT_CTX, needUnits, true);
target('cmd.patrol', 'Patrol', 'Walk back and forth, engaging enemies.', 'patrol', '⇄', { military: 'P' }, ['military'], needMil);
target('cmd.guard', 'Guard', 'Follow and protect a unit or building.', 'guard', '⛨', { military: 'G' }, ['military'], needMil);
target('cmd.garrison', 'Garrison', 'Enter a stronghold to heal. You can also right-click it.', 'garrison', '⌂', { military: 'I', villager: 'I' });
def({ id: 'cmd.stop', name: 'Stop', group: 'Military commands', ctx: UNIT_CTX, keys: { military: 'S', villager: 'S' }, minimal: true, icon: '■', check: needUnits, run: (app) => cmd.orderStop(G(app), ids(app.myUnits())) });
def({ id: 'cmd.hold', name: 'Hold position', desc: 'Stop and stand ground.', group: 'Military commands', ctx: ['military'], keys: { military: 'D' }, icon: '⛊', check: needMil, run: (app) => cmd.orderHold(G(app), ids(app.myUnits())) });
def({ id: 'cmd.retreat', name: 'Retreat', desc: 'Fall back to the nearest stronghold with room and heal.', group: 'Military commands', ctx: ['military'], keys: { military: 'R' }, icon: '↩', check: needMil,
  run: (app) => { if (!cmd.orderRetreat(G(app), ids(soldiers(app)))) app.note('No stronghold or rally point to retreat to.', 'bad'); } });
def({ id: 'cmd.ungarrison', name: 'Ungarrison', desc: 'Release every unit from the selected strongholds.', group: 'Military commands', ctx: ['garrison'], keys: { garrison: 'E' }, icon: '⇪',
  check: (app) => needStronghold(app) || (strongholds(app).some((b) => b.garrison.length) ? '' : 'Nobody is garrisoned here.'),
  run: (app) => { const g = G(app); for (const b of strongholds(app)) releaseAll(g, b); g.rebuildGrid(); } });
def({ id: 'cmd.releaseHealed', name: 'Release fully healed soldiers', group: 'Military commands', ctx: ['garrison'], keys: { garrison: 'F' }, icon: '✚',
  check: (app) => needStronghold(app) || (strongholds(app).some((b) => b.garrison.length) ? '' : 'Nobody is garrisoned here.'),
  run: (app) => { const g = G(app); for (const b of strongholds(app)) releaseAll(g, b, true); g.rebuildGrid(); } });
def({ id: 'cmd.autoRelease', name: 'Toggle auto-release when healed', group: 'Military commands', ctx: ['garrison'], icon: '⟳', check: needStronghold,
  run: (app) => { const bs = strongholds(app); const on = !bs.every((b) => b.autoRelease); for (const b of bs) b.autoRelease = on; } });
const STANCES: [Stance, string, string, string][] = [['aggressive', 'Aggressive', 'Chase enemies a long way.', '▲'], ['defensive', 'Defensive', 'Chase briefly, then return to post.', '◆'], ['stand', 'Stand ground', 'Fight only what comes within reach.', '●'], ['passive', 'Passive', 'Never attack on their own.', '○']];
for (const [s, name, desc, icon] of STANCES) def({ id: `stance.${s}`, name: `${name} stance`, desc, group: 'Military commands', ctx: ['military'], icon, check: needMil, run: (app) => cmd.setStance(G(app), ids(app.myUnits()), s) });
const FORMS: [Formation, string][] = [['line', '═'], ['box', '▦'], ['column', '║'], ['spread', '⁘']];
for (const [f, icon] of FORMS) def({ id: `formation.${f}`, name: `${f[0].toUpperCase() + f.slice(1)} formation`, desc: 'Used for the next move orders.', group: 'Military commands', ctx: ['military'], icon, check: needMil, run: (app) => { app.formation = f; } });
def({ id: 'formation.cycle', name: 'Select formation (cycle)', group: 'Military commands', ctx: ['military'], keys: { military: 'F' }, check: needMil,
  run: (app) => { const o: Formation[] = ['line', 'box', 'column', 'spread']; app.formation = o[(o.indexOf(app.formation) + 1) % 4]; app.note(`Formation: ${app.formation}.`, 'info'); } });
def({ id: 'cmd.autoRetreat', name: 'Cycle individual auto-retreat (rule / on / off)', group: 'Military commands', ctx: ['military'], icon: '♥', check: needMil,
  run: (app) => { const s = soldiers(app); const cur = s.every((u) => u.autoRetreat === true) ? true : s.every((u) => u.autoRetreat === false) ? false : null; const next = cur === null ? true : cur ? false : null; for (const u of s) u.autoRetreat = next; } });

// ------------------------------------------------------------------ production and research
const TRAIN_KEYS: Record<string, string> = { villager: 'Q', scout: 'W', militia: 'Q', swordsman: 'W', heavySwordsman: 'E', spearman: 'R', pikeman: 'T', archer: 'A', crossbowman: 'C', lightCavalry: 'L', knight: 'K', monk: 'O', ram: 'B', catapult: 'V' };
const ctxOfBuilding = (bt: string): KeyCtx => (bt === 'townCenter' ? 'townCenter' : BUILDINGS[bt].cat === 'mil' ? 'milBuilding' : BUILDINGS[bt].cat === 'def' ? 'defBuilding' : 'ecoBuilding');
for (const type of Object.keys(UNITS)) {
  const u = UNITS[type];
  const bt = trainerType(type);
  if (!bt) continue;
  const c = ctxOfBuilding(bt);
  def({
    id: `train.${type}`, name: `Train ${u.name}`, desc: `${u.desc} Uses the selected ${BUILDINGS[bt].name}; bound in the Global context it uses the least busy one.`, group: 'Unit production', ctx: [c, 'global'],
    keys: TRAIN_KEYS[type] ? { [c]: TRAIN_KEYS[type] } : undefined,
    check: (app) => {
      const g = G(app);
      if (u.unique && u.unique !== g.human.civ) return 'Not available to your civilization.';
      if (!trainersFor(app, type).length) return `No ${BUILDINGS[bt].name} to train a ${u.name}.`;
      const prob = trainProblem(g, 0, bt, type);
      if (prob) return prob === 'hidden' ? `${u.name} has been replaced by its upgrade.` : prob;
      return lacking(g, u.cost);
    },
    run: (app, n) => {
      const r = cmd.trainSpread(G(app), trainersFor(app, type), type, Math.max(1, n));
      if (r.n) { app.lastTrain = type; if (r.n < n && r.err) app.note(`Queued ${r.n} of ${n}: ${r.err}`, 'info'); } else if (r.err) app.note(r.err, 'bad');
    },
  });
}
const uniqueOf = (app: App) => Object.keys(UNITS).find((t) => UNITS[t].unique === G(app).human.civ) ?? '';
def({ id: 'train.unique', name: "Train your civilization's unique unit", group: 'Unit production', ctx: ['defBuilding', 'global'], keys: { defBuilding: 'Q' },
  check: (app) => { const t = uniqueOf(app); return t ? ACTION_MAP.get(`train.${t}`)!.check(app) : 'Your civilization has no unique unit.'; },
  run: (app, n) => ACTION_MAP.get(`train.${uniqueOf(app)}`)!.run(app, n) });
def({ id: 'train.again5', name: 'Queue five more of the last trained unit', group: 'Unit production', ctx: BLD,
  check: (app) => (app.lastTrain ? ACTION_MAP.get(`train.${app.lastTrain}`)!.check(app) : 'Train something first.'), run: (app) => ACTION_MAP.get(`train.${app.lastTrain}`)!.run(app, 5) });
def({ id: 'train.againLarge', name: 'Queue a large batch of the last trained unit', desc: 'The batch size is set in Settings → Interface.', group: 'Unit production', ctx: BLD,
  check: (app) => (app.lastTrain ? ACTION_MAP.get(`train.${app.lastTrain}`)!.check(app) : 'Train something first.'), run: (app) => ACTION_MAP.get(`train.${app.lastTrain}`)!.run(app, app.ui.batchLarge) });
def({ id: 'queue.repeat', name: 'Toggle repeat production', desc: 'Keep producing the last queued unit for as long as it can be paid for.', group: 'Unit production', ctx: ['townCenter', 'milBuilding', 'defBuilding'], icon: '↻',
  check: (app) => (app.selBuildings().some((b) => BUILDINGS[b.type].trains) ? '' : 'Select a production building.'),
  run: (app) => { const bs = app.selBuildings().filter((b) => BUILDINGS[b.type].trains); const on = !bs.every((b) => b.repeat); for (const b of bs) cmd.setRepeat(b, on); app.note(on ? 'Repeat production on.' : 'Repeat production off.', 'info'); } });
def({ id: 'queue.cancelLast', name: 'Cancel the last queued item', group: 'Unit production', ctx: BLD,
  check: (app) => (app.selBuildings().some((b) => b.queue.length) ? '' : 'Nothing is queued here.'),
  run: (app) => { const g = G(app); const b = app.selBuildings().filter((x) => x.queue.length).sort((x, y) => y.queue.length - x.queue.length)[0]; cmd.cancelQueue(g, b, b.queue.length - 1); } });
/** The Town Centers a bell command applies to: the selected ones, else every rung one (for the all clear), else the one nearest the last alarm (or the first). */
function bellTowers(app: App): Building[] {
  const g = G(app);
  const sel = app.selBuildings().filter((b) => b.type === 'townCenter' && b.progress >= 1);
  if (sel.length) return sel;
  const all = g.s.buildings.filter((b) => b.owner === 0 && b.type === 'townCenter' && b.progress >= 1);
  const rung = all.filter((b) => b.bell);
  if (rung.length) return rung;
  if (all.length < 2 || !g.alarm) return all.slice(0, 1);
  const a = g.alarm;
  return [all.slice().sort((p, q) => Math.hypot(p.x - a.x, p.y - a.y) - Math.hypot(q.x - a.x, q.y - a.y))[0]];
}
def({ id: 'tc.bell', name: 'Ring the town bell / sound the all clear', desc: 'Nearby villagers run into the Town Center, where every five of them add an arrow to its fire. Ring again to send them back to work.', group: 'Unit production', ctx: ['townCenter', 'global'], keys: { townCenter: 'B' }, icon: '♜',
  check: (app) => (bellTowers(app).length ? '' : 'You need a finished Town Center.'),
  run: (app) => {
    const g = G(app), tcs = bellTowers(app);
    if (tcs.some((b) => b.bell)) { let n = 0; for (const b of tcs) if (b.bell) n += cmd.allClear(g, b); app.note(n ? `All clear: ${n} villager${n === 1 ? '' : 's'} return${n === 1 ? 's' : ''} to work.` : 'All clear.', 'good'); }
    else {
      let n = 0, near = 0, full = 0;
      for (const b of tcs) { const r = cmd.ringBellInfo(g, b); n += r.called; near += r.near; full += r.noRoom; }
      const vs = (k: number) => `${k} villager${k === 1 ? '' : 's'}`;
      if (!near) app.note('No villagers are near enough to answer the bell.', 'bad');
      else if (!n) app.note(`No room: the Town Center and the strongholds near it are full (${vs(near)} could not shelter).`, 'bad');
      else app.note(`The bell rings: ${vs(n)} run${n === 1 ? 's' : ''} for shelter.${full ? ` No room for ${full} more.` : ''}`, full ? 'bad' : 'info');
    }
  } });
def({ id: 'age.advance', name: 'Advance to the next age', group: 'Unit production', ctx: ['townCenter', 'global'], keys: { townCenter: 'G' }, icon: '⇧',
  check: (app) => {
    const g = G(app), p = g.human;
    if (p.age >= 2) return 'The Castle Age is the final age.';
    if (!g.s.buildings.some((b) => b.owner === 0 && b.type === 'townCenter' && b.progress >= 1)) return 'You need a Town Center.';
    if (g.s.buildings.some((b) => b.owner === 0 && b.queue.some((q) => q.kind === 'age'))) return 'Already advancing.';
    return lacking(g, AGES[p.age + 1].cost);
  },
  run: (app) => { const g = G(app); const tc = app.selBuildings().find((b) => b.type === 'townCenter' && b.progress >= 1) ?? g.s.buildings.find((b) => b.owner === 0 && b.type === 'townCenter' && b.progress >= 1)!; const r = cmd.ageUp(g, tc); if (r) app.note(r, 'bad'); } });
for (const id of Object.keys(TECHS)) {
  const t = TECHS[id];
  const c = ctxOfBuilding(t.building);
  def({
    id: `research.${id}`, name: `Research ${t.name}`, desc: t.desc, group: 'Research', ctx: [c, 'global'],
    check: (app) => {
      const g = G(app);
      const prob = techProblem(g, 0, id);
      if (prob) return prob;
      if (!g.s.buildings.some((b) => b.owner === 0 && b.type === t.building && b.progress >= 1)) return `Needs a ${BUILDINGS[t.building].name}.`;
      return lacking(g, techCost(g, 0, id));
    },
    run: (app) => {
      const g = G(app);
      const ok = (b: Building) => b.owner === 0 && b.type === t.building && b.progress >= 1;
      const b = [...app.selBuildings().filter(ok), ...g.s.buildings.filter(ok)].sort((x, y) => x.queue.length - y.queue.length)[0];
      const r = cmd.research(g, b, id);
      if (r) app.note(r, 'bad');
    },
  });
}
for (const r of ['food', 'wood', 'stone'] as const) for (const buy of [false, true]) {
  def({ id: `market.${buy ? 'buy' : 'sell'}.${r}`, name: `${buy ? 'Buy' : 'Sell'} 100 ${r}`, group: 'Unit production', ctx: ['ecoBuilding', 'global'], check: (app) => (hasMarket(G(app), 0) ? '' : 'You need a Market.'), run: (app) => { marketTrade(G(app), 0, r, buy); } });
}
// rally points
const producers = (app: App) => app.selBuildings().filter((b) => BUILDINGS[b.type].trains || isStronghold(b.type));
const needProducer = (app: App) => (producers(app).length ? '' : 'Select a production building or stronghold.');
def({ id: 'rally.set', name: 'Set rally point', desc: 'Click the map, a resource, or a friendly stronghold. Applies to every selected building.', group: 'Unit production', ctx: BLD, icon: '⚑', check: needProducer, run: (app) => app.setMode({ t: 'target', cmd: 'rally' }) });
def({ id: 'rally.army', name: 'New units join the automated army', group: 'Unit production', ctx: BLD, icon: '⚔', check: needProducer,
  run: (app) => { const bs = producers(app); const on = !bs.every((b) => b.rallyMode === 'army'); for (const b of bs) cmd.setRallyMode(b, on ? 'army' : ''); app.note(on ? 'New units from here join the automated army.' : 'New units from here are yours to command.', 'info'); } });
def({ id: 'rally.defense', name: 'New units join the defense', desc: 'Their post is the rally point.', group: 'Unit production', ctx: BLD, icon: '⛨', check: needProducer,
  run: (app) => { const bs = producers(app); const on = !bs.every((b) => b.rallyMode === 'def'); for (const b of bs) cmd.setRallyMode(b, on ? 'def' : ''); app.note(on ? 'New units from here join the defense at the rally point.' : 'New units from here are yours to command.', 'info'); } });
def({ id: 'rally.group', name: 'New units join a control group (cycle)', desc: 'Cycles through your existing control groups, then off.', group: 'Unit production', ctx: BLD, icon: '#', check: needProducer,
  run: (app) => {
    const g = G(app), bs = producers(app);
    const live = g.s.groups.map((l, i) => (l && l.some((id) => g.units.has(id) || g.buildings.has(id)) ? i : -1)).filter((i) => i >= 0);
    if (!live.length) { app.note('Create a control group first (Ctrl + number).', 'bad'); return; }
    const cur = bs[0].rallyMode === 'group' ? live.indexOf(bs[0].rallyGroup ?? -1) : -1;
    const next = cur + 1 < live.length ? live[cur + 1] : -1;
    for (const b of bs) cmd.setRallyMode(b, next >= 0 ? 'group' : '', next);
    app.note(next >= 0 ? `New units from here join control group ${next}.` : 'New units from here no longer join a group.', 'info');
  } });

// ------------------------------------------------------------------ automation
const AUTO: KeyCtx[] = ['automation'];
for (const [sys, name, key] of [['eco', 'economy automation', 'Shift+E'], ['army', 'army production', 'Shift+A'], ['campaign', 'military campaign', 'Shift+C'], ['defense', 'defense automation', 'Shift+D'], ['research', 'technology automation', 'Shift+R'], ['age', 'age advancement', '']] as const) {
  def({ id: `auto.toggle.${sys}`, name: `Toggle ${name}`, group: 'Automation', ctx: AUTO, keys: key ? { automation: key } : undefined,
    check: (app) => { const A = G(app).s.auto; return sys === 'campaign' && !A.campaign.on && (A.campaign.target < 0) ? 'Choose a campaign target in Kingdom management first.' : ''; },
    run: (app) => {
      const g = G(app), on = !au.isOn(g.s.auto, sys);
      if (sys === 'campaign' && on) { const r = au.startCampaign(g); if (r) { app.note(r, 'bad'); return; } }
      else au.setSystem(g, sys, on);
      app.note(`${au.SYS_NAMES[sys]}: ${on ? 'on' : 'off'}.`, on ? 'good' : 'info');
    } });
}
def({ id: 'auto.pauseAll', name: 'Pause all automation', group: 'Automation', ctx: AUTO, keys: { automation: 'Shift+P' }, run: (app) => { au.pauseAll(G(app), true); app.note('All automation paused.', 'info'); } });
def({ id: 'auto.resume', name: 'Resume automation', group: 'Automation', ctx: AUTO, run: (app) => { au.pauseAll(G(app), false); app.note('Automation resumed.', 'good'); } });
def({ id: 'auto.dashboard', name: 'Open automation dashboard', group: 'Automation', ctx: AUTO, keys: { automation: 'O' }, icon: '♛', run: (app) => app.menus.kingdom() });
const assign = (id: string, name: string, how: au.Assign, need: (app: App) => string, done: string, icon: string, desc = '') =>
  def({ id, name, desc, group: 'Automation', ctx: ['automation', 'villager', 'military'], icon, check: need, run: (app) => { const n = au.assignUnits(G(app), ids(app.myUnits()), how); app.note(n ? `${n} unit${n === 1 ? '' : 's'} ${done}.` : 'None of the selected units can do that.', n ? 'good' : 'bad'); } });
assign('auto.assign', 'Assign selected units to automation', 'auto', needUnits, 'handed to your advisors', '♛', 'Villagers go to the economy, soldiers to the automated army.');
assign('auto.manual', 'Remove selected units from automation (manual control)', 'manual', needUnits, 'are now under your manual control', '✋', 'Advisors will never give these units orders.');
assign('auto.army', 'Assign selected soldiers to the automated army', 'army', needMil, 'joined the automated army', '⚔');
assign('auto.defense', 'Assign selected soldiers to defense', 'def', needMil, 'now defend where they stand', '⛨', 'Their post is where they are standing now.');
assign('auto.eco', 'Assign selected villagers to economic management', 'eco', needVil, 'assigned to the economy', '⚒');
assign('auto.clear', 'Clear automation assignment', 'none', needUnits, 'are unassigned', '∅');
def({ id: 'auto.resumeUnits', name: 'Return overridden units to automation now', group: 'Automation', ctx: ['automation', 'villager', 'military'], icon: '⟲', check: needUnits, run: (app) => { au.resumeUnits(G(app), ids(app.myUnits())); } });

// ------------------------------------------------------------------ camera and interface
const CAM: KeyCtx[] = ['camera'];
def({ id: 'cam.selection', name: 'Center camera on selected units', group: 'Camera and interface', ctx: CAM, keys: { camera: 'Z' },
  check: (app) => (app.sel.length ? '' : 'Nothing is selected.'),
  run: (app) => { const g = G(app); const u = app.selUnits()[0]; if (u) app.centerOn(u.x, u.y); else { const b = g.buildings.get(app.sel[0]); if (b) app.centerOn(b.x + b.w / 2, b.y + b.h / 2); } } });
def({ id: 'cam.townCenter', name: 'Center camera on Town Center', group: 'Camera and interface', ctx: CAM, keys: { camera: 'Home' },
  run: (app) => { const b = G(app).s.buildings.find((x) => x.owner === 0 && x.type === 'townCenter'); if (b) app.centerOn(b.x + b.w / 2, b.y + b.h / 2); else app.note('You have no Town Center.', 'info'); } });
def({ id: 'cam.lastAttack', name: 'Jump to the last attack', desc: 'Centre the camera where your units or buildings were last attacked.', group: 'Camera and interface', ctx: CAM, keys: { camera: 'J' },
  check: (app) => (G(app).alarm ? '' : 'You have not been attacked yet.'),
  run: (app) => { const a = G(app).alarm; if (!a) return; app.centerOn(a.x, a.y); const ago = Math.round(G(app).s.time - a.t); app.note(`Last attack${G(app).s.players[a.by] ? ` by ${G(app).s.players[a.by].name}` : ''}, ${ago < 5 ? 'just now' : `${ago} s ago`}.`, 'info'); } });
def({ id: 'cam.zoomIn', name: 'Zoom in', group: 'Camera and interface', ctx: CAM, keys: { camera: ']' }, run: (app) => app.zoomBy(1.2) });
def({ id: 'cam.zoomOut', name: 'Zoom out', group: 'Camera and interface', ctx: CAM, keys: { camera: '[' }, run: (app) => app.zoomBy(1 / 1.2) });
def({ id: 'ui.toggleHud', name: 'Toggle HUD', desc: 'Hide or show the bottom panels.', group: 'Camera and interface', ctx: CAM, keys: { camera: 'Tab' }, minimal: true, run: (app) => app.toggleHud() });
def({ id: 'ui.fullBattlefield', name: 'Toggle full battlefield mode', group: 'Camera and interface', ctx: CAM, run: (app) => { app.ui.fullBattlefield = !app.ui.fullBattlefield; app.applyUi(); } });
def({ id: 'ui.toggleMinimap', name: 'Toggle minimap', group: 'Camera and interface', ctx: CAM, run: (app) => { app.ui.showMini = !app.ui.showMini; app.applyUi(); } });
def({ id: 'ui.healthBars', name: 'Toggle health bars', desc: 'Cycles: injured only, always, selected only, hidden.', group: 'Camera and interface', ctx: CAM, keys: { camera: 'L' },
  run: (app) => { const o = ['injured', 'always', 'selected', 'hidden']; app.ui.healthBars = o[(o.indexOf(app.ui.healthBars) + 1) % o.length]; app.applyUi(); app.note(`Health bars: ${app.ui.healthBars}.`, 'info'); } });
def({ id: 'menu.diplomacy', name: 'Open diplomacy', group: 'Camera and interface', ctx: CAM, keys: { camera: 'Y' }, run: (app) => app.menus.diplomacy() });
def({ id: 'menu.tech', name: 'Open technology tree', group: 'Camera and interface', ctx: CAM, keys: { camera: 'N' }, run: (app) => app.menus.techTree() });
def({ id: 'menu.heroes', name: 'Open Hall of Heroes', group: 'Camera and interface', ctx: CAM, keys: { camera: 'H' }, run: (app) => app.menus.heroes() });
def({ id: 'menu.stats', name: 'Open statistics', group: 'Camera and interface', ctx: CAM, keys: { camera: 'K' }, run: (app) => app.menus.stats(false) });
def({ id: 'menu.settings', name: 'Open settings', group: 'Camera and interface', ctx: CAM, run: (app) => app.menus.settings() });
def({ id: 'menu.hotkeys', name: 'Open keyboard shortcuts', group: 'Camera and interface', ctx: CAM, run: (app) => app.menus.settings('hotkeys') });
def({ id: 'menu.messages', name: 'Open message log', group: 'Camera and interface', ctx: CAM, run: (app) => app.menus.messages() });

// ------------------------------------------------------------------ game controls
def({ id: 'game.pause', name: 'Pause or resume', desc: 'You can still give orders while paused.', group: 'Game controls', ctx: ['global'], keys: { global: 'Space' }, minimal: true, run: (app) => app.togglePause() });
const SPEEDS = [0.5, 1, 2, 3, 5];
def({ id: 'game.faster', name: 'Increase game speed', group: 'Game controls', ctx: ['global'], keys: { global: ['=', 'Num+'] }, run: (app) => app.setSpeed(SPEEDS[Math.min(4, SPEEDS.indexOf(app.speed) + 1)]) });
def({ id: 'game.slower', name: 'Decrease game speed', group: 'Game controls', ctx: ['global'], keys: { global: ['-', 'Num-'] }, run: (app) => app.setSpeed(SPEEDS[Math.max(0, SPEEDS.indexOf(app.speed) - 1)]) });
def({ id: 'game.quickSave', name: 'Quick save', desc: 'Saves into the "Quick save" slot.', group: 'Game controls', ctx: ['global'], keys: { global: 'Ctrl+S' }, run: (app) => app.quickSave() });
def({ id: 'menu.save', name: 'Open save menu', group: 'Game controls', ctx: ['global'], keys: { global: 'F2' }, run: (app) => app.menus.saves('save') });
def({ id: 'menu.load', name: 'Open load menu', group: 'Game controls', ctx: ['global'], keys: { global: 'F3' }, run: (app) => app.menus.saves('load') });
def({ id: 'dev.panel', name: 'Toggle developer tools', group: 'Developer mode', ctx: ['dev'], keys: { dev: '`' }, check: (app) => (G(app).s.settings.devMode ? '' : 'Developer mode is off.'), run: (app) => app.menus.toggleDev() });

export const ACTION_MAP = new Map(ACTIONS.map((a) => [a.id, a]));
void ALL_SEL;

/** The contexts active for the current selection, most specific first (this is the priority order). */
export function activeContexts(app: App): KeyCtx[] {
  const out: KeyCtx[] = [];
  const us = app.myUnits();
  const mil = us.some(isMil), vil = us.some(isVil);
  if (mil) out.push('military');
  if (vil) out.push('villager');
  const b = app.selBuildings()[0];
  if (b && !us.length) {
    if (isStronghold(b.type)) out.push('garrison');
    out.push(ctxOfBuilding(b.type));
  }
  out.push('automation', 'camera');
  if (app.game?.s.settings.devMode) out.push('dev');
  out.push('global');
  return out;
}

/** Built-in shortcut profiles, generated from the registry. */
export function builtinProfiles(): Record<string, Binds> {
  const classic = emptyBinds(), minimal = emptyBinds();
  for (const a of ACTIONS) {
    if (!a.keys) continue;
    for (const c of Object.keys(a.keys) as KeyCtx[]) {
      const ks = a.keys[c]!;
      for (const k of Array.isArray(ks) ? ks : [ks]) { classic[c][k] = a.id; if (a.minimal) minimal[c][k] = a.id; }
    }
  }
  return { 'Classic RTS': classic, 'Minimal shortcuts': minimal };
}

/** Actions that may be bound in a context, grouped for the editor. */
export function actionsFor(ctx: KeyCtx): Action[] { return ACTIONS.filter((a) => a.ctx.includes(ctx)); }
