// Buildings: production queues, research, age advancement, defensive fire and garrison healing.
import type { Game } from '../core/game';
import { W, type Building, type Unit, type Order, type QItem } from '../core/types';
import { BUILDINGS } from '../config/buildings';
import { UNITS } from '../config/units';
import { CIVS } from '../config/civilizations';
import { TECHS, AGE_NAMES } from '../config/technologies';
import { computeMods } from '../core/mods';
import { buildingAttack, buildingMaxHp, isStronghold, unitStats } from '../entities/stats';
import { spawnUnit } from '../entities/factory';
import { exitTile, updateGarrison, garrisonProblem, enterGarrison } from '../healing/garrison';
import { convertUnitType } from '../combat/veterans';
import { ECONOMY } from '../config/economy';
import { gatherOrderFor, findTreeNear } from '../resources/gathering';

export function completeBuilding(g: Game, b: Building) {
  b.progress = 1;
  const p = g.s.players[b.owner];
  if (b.type === 'farm') b.food = ECONOMY.farmFood + g.mods[b.owner].farmFood;
  p.stats.built++;
  g.dirty.push(b.y * W + b.x);
  if (b.owner === 0) {
    if (!BUILDINGS[b.type].wall) g.note(`${BUILDINGS[b.type].name} completed.`, 'good', b.x + b.w / 2, b.y + b.h / 2);
    g.sfx('build', b.x, b.y);
  }
}

/** Apply a finished technology: recompute modifiers and rescale existing units/buildings. */
export function applyTech(g: Game, owner: number, id: string) {
  const p = g.s.players[owner];
  const hpPct = new Map<number, number>();
  for (const u of g.s.units) if (u.owner === owner) hpPct.set(u.id, u.hp / unitStats(g, u).maxHp);
  const bPct = new Map<number, number>();
  for (const b of g.s.buildings) if (b.owner === owner) bPct.set(b.id, b.hp / buildingMaxHp(g, b));
  p.techs[id] = true;
  g.mods[owner] = computeMods(p);
  g.statCache.clear();
  const fx = TECHS[id].fx;
  for (const u of g.s.units) {
    if (u.owner !== owner) continue;
    if (fx.upgrade && u.type === fx.upgrade.from) convertUnitType(g, u, fx.upgrade.to);
    else u.hp = Math.min(unitStats(g, u).maxHp, (hpPct.get(u.id) ?? 1) * unitStats(g, u).maxHp);
  }
  for (const b of g.s.buildings) if (b.owner === owner) b.hp = (bPct.get(b.id) ?? 1) * buildingMaxHp(g, b);
}

export function advanceAge(g: Game, owner: number) {
  const p = g.s.players[owner];
  if (p.age >= 2) return;
  p.age++;
  p.stats.ageTimes[p.age] = g.s.time;
  g.statCache.clear();
  if (owner === 0) { g.note(`You have advanced to the ${AGE_NAMES[p.age]}!`, 'promo'); g.sfx('age', p.startX, p.startY); }
  else if (g.s.players[owner].alive) g.note(`${p.name} has advanced to the ${AGE_NAMES[p.age]}.`, 'info');
}

/** Is this unit type currently trainable by a player from this building type? '' = yes. */
export function trainProblem(g: Game, owner: number, btype: string, utype: string): string {
  const p = g.s.players[owner];
  const cfg = UNITS[utype];
  if (!BUILDINGS[btype].trains?.includes(utype)) return 'Not trained here.';
  if (cfg.unique && cfg.unique !== p.civ) return 'hidden';
  if (cfg.age > p.age) return `Requires the ${AGE_NAMES[cfg.age]}.`;
  for (const id of Object.keys(p.techs)) { const up = TECHS[id]?.fx.upgrade; if (up && up.from === utype) return 'hidden'; }
  return '';
}

export function techProblem(g: Game, owner: number, id: string): string {
  const p = g.s.players[owner];
  const t = TECHS[id];
  if (p.techs[id]) return 'Already researched.';
  if (t.age > p.age) return `Requires the ${AGE_NAMES[t.age]}.`;
  if (t.requires && !p.techs[t.requires]) return `Requires ${TECHS[t.requires].name}.`;
  for (const b of g.s.buildings) if (b.owner === owner) for (const q of b.queue) if (q.kind === 'tech' && q.id === id) return 'Already being researched.';
  return '';
}

export function techCost(g: Game, owner: number, id: string) {
  const t = TECHS[id];
  const m = t.tag ? CIVS[g.s.players[owner].civ].techCost[t.tag] ?? 1 : 1;
  const c: Record<string, number> = {};
  for (const k of Object.keys(t.cost)) c[k] = Math.round((t.cost as Record<string, number>)[k] * m);
  return c;
}

export function trainTime(g: Game, owner: number, utype: string): number {
  const cfg = UNITS[utype];
  const civ = CIVS[g.s.players[owner].civ];
  const sp = civ.trainSpeed[utype] ?? civ.trainSpeed[cfg.cls] ?? 1;
  return cfg.trainTime / sp;
}

function spawnTrained(g: Game, b: Building, q: QItem) {
  const type = q.id;
  const A = g.s.auto;
  // units ordered by the army advisor may have their own gathering point
  const ar = b.owner === 0 && q.auto && A.army.rally ? A.army.rally : null;
  const rx = ar ? ar.x : b.rallyX, ry = ar ? ar.y : b.rallyY;
  const hasRally = rx >= 0;
  const pos = exitTile(g, b, b.owner, hasRally ? rx : b.x + b.w / 2, hasRally ? ry : b.y + b.h + 2);
  const u = spawnUnit(g, type, b.owner, pos.x, pos.y);
  g.s.players[b.owner].stats.trained++;
  if (b.owner === 0) g.sfx('train', u.x, u.y);
  if (hasRally) u.order = ar ? { t: 'move', x: rx, y: ry, gx: rx, gy: ry } : rallyOrder(g, u, b);
  if (b.owner !== 0 || !UNITS[type].military) return;
  // join the automated army, the defense, or a control group straight from the gate
  if (b.rallyMode === 'army' || (q.auto && A.army.joinArmy && !b.rallyMode)) u.auto = 'army';
  else if (b.rallyMode === 'def') { u.auto = 'def'; u.postX = hasRally ? rx : u.x; u.postY = hasRally ? ry : u.y; }
  else if (b.rallyMode === 'group' && b.rallyGroup !== undefined) {
    const grp = (g.s.groups[b.rallyGroup] ??= []);
    const mates = grp.map((id) => g.units.get(id)).filter((m): m is Unit => !!m && !m.dead && !m.inside);
    grp.push(u.id);
    if (mates.length) { let cx = 0, cy = 0; for (const m of mates) { cx += m.x; cy += m.y; } cx /= mates.length; cy /= mates.length; u.order = { t: 'move', x: cx, y: cy, gx: cx, gy: cy }; }
  }
}

/** Work out what a freshly trained unit should do at the rally point. */
export function rallyOrder(g: Game, u: Unit, b: Building): Order {
  const mv: Order = { t: 'move', x: b.rallyX, y: b.rallyY, gx: b.rallyX, gy: b.rallyY };
  const tx = b.rallyX | 0, ty = b.rallyY | 0, i = ty * W + tx;
  if (u.type === 'villager') {
    const n = g.nodes.get(g.tileNode[i]);
    if (n && n.amount > 0) return gatherOrderFor(g, { node: n }) ?? mv;
    if (g.s.treeKind[i] === 1) { const t = findTreeNear(g, tx, ty, 3); if (t) return gatherOrderFor(g, { tree: t }) ?? mv; }
    const fb = g.buildings.get(g.tileB[i]);
    if (fb && fb.type === 'farm' && fb.owner === u.owner) return gatherOrderFor(g, { farm: fb }) ?? mv;
    if (fb && fb.owner === u.owner && fb.progress < 1) return { t: 'build', id: fb.id };
  }
  const sb = g.buildings.get(g.tileB[i]);
  if (sb && sb.id !== b.id && isStronghold(sb.type) && !garrisonProblem(g, u, sb)) return { t: 'garrison', id: sb.id };
  return mv;
}

/** Repeat production: queue the same unit again when it can be paid for (normal cost, normal time). */
function requeue(g: Game, b: Building) {
  const type = b.repeatId;
  if (!type || b.queue.some((x) => x.kind === 'unit' && x.id === type)) return;
  if (trainProblem(g, b.owner, b.type, type) !== '') { b.repeatId = undefined; return; }
  const p = g.s.players[b.owner], cost = UNITS[type].cost;
  if (!g.canAfford(p, cost)) return;
  g.pay(p, cost);
  b.queue.push({ kind: 'unit', id: type, t: 0, total: trainTime(g, b.owner, type), cost });
}

export function updateBuildings(g: Game, dt: number) {
  const s = g.s, set = s.settings;
  const stagTick = s.tick;
  if (s.tick % 20 === 0) {
    g.houses = s.players.map(() => 0);
    for (const b of s.buildings) if (b.type === 'house' && b.progress >= 1) g.houses[b.owner]++;
  }
  for (let i = 0; i < s.buildings.length; i++) {
    const b = s.buildings[i];
    if (b.dead || b.progress < 1) continue;
    const cfg = BUILDINGS[b.type];
    if (cfg.wall || b.type === 'farm' || b.type === 'house') continue;

    // ---- production ----
    if (b.queue.length) {
      const q = b.queue[0];
      q.t += dt * (q.kind === 'unit' ? set.trainSpeed : set.researchSpeed);
      if (q.t >= q.total) {
        b.queue.shift();
        if (q.kind === 'unit') { spawnTrained(g, b, q); if (b.repeat) { b.repeatId = q.id; requeue(g, b); } }
        else if (q.kind === 'tech') { applyTech(g, b.owner, q.id); if (b.owner === 0) { g.note(`Research complete: ${TECHS[q.id].name}.`, 'good'); g.sfx('research', b.x, b.y); } }
        else advanceAge(g, b.owner);
      }
    }

    // repeat production: try again whenever the queue has run dry (resources may have arrived)
    if (b.repeat && b.repeatId && !b.queue.length && (stagTick + b.id) % 10 === 0) requeue(g, b);

    // ---- defensive fire (never credits individual soldiers) ----
    if (cfg.attack) {
      if (b.cd > 0) b.cd -= dt;
      if ((stagTick + b.id) % 5 === 0) {
        const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
        const t = b.target ? g.units.get(b.target) : undefined;
        if (!t || t.dead || t.inside || !g.hostile(b.owner, t.owner) || Math.hypot(t.x - cx, t.y - cy) > cfg.attack.range + 1) {
          b.target = 0;
          let bd = (cfg.attack.range + 1) ** 2;
          g.forNear(cx, cy, cfg.attack.range + 1, (v) => {
            if (v.owner < 0 || !g.hostile(b.owner, v.owner)) return;
            const d = (v.x - cx) ** 2 + (v.y - cy) ** 2;
            if (d < bd) { bd = d; b.target = v.id; }
          });
        }
      }
      if (b.target && b.cd <= 0) {
        const t = g.units.get(b.target);
        if (t && !t.dead && !t.inside) {
          const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
          b.cd = cfg.attack.reload / set.attackSpeedMult;
          s.projectiles.push({ x: cx, y: cy - 0.5, px: cx, py: cy - 0.5, tx: t.x, ty: t.y, targetId: t.id, speed: 13, atk: buildingAttack(g, b), srcId: b.id, srcOwner: b.owner, srcType: '', fromBuilding: true, splash: 0, kind: 'arrow' });
          g.sfx('bow', cx, cy);
        } else b.target = 0;
      }
    }

    // ---- garrison healing ----
    if (b.garrison.length) updateGarrison(g, b, dt);
  }
}

export { enterGarrison };
