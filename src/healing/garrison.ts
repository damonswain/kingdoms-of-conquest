// Garrisoning soldiers inside strongholds, healing them, and releasing them safely.
import type { Game } from '../core/game';
import { W, H, type Unit, type Building } from '../core/types';
import { UNITS } from '../config/units';
import { BUILDINGS } from '../config/buildings';
import { unitStats, garrisonCapacity, healRate, isStronghold } from '../entities/stats';
import { actor } from '../core/commands';

/** Seconds the advisors keep away from a building after the player empties it of stationed archers. */
export const STAFF_HOLD = 120;

/** Why a unit cannot enter, or '' when it can. */
export function garrisonProblem(g: Game, u: Unit, b: Building): string {
  if (!isStronghold(b.type) || b.dead) return 'That building cannot shelter soldiers.';
  if (b.progress < 1) return 'The building is still under construction.';
  const cls = UNITS[u.type].cls;
  if (cls === 'siege' || cls === 'animal') return 'Siege engines cannot garrison.';
  if (b.owner !== u.owner && !(g.allied(b.owner, u.owner) && g.s.settings.healing.alliedStrongholds)) return 'You may not garrison there.';
  if (b.garrison.length >= garrisonCapacity(g, b)) return `${BUILDINGS[b.type].name} is full.`;
  return '';
}

export function enterGarrison(g: Game, u: Unit, b: Building) {
  u.inside = b.id;
  b.garrison.push(u.id);
  u.order = null; u.queue = []; u.path = null; u.target = 0; u.moving = false;
  u.x = u.px = b.x + b.w / 2; u.y = u.py = b.y + b.h / 2;
}

/** A free tile just outside the building, as close as possible to (tx,ty). */
export function exitTile(g: Game, b: Building, owner: number, tx: number, ty: number): { x: number; y: number } {
  for (let r = 1; r <= 6; r++) {
    let best: { x: number; y: number } | null = null, bd = 1e9;
    for (let y = b.y - r; y < b.y + b.h + r; y++) for (let x = b.x - r; x < b.x + b.w + r; x++) {
      if (x < 0 || y < 0 || x >= W || y >= H) continue;
      if (x > b.x - r && x < b.x + b.w + r - 1 && y > b.y - r && y < b.y + b.h + r - 1) continue; // ring only
      if (!g.passable(y * W + x, owner)) continue;
      const d = (x + 0.5 - tx) ** 2 + (y + 0.5 - ty) ** 2;
      if (d < bd) { bd = d; best = { x: x + 0.5, y: y + 0.5 }; }
    }
    if (best) return best;
  }
  return g.nearestFree(b.x + b.w / 2, b.y + b.h / 2, owner, 20) ?? { x: b.x + b.w / 2, y: b.y + b.h + 1.5 };
}

export function releaseUnit(g: Game, b: Building, u: Unit, useRally = true) {
  const k = b.garrison.indexOf(u.id);
  if (k >= 0) b.garrison.splice(k, 1);
  if (u.station) {
    // the player sent a stationed archer out by hand: that decision stands for a while
    if (u.owner === 0 && !actor.auto && !b.dead) b.staffHold = g.s.time + STAFF_HOLD;
    u.station = undefined;
  }
  u.bell = undefined; // out of the building by any road: the bell no longer holds this villager
  const hasRally = useRally && b.rallyX >= 0;
  const tx = hasRally ? b.rallyX : b.x + b.w / 2, ty = hasRally ? b.rallyY : b.y + b.h + 2;
  const p = exitTile(g, b, u.owner, tx, ty);
  // small spread so a crowd does not leave on one point
  u.x = u.px = p.x + (g.rand() - 0.5) * 0.5; u.y = u.py = p.y + (g.rand() - 0.5) * 0.5;
  if (!g.canStand(u.x, u.y, u.owner)) { u.x = u.px = p.x; u.y = u.py = p.y; }
  u.inside = 0; u.retreating = false; u.hx = u.x; u.hy = u.y; u.path = null;
  if (hasRally) u.order = { t: 'move', x: b.rallyX, y: b.rallyY, gx: b.rallyX, gy: b.rallyY };
}

export function releaseAll(g: Game, b: Building, healedOnly = false) {
  for (const id of b.garrison.slice()) {
    const u = g.units.get(id);
    if (!u) continue;
    if (healedOnly && u.hp < unitStats(g, u).maxHp - 0.01) continue;
    releaseUnit(g, b, u);
  }
}

/** Give a villager called in by a bell back the work it left (the memo is dropped). */
export function resumeFromBell(u: Unit) {
  const m = u.bell;
  if (!m) return;
  u.bell = undefined;
  u.order = m.order; u.queue = m.queue; u.path = null; u.gk = -1; u.target = 0; u.fail = 0;
  if (!m.ovr) u.ovr = false; // hand a managed villager straight back to its advisor
}

/**
 * Send everyone a Town Center's bell called in back to work: those inside any building come
 * out, those still on the way turn round. `tc` may already be destroyed. Returns how many.
 */
export function bellRelease(g: Game, tc: Building): number {
  let n = 0;
  for (const u of g.s.units) {
    const m = u.bell;
    if (!m || m.tc !== tc.id || u.owner !== tc.owner || u.dead) continue;
    if (u.inside) { const b = u.inside === tc.id ? tc : g.buildings.get(u.inside); if (b) releaseUnit(g, b, u, false); }
    u.bell = m;
    resumeFromBell(u);
    n++;
  }
  if (n) g.rebuildGrid();
  return n;
}

/** Force everyone out (building destroyed, alliance ended, ...). */
export function ejectAll(g: Game, b: Building, destroyed: boolean) {
  const dmg = destroyed ? g.s.settings.healing.destructionDamage : 0;
  // a destroyed Town Center: everyone its bell called in goes back to work, wherever they are
  if (destroyed && b.type === 'townCenter') bellRelease(g, b);
  for (const id of b.garrison.slice()) {
    const u = g.units.get(id);
    if (!u) continue;
    const m = u.bell;
    releaseUnit(g, b, u, false);
    if (m && destroyed) { u.bell = m; resumeFromBell(u); } // sheltering here from another bell: back to work too
    if (dmg > 0) u.hp = Math.max(1, u.hp - unitStats(g, u).maxHp * dmg);
  }
  b.garrison = [];
}

/** Eject garrisoned units that no longer have the right to be inside (alliance ended). */
export function ejectForeign(g: Game) {
  for (const b of g.s.buildings) {
    if (!b.garrison.length) continue;
    for (const id of b.garrison.slice()) {
      const u = g.units.get(id);
      if (u && u.owner !== b.owner && !(g.allied(u.owner, b.owner) && g.s.settings.healing.alliedStrongholds)) releaseUnit(g, b, u, false);
    }
  }
}

/** Percentage-based healing: every garrisoned unit regains rate x its own MAX health per second. */
export function updateGarrison(g: Game, b: Building, dt: number) {
  const rate = healRate(g, b);
  const p = g.s.players[b.owner];
  const auto = b.autoRelease;
  for (let i = b.garrison.length - 1; i >= 0; i--) {
    const u = g.units.get(b.garrison[i]);
    if (!u || u.dead) { b.garrison.splice(i, 1); continue; }
    const max = unitStats(g, u).maxHp;
    if (u.hp < max) {
      const h = Math.min(max - u.hp, max * rate * dt);
      u.hp += h;
      p.stats.healed += h;
      u.healT = g.s.time;
    } else if (auto && UNITS[u.type].military && u.station !== b.id) {
      // (archers stationed here to man the walls stay; everyone else leaves once healed)
      releaseUnit(g, b, u);
      if (u.owner === 0) g.note(`${u.name} is fully healed and has left the ${BUILDINGS[b.type].name}.`, 'good', u.x, u.y);
    }
  }
}

/** Seconds until a garrisoned unit is fully healed (Infinity if the building does not heal). */
export function healEta(g: Game, b: Building, u: Unit): number {
  const max = unitStats(g, u).maxHp;
  const rate = healRate(g, b);
  if (u.hp >= max) return 0;
  return rate > 0 ? (max - u.hp) / (max * rate) : Infinity;
}
