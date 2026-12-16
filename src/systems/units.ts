// Per-tick unit behaviour: order state machines, stances, auto-targeting, monks and wildlife.
import { type Game, distRect } from '../core/game';
import type { Unit, Building, Order } from '../core/types';
import { UNITS, unitRadius, type UnitCfg } from '../config/units';
import { unitStats, type UStats } from '../entities/stats';
import { approach, goTo, moveDirect, separate } from './movement';
import { acquire, distTo, getTarget, isUnit, strike, targetRadius, damageUnit } from '../combat/combat';
import { doGather, doBuild, doRepair, doPlant, findNodeNear, gatherOrderFor } from '../resources/gathering';
import { checkRetreat, startRetreat } from '../healing/retreat';
import { enterGarrison, garrisonProblem, resumeFromBell } from '../healing/garrison';

export function updateUnits(g: Game, dt: number) {
  const units = g.s.units, tick = g.s.tick;
  for (let i = 0; i < units.length; i++) {
    const u = units[i];
    if (u.dead || u.inside) continue;
    u.px = u.x; u.py = u.y;
    updateUnit(g, u, dt, tick);
  }
  separate(g);
}

function done(u: Unit) { u.order = null; u.path = null; u.gk = -1; u.hx = u.x; u.hy = u.y; }

/** Close with a target and attack it. Returns false when the unit should give the target up. */
function engage(g: Game, u: Unit, st: UStats, t: Unit | Building, dt: number, explicit: boolean): boolean {
  const d = distTo(u, t);
  const reach = st.range > 0 ? st.range + targetRadius(t) : 0.45 + unitRadius(u.type) + (isUnit(t) ? unitRadius(t.type) : 0.3);
  if (d <= reach) {
    u.path = null; u.gk = -1;
    if (st.minRange && d < st.minRange) return explicit;
    if (u.cd <= 0) strike(g, u, st, t);
    return true;
  }
  if (!explicit && u.stance === 'stand') return false;
  const step = st.speed * dt;
  if (isUnit(t)) goTo(g, u, t.x, t.y, step);
  else if (approach(g, u, t.x, t.y, t.x + t.w - 1, t.y + t.h - 1, 1, step) && distTo(u, t) > reach + 0.6) return false;
  return true;
}

function findPatient(g: Game, u: Unit): number {
  const pri = g.s.settings.healing.monkRankPriority;
  let best = 0, bs = 1e9;
  g.forNear(u.x, u.y, 8, (v) => {
    if (v === u || v.owner < 0 || !g.allied(u.owner, v.owner) || !UNITS[v.type].military) return;
    const max = unitStats(g, v).maxHp;
    if (v.hp >= max - 0.5) return;
    const f = v.hp / max;
    const crit = f < 0.5;
    const score = f - (crit ? 1 : 0) - (pri ? v.rank * (crit ? 0.2 : 0.05) : 0) + Math.hypot(v.x - u.x, v.y - u.y) * 0.01;
    if (score < bs) { bs = score; best = v.id; }
  });
  return best;
}

function updateAnimal(g: Game, u: Unit, cfg: UnitCfg, st: UStats, dt: number) {
  if (u.target) {
    const t = g.units.get(u.target);
    if (!t || t.dead || t.inside || Math.hypot(t.x - u.x, t.y - u.y) > 9) { u.target = 0; return; }
    const d = Math.hypot(t.x - u.x, t.y - u.y);
    if (d <= 1.0) { if (u.cd <= 0) { u.cd = st.reload; u.anim = 0.3; damageUnit(g, t, { atk: st.attack, type: '', pierce: false, unit: u, owner: -1, fromBuilding: false }); } }
    else moveDirect(g, u, t.x, t.y, st.speed * dt);
    return;
  }
  const o = u.order;
  if (o && o.t === 'move') {
    const fleeing = u.role === 'flee';
    if (moveDirect(g, u, o.x, o.y, st.speed * dt * (fleeing ? 1 : 0.35)) || u.stuck > 4 || g.s.time > u.timer) { u.order = null; u.stuck = 0; u.role = undefined; u.timer = g.s.time + 3 + g.rand() * 10; }
    return;
  }
  if (g.s.time > u.timer) {
    const a = g.rand() * 6.283, r = 1 + g.rand() * 4;
    const x = u.hx + Math.cos(a) * r, y = u.hy + Math.sin(a) * r;
    u.timer = g.s.time + 6;
    if (g.canStand(x, y, -1)) u.order = { t: 'move', x, y, gx: x, gy: y };
  }
}

function updateUnit(g: Game, u: Unit, dt: number, tick: number) {
  const cfg = UNITS[u.type];
  if (u.cd > 0) u.cd -= dt;
  if (u.anim > 0) u.anim -= dt;
  u.moving = false;
  const st = unitStats(g, u);
  if (cfg.cls === 'animal') { updateAnimal(g, u, cfg, st, dt); return; }

  if (!g.canStand(u.x, u.y, u.owner)) {
    const f = g.nearestFree(u.x, u.y, u.owner);
    if (f) { u.x = f.x; u.y = f.y; u.path = null; u.gk = -1; }
  }
  const stag = (tick + u.id) % 5 === 0;
  const s = g.s.settings;
  if (cfg.military) {
    if (stag) checkRetreat(g, u, st);
    if (s.healing.passiveRegen > 0 && u.hp < st.maxHp) u.hp = Math.min(st.maxHp, u.hp + st.maxHp * s.healing.passiveRegen * dt);
  }
  const step = st.speed * dt;

  // ---- automatically acquired target ----
  if (u.target) {
    const t = getTarget(g, u.target);
    let ok = !!t && g.hostile(u.owner, t.owner) && !u.retreating;
    let leashed = false;
    if (ok && u.order?.t !== 'guard') {
      const leash = u.stance === 'defensive' ? 6 : s.maxPursuit;
      if (Math.hypot(u.x - u.hx, u.y - u.hy) > leash) { ok = false; leashed = true; }
    }
    if (ok && engage(g, u, st, t!, dt, false)) return;
    u.target = 0; u.path = null; u.gk = -1; u.los = undefined;
    if (!u.order && (leashed || u.stance === 'defensive') && Math.hypot(u.x - u.hx, u.y - u.hy) > 2) {
      u.order = { t: 'move', x: u.hx, y: u.hy, gx: u.hx, gy: u.hy };
    }
  }

  let o = u.order;
  if (!o && u.queue.length) { o = u.order = u.queue.shift()!; u.path = null; u.gk = -1; }
  if (!o) {
    if (!stag) return;
    if (cfg.cls === 'monk') { const id = findPatient(g, u); if (id) u.order = { t: 'heal', id }; return; }
    if (cfg.military && cfg.attack > 0 && u.stance !== 'passive') {
      const r = u.stance === 'stand' ? (st.range > 0 ? st.range + 0.5 : 1.4) : Math.max(st.range + 1.5, 6.5);
      const id = acquire(g, u, r);
      if (id) u.target = id;
    }
    return;
  }

  switch (o.t) {
    case 'move':
      if (approach(g, u, o.gx | 0, o.gy | 0, o.gx | 0, o.gy | 0, 0, step, o.x, o.y)) {
        if (u.retreating) { u.retreating = false; u.noRetreat = true; }
        done(u);
      }
      break;
    case 'amove': {
      if (stag && cfg.attack > 0) {
        const id = acquire(g, u, Math.max(st.range + 1.5, 6.5));
        if (id) { u.target = id; u.hx = u.x; u.hy = u.y; u.path = null; u.gk = -1; return; }
      }
      if (approach(g, u, o.gx | 0, o.gy | 0, o.gx | 0, o.gy | 0, 0, step, o.x, o.y)) done(u);
      break;
    }
    case 'attack': {
      const t = getTarget(g, o.id);
      if (!t || cfg.attack <= 0 || (cfg.onlyBuildings && isUnit(t)) || !engage(g, u, st, t, dt, true)) done(u);
      break;
    }
    case 'hunt': {
      const t = g.units.get(o.id);
      if (t && !t.dead) { if (!engage(g, u, st, t, dt, true)) done(u); break; }
      // the animal is down: gather the carcass, or look for more game nearby
      const n = findNodeNear(g, u.x, u.y, ['carcass'], 8);
      if (n) { u.order = gatherOrderFor(g, { node: n }); u.path = null; u.gk = -1; break; }
      let next = 0, bd = 12 * 12;
      g.forNear(u.x, u.y, 12, (v) => { if (v.owner < 0) { const d = (v.x - u.x) ** 2 + (v.y - u.y) ** 2; if (d < bd) { bd = d; next = v.id; } } });
      if (next) o.id = next; else done(u);
      break;
    }
    case 'gather': doGather(g, u, o, dt, st); break;
    case 'build': doBuild(g, u, o, dt, st); break;
    case 'repair': doRepair(g, u, o, dt, st); break;
    case 'plant': doPlant(g, u, o, dt, st); break;
    case 'garrison': {
      const b = g.buildings.get(o.id);
      const prob = b ? garrisonProblem(g, u, b) : 'gone';
      if (prob || !b) {
        // called in by a bell and the shelter is gone or full: back to the work it left
        if (u.bell) { resumeFromBell(u); break; }
        if (u.retreating) { if (!startRetreat(g, u, o.id)) done(u); }
        else { if (u.owner === 0 && b) g.note(prob, 'bad', u.x, u.y); done(u); }
        break;
      }
      if (distRect(u.x, u.y, b) <= 1.35) enterGarrison(g, u, b);
      else if (approach(g, u, b.x, b.y, b.x + b.w - 1, b.y + b.h - 1, 1, step)) {
        if (distRect(u.x, u.y, b) <= 2) enterGarrison(g, u, b); else { u.retreating = false; done(u); }
      }
      break;
    }
    case 'patrol': {
      if (stag && cfg.attack > 0) {
        const id = acquire(g, u, Math.max(st.range + 1.5, 6.5));
        if (id) { u.target = id; u.hx = u.x; u.hy = u.y; u.path = null; u.gk = -1; return; }
      }
      const tx = o.leg ? o.x2 : o.x1, ty = o.leg ? o.y2 : o.y1;
      if (approach(g, u, tx | 0, ty | 0, tx | 0, ty | 0, 0, step, tx, ty)) { o.leg = o.leg ? 0 : 1; u.path = null; u.gk = -1; }
      break;
    }
    case 'guard': {
      const tu = g.units.get(o.id), tb = g.buildings.get(o.id);
      if ((!tu || tu.dead) && (!tb || tb.dead)) { done(u); break; }
      const gx = tu ? tu.x : tb!.x + tb!.w / 2, gy = tu ? tu.y : tb!.y + tb!.h / 2;
      if (tu && tu.inside) break;
      u.hx = gx; u.hy = gy;
      if (stag && cfg.attack > 0) { const id = acquire(g, u, 7); if (id) { u.target = id; return; } }
      const keep = tb ? Math.max(tb.w, tb.h) / 2 + 2 : 2.2;
      if (Math.hypot(u.x - gx, u.y - gy) > keep) goTo(g, u, gx, gy, step);
      break;
    }
    case 'heal': {
      const t = g.units.get(o.id);
      if (!t || t.dead || t.inside || !g.allied(u.owner, t.owner)) { done(u); break; }
      const max = unitStats(g, t).maxHp;
      if (t.hp >= max) { done(u); break; }
      if (Math.hypot(t.x - u.x, t.y - u.y) <= s.healing.monkRange) {
        const h = Math.min(max - t.hp, max * s.healing.monkRate * dt);
        t.hp += h; t.healT = g.s.time; u.anim = 0.2;
        g.s.players[u.owner].stats.healed += h;
        if (t.x !== u.x) u.face = t.x > u.x ? 1 : -1;
        // re-evaluate now and then so the most urgent patient is treated
        if (stag && (g.s.tick + u.id) % 25 === 0) { const id = findPatient(g, u); if (id && id !== o.id) o.id = id; }
      } else goTo(g, u, t.x, t.y, step);
      break;
    }
  }
}

export type { Order };
