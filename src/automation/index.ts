// Kingdom management: the player's advisors. One think per game second, human player only.
//
// Rules that keep the player in charge:
//  * Every advisor is off in a new game and can be switched on or off at any moment.
//  * Advisors issue the same commands the player can, and pay the same costs.
//  * A unit set to MANUAL is never touched. A manual order to an automated unit overrides
//    the advisors until that task ends (or until the unit is handed back, per settings).
//  * Spending goes through one shared budget with player-ranked priorities (budget.ts).
import type { Game } from '../core/game';
import type { Unit } from '../core/types';
import { UNITS } from '../config/units';
import { asAutomation } from '../core/commands';
import { rotateReservations, release } from './budget';
import { makeCtx } from './context';
import { runEconomy } from './economy';
import { runProduction } from './production';
import { runResearch, runAge } from './research';
import { runCampaign, standDown, rallyPoint } from './campaign';
import { runDefense, clearStations } from './defense';
import { AUTO_SYS, type AutoCat, type AutoState, type AutoSys } from './state';

const SYS_CATS: Record<AutoSys, AutoCat[]> = { eco: ['villagers', 'economy', 'expansion'], army: ['military'], campaign: [], defense: ['defense'], research: ['research'], age: ['age'] };
const sysOn = (A: AutoState, s: AutoSys) => (s === 'eco' ? A.eco.on : s === 'army' ? A.army.on : s === 'campaign' ? A.campaign.on : s === 'defense' ? A.defense.on : s === 'research' ? A.research.on : A.age.on);
export const isOn = sysOn;
export const anyOn = (A: AutoState) => AUTO_SYS.some((s) => sysOn(A, s));

export function updateAutomation(g: Game) {
  const A = g.s.auto;
  if (!A || g.s.time < A.nextThink) return;
  A.nextThink = g.s.time + 1;
  const p = g.human;
  if (!p.alive) return;
  // a finished manual task hands the unit back (garrisoned units stay put until released)
  if (A.resumeAfterManual) for (const u of g.s.units) if (u.ovr && u.owner === 0 && !u.inside && !u.order && !u.queue.length && !u.target && !u.retreating) u.ovr = false;
  for (const s of AUTO_SYS) if (!sysOn(A, s)) { A.status[s].text = 'Off'; A.status[s].objective = ''; A.status[s].need = ''; if (s !== 'campaign' && s !== 'defense') A.status[s].units = 0; }
  if (!anyOn(A)) return;
  if (A.paused) { for (const s of AUTO_SYS) if (sysOn(A, s)) A.status[s].text = 'Paused'; return; }
  rotateReservations(A);
  asAutomation(() => {
    const c = makeCtx(g, p);
    if (A.defense.on) runDefense(g, c);
    if (A.eco.on) runEconomy(g, c);
    if (A.age.on) runAge(g, c);
    if (A.army.on) runProduction(g, c);
    if (A.research.on) runResearch(g, c);
    if (A.campaign.on) runCampaign(g, c);
  });
}

// ------------------------------------------------------------------ controls (UI, hotkeys, tests)
export function setSystem(g: Game, sys: AutoSys, on: boolean) {
  const A = g.s.auto;
  if (sysOn(A, sys) === on) return;
  switch (sys) {
    case 'eco': A.eco.on = on; break;
    case 'army': A.army.on = on; break;
    case 'research': A.research.on = on; break;
    case 'age': A.age.on = on; break;
    case 'defense':
      A.defense.on = on;
      if (!on) for (const u of g.s.units) if (u.owner === 0) { if (u.job === 'resp' || u.job === 'shelter') u.job = undefined; if (!u.auto) { u.postX = undefined; u.postY = undefined; } }
      if (!on) clearStations(g);
      break;
    case 'campaign':
      if (on) startCampaign(g); else cancelCampaign(g);
      break;
  }
  if (!on) release(A, SYS_CATS[sys]);
  A.nextThink = 0;
}

export function startCampaign(g: Game): string {
  const C = g.s.auto.campaign;
  const tp = g.s.players[C.target];
  if (!tp || tp.id === 0 || !tp.alive) return 'Choose an enemy civilization to attack first.';
  if (!g.hostile(0, tp.id)) return `You are not at war with ${tp.name}.`;
  C.on = true; C.paused = false; C.phase = 'assemble'; C.note = '';
  g.s.auto.nextThink = 0;
  return '';
}
export function pauseCampaign(g: Game, paused: boolean): string {
  const C = g.s.auto.campaign;
  if (!C.on) return 'No campaign is running.';
  if (!paused) {
    const tp = g.s.players[C.target];
    if (!tp || !g.hostile(0, tp.id)) return `You are not at war with ${tp?.name ?? 'that civilization'}.`;
  }
  C.paused = paused; C.note = paused ? 'Paused by you.' : '';
  if (paused) { asAutomation(() => standDown(g, null)); C.phase = 'assemble'; }
  g.s.auto.nextThink = 0;
  return '';
}
export function cancelCampaign(g: Game) {
  const C = g.s.auto.campaign;
  const was = C.on;
  C.on = false; C.paused = false; C.phase = 'idle'; C.note = '';
  if (was) asAutomation(() => { const c = makeCtx(g, g.human); standDown(g, c, rallyPoint(g, c, g.s.players[C.target])); });
  for (const u of g.s.units) if (u.owner === 0 && u.auto === 'army' && u.job) u.job = undefined;
}
/** Point a running campaign at a different enemy. */
export function retargetCampaign(g: Game, pid: number): string {
  const C = g.s.auto.campaign;
  const tp = g.s.players[pid];
  if (!tp || pid === 0 || !tp.alive) return 'That civilization cannot be attacked.';
  if (C.on && !g.hostile(0, pid)) return `You are not at war with ${tp.name}.`;
  if (C.target !== pid) { C.target = pid; C.objId = 0; if (C.on) { asAutomation(() => standDown(g, null)); C.phase = 'assemble'; C.paused = false; C.note = ''; } }
  return '';
}

export function pauseAll(g: Game, paused: boolean) { g.s.auto.paused = paused; g.s.auto.nextThink = 0; }
export function disableAll(g: Game) { for (const s of AUTO_SYS) setSystem(g, s, false); g.s.auto.paused = false; }

export type Assign = 'auto' | 'eco' | 'army' | 'def' | 'manual' | 'none';
/**
 * Change who controls units. 'auto' picks the natural advisor (villagers: economy,
 * soldiers: army). 'manual' reserves them for the player; 'none' clears any assignment.
 * Returns how many units changed.
 */
export function assignUnits(g: Game, ids: number[], how: Assign): number {
  let n = 0;
  for (const id of ids) {
    const u = g.units.get(id);
    if (!u || u.owner !== 0 || u.dead) continue;
    const mil = UNITS[u.type].military, vil = u.type === 'villager';
    let role: Unit['auto'] = '';
    if (how === 'eco' || (how === 'auto' && vil)) { if (!vil) continue; role = 'eco'; }
    else if (how === 'army' || (how === 'auto' && mil)) { if (!mil) continue; role = 'army'; }
    else if (how === 'def') { if (!mil) continue; role = 'def'; }
    else if (how === 'auto') continue;
    u.ovr = false; u.job = undefined;
    u.manual = how === 'manual' ? true : undefined;
    u.auto = role || undefined;
    if (role === 'def') { u.postX = u.x; u.postY = u.y; } else { u.postX = undefined; u.postY = undefined; }
    n++;
  }
  g.s.auto.nextThink = 0;
  return n;
}
/** Hand temporarily overridden units back to their advisors right away. */
export function resumeUnits(g: Game, ids: number[]) { for (const id of ids) { const u = g.units.get(id); if (u && u.owner === 0) u.ovr = false; } }

export * from './state';
export { unitMode, vilManaged } from './context';
