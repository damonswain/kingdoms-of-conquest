// Defense advisor: watches the land around the player's buildings and any areas the player
// marked, sends defenders at intruders, brings them back to their posts afterwards, shelters
// villagers, heals the wounded, repairs fortifications and (only if asked) builds new ones.
import { type Game, distRect } from '../core/game';
import { W, H, type Unit, type Building } from '../core/types';
import { UNITS } from '../config/units';
import { BUILDINGS } from '../config/buildings';
import { orderMove, give } from '../core/commands';
import { garrisonCapacity, isStronghold } from '../entities/stats';
import { releaseUnit } from '../healing/garrison';
import { build, nearestVillager, layWallRing, repairOne, staffStrongholds } from '../ai/ai';
import { careFor, unitWorth, centroid } from './campaign';
import { soldierFree, type PCtx } from './context';

/** "northern", "south-eastern", ... relative to the middle of the map. */
export function placeName(x: number, y: number): string {
  const dx = x - W / 2, dy = y - H / 2;
  if (Math.hypot(dx, dy) < 30) return 'central';
  const ns = dy < -24 ? 'north' : dy > 24 ? 'south' : '', ew = dx < -24 ? 'west' : dx > 24 ? 'east' : '';
  return (ns && ew ? `${ns}-${ew}ern` : `${ns || ew}ern`);
}

interface Cluster { x: number; y: number; n: number; worth: number; units: Unit[] }

/** Visible hostile soldiers inside protected land, grouped into clusters. */
export function findIntruders(g: Game, c: PCtx): Cluster[] {
  const D = c.A.defense;
  const fog = g.s.settings.fog && !g.s.settings.dev.revealed;
  const intr: Unit[] = [];
  for (const u of g.s.units) {
    if (u.dead || u.inside || u.owner <= 0 || !g.hostile(0, u.owner) || !UNITS[u.type].military) continue;
    if (fog && !g.visible[(u.y | 0) * W + (u.x | 0)]) continue;
    let inside = D.areas.some((a) => Math.hypot(u.x - a.x, u.y - a.y) <= a.r);
    if (!inside) for (const b of g.buildingsNear(u.x, u.y, D.radius)) {
      if (b.owner !== 0 || BUILDINGS[b.type].wall) continue;
      if (distRect(u.x, u.y, b) <= (isStronghold(b.type) ? D.radius : 9)) { inside = true; break; }
    }
    if (inside) intr.push(u);
  }
  const out: Cluster[] = [];
  const used = new Set<number>();
  for (const u of intr) {
    if (used.has(u.id)) continue;
    const grp = intr.filter((v) => !used.has(v.id) && Math.hypot(v.x - u.x, v.y - u.y) < 10);
    for (const v of grp) used.add(v.id);
    const cen = centroid(grp);
    out.push({ x: cen.x, y: cen.y, n: grp.length, worth: grp.reduce((s, v) => s + unitWorth(g, v), 0), units: grp });
  }
  return out.sort((a, b) => b.worth - a.worth);
}

function fortify(g: Game, c: PCtx, underAttack: boolean) {
  const { A, p, home } = c, D = A.defense;
  const cat = underAttack ? 'defense' : 'expansion';
  if (D.build.walls && !D.wallDone && c.pending.filter((b) => BUILDINGS[b.type].wall).length < 8 && c.vils.length) layWallRing(g, c, D, p.age >= 2 && p.res.stone > 600, cat);
  if (c.pending.some((b) => BUILDINGS[b.type].cat === 'def' && !BUILDINGS[b.type].wall)) return;
  const count = (t: string) => (c.B[t] ?? []).length;
  // towards the nearest enemy the player knows of, otherwise towards the middle of the map
  let fx = W / 2, fy = H / 2, bd = 1e9;
  for (const b of g.s.buildings) if (b.owner > 0 && g.hostile(0, b.owner) && b.seen & 1) { const d = distRect(home.x, home.y, b); if (d < bd) { bd = d; fx = b.x; fy = b.y; } }
  const a = Math.atan2(fy - home.y, fx - home.x);
  const front = { x: home.x + Math.cos(a) * 9, y: home.y + Math.sin(a) * 9 };
  if (D.build.watchtower && p.age >= 1 && count('watchtower') < D.maxTowers) {
    // marked areas get their tower first
    const bare = D.areas.find((ar) => !(c.B.watchtower ?? []).some((t) => Math.hypot(t.x - ar.x, t.y - ar.y) < ar.r));
    const at = bare ?? front;
    if (build(g, c, 'watchtower', at.x, at.y, bare ? 0 : 2, 12, nearestVillager(c, at.x, at.y, 1), 1, cat)) return;
  }
  if (D.build.fortress && p.age >= 2 && count('fortress') < 1 && build(g, c, 'fortress', front.x, front.y, 4, 20, nearestVillager(c, front.x, front.y, 3), 1, cat)) return;
  if (D.build.castle && p.age >= 2 && count('castle') < 1) build(g, c, 'castle', front.x, front.y, 3, 18, nearestVillager(c, front.x, front.y, 4), 1, cat);
}

/** Staffing is off: archers already inside stay as an ordinary garrison, and nobody is on the way any more. */
export function clearStations(g: Game) {
  for (const u of g.s.units) {
    if (u.owner !== 0 || !u.station) continue;
    if (!u.inside && u.order?.t === 'garrison' && u.order.id === u.station) { u.order = null; u.path = null; }
    u.station = undefined;
  }
}

export function runDefense(g: Game, c: PCtx) {
  const { A } = c, D = A.defense, st = A.status.defense;
  if (D.garrisonInjured) careFor(g, A, 'def');
  const clusters = findIntruders(g, c);
  const assigned = g.s.units.filter((u) => u.owner === 0 && u.auto === 'def' && !u.dead);
  const posted = assigned.filter((u) => soldierFree(u) && u.job !== 'heal');
  // unassigned soldiers standing idle may help, and go back to where they stood
  const helpers = D.useIdle ? g.s.units.filter((u) => u.owner === 0 && !u.auto && soldierFree(u) && UNITS[u.type].military && UNITS[u.type].attack > 0 && UNITS[u.type].cls !== 'siege' && (u.job === 'resp' || (!u.order && !u.target))) : [];
  // ---- archers man the fortresses and castles (only when the player switched this on) ----
  let manning = 0;
  if (D.staff.on) {
    const fog = g.s.settings.fog && !g.s.settings.dev.revealed;
    const r = staffStrongholds(g, 0, [...posted, ...helpers], {
      target: D.staff.target, prefer: D.staff.prefer, maxShare: D.staff.maxShare / 100, standing: !D.staff.release,
      sees: fog ? (u) => !!g.visible[(u.y | 0) * W + (u.x | 0)] : undefined,
    });
    manning = r.stationed;
    for (const u of g.s.units) {
      if (u.owner !== 0 || !u.station || u.dead || u.inside || u.postX !== undefined) continue;
      u.postX = u.x; u.postY = u.y; // an idle helper remembers where it stood
    }
    // sent out again: walk back to the post
    for (const u of r.released) if (!u.auto && u.postX !== undefined) u.job = 'resp';
  } else clearStations(g);
  const pool = [...posted, ...helpers].filter((u) => !u.station);
  const busy = new Set<number>();

  for (const cl of clusters) {
    const near = pool.filter((u) => !busy.has(u.id) && Math.hypot(u.x - cl.x, u.y - cl.y) < 45).sort((a, b) => Math.hypot(a.x - cl.x, a.y - cl.y) - Math.hypot(b.x - cl.x, b.y - cl.y));
    let worth = 0;
    const go: Unit[] = [];
    for (const u of near) { if (worth >= cl.worth * 1.3 && go.length >= 2) break; go.push(u); worth += unitWorth(g, u); }
    const ids: number[] = [];
    for (const u of go) {
      busy.add(u.id);
      if (u.job !== 'resp') { u.job = 'resp'; if (u.postX === undefined) { u.postX = u.x; u.postY = u.y; } }
      if (u.target) continue;
      const o = u.order;
      if (o && o.t === 'amove' && Math.hypot(o.gx - cl.x, o.gy - cl.y) < 5) continue;
      ids.push(u.id);
    }
    if (ids.length) orderMove(g, ids, cl.x, cl.y, false, true, 'line');
  }

  // ---- back to posts once things are quiet ----
  for (const u of pool) {
    if (busy.has(u.id) || u.target) continue;
    if (u.postX === undefined || u.postY === undefined) { if (u.job === 'resp') u.job = undefined; continue; }
    const d = Math.hypot(u.x - u.postX, u.y - u.postY);
    if (d > 3) { if (!(u.order?.t === 'move' && Math.hypot(u.order.gx - u.postX, u.order.gy - u.postY) < 1) && (u.job === 'resp' || !u.order)) give(g, u, { t: 'move', x: u.postX, y: u.postY, gx: u.postX, gy: u.postY }); }
    else if (u.job === 'resp') { u.job = undefined; if (!u.auto) { u.postX = undefined; u.postY = undefined; } }
  }

  // ---- villagers take cover while a real raid is on ----
  const worst = clusters[0];
  if (D.shelter && worst && worst.n >= 3) {
    D.sheltering = true;
    for (const v of c.vils) {
      if (v.order?.t === 'garrison' || Math.hypot(v.x - worst.x, v.y - worst.y) > 12) continue;
      let best: Building | null = null, bd = 25;
      for (const b of g.s.buildings) if (b.owner === 0 && b.progress >= 1 && isStronghold(b.type) && b.garrison.length < garrisonCapacity(g, b)) { const dd = distRect(v.x, v.y, b); if (dd < bd) { bd = dd; best = b; } }
      if (best) { give(g, v, { t: 'garrison', id: best.id }); v.job = 'shelter'; }
    }
  } else if (D.sheltering && !clusters.length) {
    D.sheltering = false;
    for (const u of g.s.units) {
      if (u.owner !== 0 || u.job !== 'shelter') continue;
      u.job = undefined;
      const b = u.inside ? g.buildings.get(u.inside) : undefined;
      if (b) releaseUnit(g, b, u, false);
    }
  }

  if (D.repair && !clusters.length) repairOne(g, c, (b) => BUILDINGS[b.type].cat === 'def' || isStronghold(b.type));
  const recent = !!g.alarm && g.s.time - g.alarm.t < 60;
  if (D.build.watchtower || D.build.walls || D.build.fortress || D.build.castle) fortify(g, c, clusters.length > 0 || recent);

  // ---- status ----
  st.units = assigned.length;
  const healing = assigned.filter((u) => u.job === 'heal').length;
  if (worst) {
    const home = g.buildingsNear(worst.x, worst.y, D.radius).find((b) => b.owner === 0 && !BUILDINGS[b.type].wall);
    const total = clusters.reduce((s, k) => s + k.n, 0);
    st.text = `Responding to ${total} attacker${total === 1 ? '' : 's'}${home ? ` near the ${BUILDINGS[home.type].name}` : ''}`;
    st.objective = `Defending the ${placeName(worst.x, worst.y)} settlement · ${busy.size} soldiers engaged`;
  } else {
    st.text = D.areas.length ? `Protecting ${D.areas.length} marked area${D.areas.length === 1 ? '' : 's'} and your settlements` : 'Protecting your settlements';
    st.objective = `${assigned.length} assigned defender${assigned.length === 1 ? '' : 's'}${healing ? ` · ${healing} healing` : ''}${D.useIdle ? ' · idle soldiers will help' : ''}`;
  }
  if (manning) st.objective += ` · ${manning} archer${manning === 1 ? '' : 's'} manning strongholds`;
  st.need = '';
}
