// Damage, kill attribution, projectiles and target acquisition.
import { type Game, distRect } from '../core/game';
import type { Unit, Building, Projectile } from '../core/types';
import { UNITS, unitRadius } from '../config/units';
import { BUILDINGS } from '../config/buildings';
import { unitStats, type UStats } from '../entities/stats';
import { addKill } from './veterans';
import { ejectAll } from '../healing/garrison';
import { spawnNode } from '../entities/factory';
import { W } from '../core/types';

/** Counter multiplier of an attacker type against a target unit type. */
export function counterMult(attackerType: string, targetType: string): number {
  const bonus = UNITS[attackerType]?.bonus;
  if (!bonus) return 1;
  const t = UNITS[targetType];
  let m = bonus[t.cls] ?? 1;
  for (const tag of t.tags) if (bonus[tag] && bonus[tag] > m) m = bonus[tag];
  return m;
}

export interface DamageSource {
  atk: number;
  type: string; // attacker unit type ('' for buildings)
  pierce: boolean;
  unit: Unit | null; // the soldier credited with the blow, if any
  owner: number;
  fromBuilding: boolean;
}

export function damageUnit(g: Game, t: Unit, src: DamageSource) {
  if (t.dead || t.inside) return;
  const ts = unitStats(g, t);
  const mult = src.type ? counterMult(src.type, t.type) : 1;
  const dmg = Math.max(1, src.atk * mult - (src.pierce ? ts.pierceArmor : ts.armor));
  const dealt = Math.min(dmg, t.hp);
  t.hp -= dmg;
  t.dmgTaken += dealt;
  if (src.unit && !src.unit.dead) src.unit.dmgDealt += dealt;
  const tc = UNITS[t.type];
  // reactions
  if (tc.cls === 'animal') {
    if (src.unit) { if (t.type === 'boar') t.target = src.unit.id; else { t.order = { t: 'move', x: t.x + (t.x - src.unit.x) * 2, y: t.y + (t.y - src.unit.y) * 2, gx: 0, gy: 0 }; t.path = null; t.timer = g.s.time + 4; t.role = 'flee'; } }
  } else if (src.unit && tc.military && tc.attack > 0 && !t.target && !t.retreating && t.stance !== 'passive' && g.hostile(t.owner, src.owner)) {
    const o = t.order;
    if (!o || o.t === 'amove' || o.t === 'patrol' || o.t === 'guard') { if (!o) { t.hx = t.x; t.hy = t.y; } t.target = src.unit.id; }
  }
  if (t.owner === 0 && src.owner !== 0) { g.push({ t: 'alert', x: t.x, y: t.y }); if (src.owner > 0) g.alarm = { x: t.x, y: t.y, t: g.s.time, by: src.owner }; }
  if (t.owner >= 0 && src.owner >= 0 && src.owner !== t.owner) {
    const ai = g.s.ai[t.owner];
    if (ai && g.s.tick % 5 === 0) ai.opinion[src.owner] = Math.max(-100, ai.opinion[src.owner] - 0.5);
  }
  if (t.hp <= 0) killUnit(g, t, src);
}

export function killUnit(g: Game, t: Unit, src: DamageSource | null) {
  if (t.dead) return;
  t.dead = true;
  t.hp = 0;
  const tc = UNITS[t.type];
  g.push({ t: 'fx', kind: 'death', x: t.x, y: t.y, utype: t.type, owner: t.owner, rank: t.rank, face: t.face });
  if (tc.cls === 'animal') {
    // a carcass that villagers can gather
    const tx = t.x | 0, ty = t.y | 0;
    if (!g.tileNode[ty * W + tx]) spawnNode(g, 'carcass', tx, ty, tc.food ?? 100);
    return;
  }
  const owner = g.s.players[t.owner];
  if (owner) owner.stats.losses++;
  if (src && src.owner >= 0 && src.owner !== t.owner && !g.allied(src.owner, t.owner)) {
    g.s.players[src.owner].stats.kills++;
    // only the soldier that struck the killing blow is credited; buildings never are
    const k = src.unit;
    if (k && !k.dead && !src.fromBuilding && (tc.military || g.s.settings.veteran.villagersCount)) addKill(g, k, t.type);
  }
  if (t.owner === 0) {
    if (t.rank > 0) {
      g.s.fallen.push({ name: t.name, type: t.type, civ: owner.civ, rank: t.rank, kills: t.kills, lived: g.s.time - t.born, diedAt: g.s.time });
      g.push({ t: 'note', msg: `${t.name}, a veteran ${tc.name}, has fallen.`, kind: 'bad', x: t.x, y: t.y, group: 'fallen', rank: t.rank, who: `${t.name} (${tc.name})` });
    }
    g.sfx('death', t.x, t.y);
  }
}

export function damageBuilding(g: Game, b: Building, src: DamageSource) {
  if (b.dead) return;
  const cfg = BUILDINGS[b.type];
  const mult = src.type ? UNITS[src.type].bonus.building ?? 1 : 1;
  const dmg = Math.max(1, src.atk * mult - (src.pierce ? cfg.pierceArmor : cfg.armor));
  b.hp -= dmg;
  b.lastHit = g.s.time;
  if (src.unit && !src.unit.dead) src.unit.dmgDealt += dmg;
  if (b.owner === 0 && src.owner !== 0) { g.push({ t: 'alert', x: b.x + b.w / 2, y: b.y + b.h / 2 }); if (src.owner > 0) g.alarm = { x: b.x + b.w / 2, y: b.y + b.h / 2, t: g.s.time, by: src.owner }; }
  const ai = g.s.ai[b.owner];
  if (ai && src.owner >= 0 && src.owner !== b.owner && g.s.tick % 5 === 0) ai.opinion[src.owner] = Math.max(-100, ai.opinion[src.owner] - 0.5);
  if (b.hp <= 0) {
    if (src.owner >= 0 && src.owner !== b.owner) {
      g.s.players[src.owner].stats.razed++;
      const k = src.unit;
      if (k && !k.dead && !src.fromBuilding && g.s.settings.veteran.buildingsCount && !cfg.wall) addKill(g, k, b.type);
    }
    destroyBuilding(g, b);
  }
}

export function destroyBuilding(g: Game, b: Building, silent = false) {
  if (b.dead) return;
  b.dead = true;
  const p = g.s.players[b.owner];
  for (const q of b.queue) g.refund(p, q.cost);
  b.queue = [];
  g.stampBuilding(b, false);
  g.buildings.delete(b.id);
  const k = g.s.buildings.indexOf(b);
  if (k >= 0) g.s.buildings.splice(k, 1);
  ejectAll(g, b, true);
  g.pruneGroups();
  if (!silent) {
    p.stats.lostBuildings++;
    g.push({ t: 'fx', kind: 'rubble', x: b.x + b.w / 2, y: b.y + b.h / 2, btype: b.type, owner: b.owner });
    g.sfx('crash', b.x + b.w / 2, b.y + b.h / 2);
    if (b.owner === 0 && !BUILDINGS[b.type].wall) g.note(`Your ${BUILDINGS[b.type].name} has been destroyed!`, 'bad', b.x, b.y);
  }
  g.dirty.push(b.y * W + b.x);
}

/** Entity lookup for attack targets. */
export function getTarget(g: Game, id: number): Unit | Building | null {
  const u = g.units.get(id);
  if (u) return u.dead || u.inside ? null : u;
  const b = g.buildings.get(id);
  return b && !b.dead ? b : null;
}
export const isUnit = (e: Unit | Building): e is Unit => (e as Unit).kills !== undefined;

export function distTo(u: Unit, t: Unit | Building): number {
  return isUnit(t) ? Math.hypot(t.x - u.x, t.y - u.y) : distRect(u.x, u.y, t);
}

/** Perform one attack (melee hits instantly; ranged launches a projectile). */
export function strike(g: Game, u: Unit, st: UStats, t: Unit | Building) {
  const cfg = UNITS[u.type];
  u.cd = st.reload;
  u.anim = 0.35;
  const tx = isUnit(t) ? t.x : Math.max(t.x, Math.min(u.x, t.x + t.w)), ty = isUnit(t) ? t.y : Math.max(t.y, Math.min(u.y, t.y + t.h));
  if (tx !== u.x) u.face = tx > u.x ? 1 : -1;
  if (cfg.projectile) {
    const p: Projectile = {
      x: u.x, y: u.y, px: u.x, py: u.y, tx: isUnit(t) ? t.x : t.x + t.w / 2, ty: isUnit(t) ? t.y : t.y + t.h / 2,
      targetId: cfg.splash ? 0 : t.id, speed: cfg.projectile === 'rock' ? 7 : 13, atk: st.attack, srcId: u.id, srcOwner: u.owner,
      srcType: u.type, fromBuilding: false, splash: cfg.splash ?? 0, kind: cfg.projectile,
    };
    g.s.projectiles.push(p);
    g.sfx(cfg.projectile === 'rock' ? 'siege' : 'bow', u.x, u.y);
  } else {
    const src: DamageSource = { atk: st.attack, type: u.type, pierce: false, unit: u, owner: u.owner, fromBuilding: false };
    if (isUnit(t)) damageUnit(g, t, src); else damageBuilding(g, t, src);
    g.sfx(cfg.cls === 'siege' ? 'siege' : cfg.military ? 'hit' : 'hammer', u.x, u.y);
  }
}

export function updateProjectiles(g: Game, dt: number) {
  const ps = g.s.projectiles;
  for (let i = ps.length - 1; i >= 0; i--) {
    const p = ps[i];
    p.px = p.x; p.py = p.y;
    if (p.targetId) { const t = g.units.get(p.targetId); if (t && !t.dead && !t.inside) { p.tx = t.x; p.ty = t.y; } }
    const dx = p.tx - p.x, dy = p.ty - p.y, d = Math.hypot(dx, dy), step = p.speed * dt;
    if (d > step) { p.x += (dx / d) * step; p.y += (dy / d) * step; continue; }
    ps[i] = ps[ps.length - 1]; ps.pop();
    const unit = p.fromBuilding ? null : g.units.get(p.srcId) ?? null;
    const src: DamageSource = { atk: p.atk, type: p.srcType, pierce: p.kind !== 'rock', unit, owner: p.srcOwner, fromBuilding: p.fromBuilding };
    if (p.splash > 0) {
      const ff = g.s.settings.friendlyFire;
      for (const v of g.unitsNear(p.tx, p.ty, p.splash)) {
        if (v.id === p.srcId || v.owner < 0) continue;
        if (g.hostile(p.srcOwner, v.owner) || (ff && v.owner >= 0)) damageUnit(g, v, src);
      }
      for (const b of g.buildingsNear(p.tx, p.ty, p.splash * 0.6)) if (g.hostile(p.srcOwner, b.owner) || (ff && b.owner !== p.srcOwner)) damageBuilding(g, b, src);
      g.push({ t: 'fx', kind: 'impact', x: p.tx, y: p.ty });
    } else if (p.targetId) {
      const t = g.units.get(p.targetId);
      if (t && !t.dead && !t.inside && Math.hypot(t.x - p.tx, t.y - p.ty) < 1) damageUnit(g, t, src);
      else { const b = g.buildings.get(p.targetId); if (b) damageBuilding(g, b, src); }
    }
  }
}

/** Nearest hostile target within `radius` (units first, then buildings; walls only as a last resort). */
export function acquire(g: Game, u: Unit, radius: number): number {
  const cfg = UNITS[u.type];
  let best = 0, bd = radius * radius;
  // a soldier on an automated campaign only picks fights with the authorised enemy
  // (he still hits back when someone else attacks him — see damageUnit)
  const only = u.owner === 0 && u.job === 'front' && u.auto === 'army' && !u.ovr && g.s.auto.campaign.on ? g.s.auto.campaign.target : -1;
  if (!cfg.onlyBuildings) {
    g.forNear(u.x, u.y, radius, (v) => {
      if (v.owner < 0 || !g.hostile(u.owner, v.owner) || (only >= 0 && v.owner !== only)) return;
      let d = (v.x - u.x) ** 2 + (v.y - u.y) ** 2;
      if (!UNITS[v.type].military) d *= 2.2; // soldiers before villagers
      if (d < bd) { bd = d; best = v.id; }
    });
    if (best) return best;
  }
  let wall = 0, wd = 3.5;
  bd = radius;
  for (const b of g.buildingsNear(u.x, u.y, radius)) {
    if (!g.hostile(u.owner, b.owner) || (only >= 0 && b.owner !== only)) continue;
    const d = distRect(u.x, u.y, b);
    if (BUILDINGS[b.type].wall) { if (d < wd && wallWorth(g, u, b.type)) { wd = d; wall = b.id; } }
    else if (d < bd) { bd = d; best = b.id; }
  }
  return best || wall;
}

/** A wall is only picked up automatically by a unit that does real damage to it (more than 4 a blow): swords, lances and arrows leave stone walls to the rams. */
function wallWorth(g: Game, u: Unit, type: string): boolean {
  const c = UNITS[u.type], w = BUILDINGS[type];
  const pierce = !!c.projectile && c.projectile !== 'rock';
  return unitStats(g, u).attack * (c.bonus.building ?? 1) - (pierce ? w.pierceArmor : w.armor) > 4;
}

export const targetRadius = (t: Unit | Building) => (isUnit(t) ? unitRadius(t.type) : 0);
