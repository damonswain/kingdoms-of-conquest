// Movement primitives shared by every order: straight steering with wall sliding,
// path following with stuck recovery, and soft unit-unit separation.
import type { Game } from '../core/game';
import { W, type Unit } from '../core/types';
import { unitRadius, UNITS } from '../config/units';

/** Step towards a point, sliding along obstacles. Returns true when the point is reached. */
export function moveDirect(g: Game, u: Unit, tx: number, ty: number, step: number): boolean {
  const dx = tx - u.x, dy = ty - u.y;
  const d = Math.hypot(dx, dy);
  if (d < 1e-6) return true;
  if (Math.abs(dx) > 0.02) u.face = dx > 0 ? 1 : -1;
  u.moving = true;
  if (d <= step) {
    if (g.canStand(tx, ty, u.owner)) { u.x = tx; u.y = ty; }
    return true;
  }
  const nx = u.x + (dx / d) * step, ny = u.y + (dy / d) * step;
  if (g.canStand(nx, ny, u.owner)) { u.x = nx; u.y = ny; }
  else {
    // slide along the obstacle, never past the target's own row or column (overshooting made units wobble in place)
    const sx = Math.sign(dx) * Math.min(step, Math.abs(dx)), sy = Math.sign(dy) * Math.min(step, Math.abs(dy));
    if (Math.abs(dx) > 0.05 && g.canStand(u.x + sx, u.y, u.owner)) u.x += sx;
    else if (Math.abs(dy) > 0.05 && g.canStand(u.x, u.y + sy, u.owner)) u.y += sy;
    else u.stuck += 2;
  }
  return false;
}

/**
 * Walk towards the tile rectangle [x0..x1]x[y0..y1], stopping within `reach` tiles of it.
 * (fx,fy) optionally replaces the last waypoint with an exact position (formation slot).
 * Returns true once the end of the path has been reached (or the goal is hopeless).
 */
export function approach(g: Game, u: Unit, x0: number, y0: number, x1: number, y1: number, reach: number, step: number, fx = -1, fy = -1): boolean {
  const key = ((y0 * W + x0) * 4 + reach) * 262144 + (y1 * W + x1) + (fx >= 0 ? ((fx * 8) | 0) * 0.0001 : 0);
  if (u.gk !== key || !u.path) {
    if (u.gk !== key) u.fail = 0;
    if (g.s.time < u.repathAt) return false;
    const p = g.paths.request(u, x0, y0, x1, y1, reach);
    if (!p) return false; // path budget exhausted this tick; wait
    if (fx >= 0 && g.canStand(fx, fy, u.owner)) {
      if (p.length === 0) p.push(fx, fy);
      else if (Math.abs(p[p.length - 2] - fx) < 1.6 && Math.abs(p[p.length - 1] - fy) < 1.6) { p[p.length - 2] = fx; p[p.length - 1] = fy; }
      else toSlot(g, u, p, fx, fy);
    } else if (fx < 0 && u.type === 'villager') spreadPath(g, u, p);
    u.path = p; u.pi = 0; u.gk = key; u.stuck = 0; u.solo = false;
  }
  const p = u.path;
  let left = step;
  while (u.pi < p.length) {
    const tx = p[u.pi], ty = p[u.pi + 1];
    const d = Math.hypot(tx - u.x, ty - u.y);
    if (d <= left) {
      if (g.canStand(tx, ty, u.owner)) { if (Math.abs(tx - u.x) > 0.02) u.face = tx > u.x ? 1 : -1; u.x = tx; u.y = ty; }
      left -= d; u.pi += 2; u.moving = true;
    } else {
      const bx = u.x, by = u.y;
      moveDirect(g, u, tx, ty, left);
      if (Math.hypot(u.x - bx, u.y - by) < left * 0.3) u.stuck++; else if (u.stuck > 0) u.stuck--;
      break;
    }
  }
  if (u.stuck > 6) {
    u.path = null; u.stuck = 0; u.solo = true; u.repathAt = g.s.time + 0.2 + (u.id % 5) * 0.06;
    u.fail = (u.fail ?? 0) + 1;
    if (u.fail > 4) { u.fail = 0; return true; }
    return false;
  }
  return u.pi >= p.length;
}

/**
 * A group shares one path to the centre of its destination; each member's own formation slot
 * replaces the end of it. The unit leaves the shared path at the earliest of its last few
 * waypoints from which the slot is in a straight, clear line, so the group opens out into its
 * ranks on the way in instead of walking to the centre and being pushed apart there. A slot
 * hidden behind an obstacle keeps the old behaviour (the unit stops at the centre).
 */
function toSlot(g: Game, u: Unit, p: number[], fx: number, fy: number) {
  let cut = -1;
  for (let i = p.length - 2, k = 0; i >= 0 && k < 3; i -= 2, k++) {
    if (!g.paths.lineClear(p[i], p[i + 1], fx, fy, u.owner)) break;
    cut = i;
  }
  if (cut < 0) return;
  // the last leg is short enough to go straight from where the unit stands
  if (cut === 0 && Math.abs(p[0] - u.x) + Math.abs(p[1] - u.y) < 12 && g.paths.lineClear(u.x, u.y, fx, fy, u.owner)) { p.length = 0; p.push(fx, fy); return; }
  p.length = cut + 2;
  p.push(fx, fy);
}

/** Largest sideways offset of a walking villager's lane, in tiles. */
export const WALK_SPREAD = 0.42;
/**
 * Villagers walking the same way share one path and would tread it in single file. Each one
 * walks its own lane a little to the side (fixed per villager, from its id): every waypoint but
 * the last moves sideways, and a long straight leg gets an extra waypoint in its middle, off to
 * the same side. The last waypoint stays exact, so arrival is judged as before, and any point
 * whose lane is blocked keeps to the shared path.
 */
export function spreadPath(g: Game, u: Unit, p: number[]) {
  if (!p.length) return;
  const lane = ((((u.id * 2654435761) >>> 0) % 1000) / 999 - 0.5) * 2 * WALK_SPREAD;
  const clear = (x0: number, y0: number, x1: number, y1: number) => g.paths.lineClear(x0, y0, x1, y1, u.owner);
  const out: number[] = [];
  let ax = u.x, ay = u.y;
  // (x,y) moved across the direction (dx,dy), if it can be walked to from the last point and on to (bx,by)
  const off = (x: number, y: number, dx: number, dy: number, bx: number, by: number): boolean => {
    const d = Math.hypot(dx, dy);
    if (d < 1e-3) return false;
    const ox = x - (dy / d) * lane, oy = y + (dx / d) * lane;
    if (!g.canStand(ox, oy, u.owner) || !clear(ax, ay, ox, oy) || !clear(ox, oy, bx, by)) return false;
    out.push(ox, oy); ax = ox; ay = oy;
    return true;
  };
  for (let i = 0; i < p.length; i += 2) {
    const x = p[i], y = p[i + 1];
    const lx = x - ax, ly = y - ay;
    if (Math.abs(lx) + Math.abs(ly) > 7) off(ax + lx * 0.5, ay + ly * 0.5, lx, ly, x, y);
    if (i === p.length - 2) { out.push(x, y); break; }
    const nx = p[i + 2], ny = p[i + 3];
    if (!off(x, y, nx - ax, ny - ay, nx, ny)) { out.push(x, y); ax = x; ay = y; }
  }
  p.length = 0;
  for (const v of out) p.push(v);
}

/** Move towards a (possibly moving) point: straight when the line is clear, otherwise by path. */
export function goTo(g: Game, u: Unit, tx: number, ty: number, step: number) {
  if (u.los === undefined || (g.s.tick + u.id) % 4 === 0) {
    u.los = Math.abs(tx - u.x) + Math.abs(ty - u.y) < 16 && g.paths.lineClear(u.x, u.y, tx, ty, u.owner);
  }
  if (u.los) {
    u.path = null; u.gk = -1;
    moveDirect(g, u, tx, ty, step);
    if (u.stuck > 8) { u.los = false; u.stuck = 0; }
  } else {
    const qx = Math.min(W - 2, Math.max(1, (((tx | 0) / 3) | 0) * 3 + 1)), qy = Math.min(W - 2, Math.max(1, (((ty | 0) / 3) | 0) * 3 + 1));
    if (approach(g, u, qx, qy, qx, qy, 1, step)) u.los = undefined;
  }
}

/**
 * One step towards (tx,ty) through a crowd: straight on if that does not push into someone,
 * otherwise a sidestep to one side or the other; if every way is taken, wait. Used by melee
 * soldiers closing in on their target, so the ones behind flow round the fighters to free
 * places on the ring instead of shoving into their backs. `room` is the share of the usual
 * spacing a step must keep from others (less lets a blocked soldier press closer). Returns
 * false when it had to wait.
 */
export function crowdStep(g: Game, u: Unit, tx: number, ty: number, step: number, ignore: number, room = 0.85): boolean {
  const dx = tx - u.x, dy = ty - u.y, d = Math.hypot(dx, dy);
  if (d < 1e-6) return true;
  const ux = dx / d, uy = dy / d, ru = unitRadius(u.type), side = u.id & 1 ? 1 : -1, len = Math.min(step, d);
  // neighbours that any of the candidate steps could run into
  let k = 0;
  g.forNear(u.x, u.y, 1.2, (v) => {
    if (v === u || v.id === ignore || k >= NB_MAX) return;
    const m = room * SPACE * (ru + unitRadius(v.type));
    const ox = u.x - v.x, oy = u.y - v.y;
    if (ox * ox + oy * oy > (m + len) * (m + len)) return;
    nbX[k] = v.x; nbY[k] = v.y; nbM[k] = m; nbD[k] = ox * ox + oy * oy; k++;
  });
  for (const a of SIDESTEP) {
    const c = Math.cos(a * side), s = Math.sin(a * side);
    const nx = u.x + (ux * c - uy * s) * len, ny = u.y + (ux * s + uy * c) * len;
    let blocked = false;
    for (let j = 0; j < k; j++) {
      const ex = nx - nbX[j], ey = ny - nbY[j], e2 = ex * ex + ey * ey;
      // only a step that pushes further into someone is refused
      if (e2 < nbM[j] * nbM[j] && e2 < nbD[j]) { blocked = true; break; }
    }
    if (blocked) continue;
    moveDirect(g, u, a === 0 ? tx : nx, a === 0 ? ty : ny, step);
    return true;
  }
  return false;
}
const NB_MAX = 48;
const nbX = new Float64Array(NB_MAX), nbY = new Float64Array(NB_MAX), nbM = new Float64Array(NB_MAX), nbD = new Float64Array(NB_MAX);
const SIDESTEP = [0, 0.8, -0.8, 1.6, -1.6];

function anchored(u: Unit): boolean {
  const o = u.order;
  return !!o && ((o.t === 'gather' && (o.phase === 1 || o.phase === 3)) || o.t === 'build' || o.t === 'repair');
}

/** A soldier with nothing to do: idle soldiers keep a loose rank around each other instead of packing shoulder to shoulder. */
export function resting(u: Unit): boolean {
  return !u.order && !u.target && !u.moving && UNITS[u.type].military;
}
/** Idle soldiers stand this many times their combined radii apart. */
export const REST_SPACING = 1.7;

/**
 * Soft collision: overlapping units push each other apart (never into blocked tiles).
 * A unit on the move gives way to one standing still (a fighter, a sentry, someone who has
 * arrived), so columns flow around the front line instead of compressing it into a blob.
 * Idle soldiers also ease apart until they stand in loose ranks; the push is gentle and has a
 * dead zone so a resting crowd settles instead of jittering.
 */
// Flat copies of the crowd for separate(): positions, radii, owners and state bits on a fine
// grid of their own, so the inner loop touches typed arrays only (it runs for every pair of
// neighbours every tick, and was the most expensive part of a big battle).
const SC = 1.8, SGW = Math.ceil(W / SC);
const sHead = new Int32Array(SGW * SGW);
let sNext = new Int32Array(1024), sX = new Float64Array(1024), sY = new Float64Array(1024), sR = new Float32Array(1024);
let sOwn = new Int16Array(1024), sBits = new Uint8Array(1024);
/** Soldiers keep a little more room than their bodies need, so each figure can be told apart. */
export const SPACE = 1.25;
const ACTIVE = 1, ANCHOR = 2, MOVING = 4, REST = 8;

export function separate(g: Game) {
  const units = g.s.units, n = units.length;
  if (sX.length < n) {
    const m = n * 2;
    sNext = new Int32Array(m); sX = new Float64Array(m); sY = new Float64Array(m); sR = new Float32Array(m); sOwn = new Int16Array(m); sBits = new Uint8Array(m);
  }
  sHead.fill(-1);
  for (let i = 0; i < n; i++) {
    const u = units[i];
    if (u.dead || u.inside) { sBits[i] = 0; continue; }
    sX[i] = u.x; sY[i] = u.y; sR[i] = unitRadius(u.type) * (u.type === 'villager' ? 1 : SPACE); sOwn[i] = u.owner;
    sBits[i] = ACTIVE | (anchored(u) ? ANCHOR : 0) | (u.moving ? MOVING : 0) | (resting(u) ? REST : 0);
    const c = Math.min(SGW - 1, (u.y / SC) | 0) * SGW + Math.min(SGW - 1, (u.x / SC) | 0);
    sNext[i] = sHead[c]; sHead[c] = i;
  }
  for (let i = 0; i < n; i++) {
    const bi = sBits[i];
    if (!(bi & ACTIVE) || bi & ANCHOR) continue;
    const u = units[i];
    const ux = sX[i], uy = sY[i], ru = sR[i], rest = (bi & REST) !== 0, mov = (bi & MOVING) !== 0, own = sOwn[i];
    let px = 0, py = 0;
    const cx = Math.min(SGW - 1, (ux / SC) | 0), cy = Math.min(SGW - 1, (uy / SC) | 0);
    const x0 = cx > 0 ? cx - 1 : 0, x1 = cx < SGW - 1 ? cx + 1 : cx, y0 = cy > 0 ? cy - 1 : 0, y1 = cy < SGW - 1 ? cy + 1 : cy;
    for (let gy = y0; gy <= y1; gy++) for (let gx = x0; gx <= x1; gx++) {
      for (let j = sHead[gy * SGW + gx]; j >= 0; j = sNext[j]) {
        const bj = sBits[j];
        if (j === i || bj & ANCHOR) continue;
        const dx = ux - sX[j], dy = uy - sY[j];
        const min = ru + sR[j];
        const d2 = dx * dx + dy * dy;
        const loose = rest && (bj & REST) !== 0 && sOwn[j] === own;
        const want = loose ? min * REST_SPACING : min;
        if (d2 >= want * want) continue;
        if (d2 < 1e-6) { const a = ((u.id * 2654435761) >>> 0) / 4294967296 * 6.283; px += Math.cos(a) * 0.1; py += Math.sin(a) * 0.1; continue; }
        const d = Math.sqrt(d2);
        let w: number;
        if (d >= min) w = 0.2 * (want - d) / d; // only too close for a resting rank
        else {
          // movers yield to those standing still; two movers share; two standing share
          const vm = (bj & MOVING) !== 0;
          const share = mov ? (vm ? 0.5 : 0.85) : (vm ? 0.12 : 0.5);
          w = share * (min - d) / d;
        }
        px += dx * w; py += dy * w;
      }
    }
    if (px || py) {
      const m = Math.hypot(px, py);
      if (m < 0.004) continue; // dead zone: a settled crowd stays put
      const cap = mov ? 0.4 : 0.25;
      if (m > cap) { px *= cap / m; py *= cap / m; }
      if (g.canStand(u.x + px, u.y + py, u.owner)) { u.x += px; u.y += py; }
      else if (g.canStand(u.x + px, u.y, u.owner)) u.x += px;
      else if (g.canStand(u.x, u.y + py, u.owner)) u.y += py;
      sX[i] = u.x; sY[i] = u.y;
      // a soldier walking into a crowd that keeps pushing him back is making no headway: count
      // it as being stuck, so the path follower gives the goal up instead of treading water forever
      if (mov && UNITS[u.type].military && (u.order?.t === 'move' || u.order?.t === 'amove') && Math.hypot(u.x - u.px, u.y - u.py) < 0.02) u.stuck += 2;
    }
  }
}
