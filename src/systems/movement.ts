// Movement primitives shared by every order: straight steering with wall sliding,
// path following with stuck recovery, and soft unit-unit separation.
import type { Game } from '../core/game';
import { W, type Unit } from '../core/types';
import { unitRadius } from '../config/units';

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
    }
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

function anchored(u: Unit): boolean {
  const o = u.order;
  return !!o && ((o.t === 'gather' && (o.phase === 1 || o.phase === 3)) || o.t === 'build' || o.t === 'repair');
}

/** Soft collision: overlapping units push each other apart (never into blocked tiles). */
export function separate(g: Game) {
  const units = g.s.units;
  for (let i = 0; i < units.length; i++) {
    const u = units[i];
    if (u.dead || u.inside || anchored(u)) continue;
    const ru = unitRadius(u.type);
    let px = 0, py = 0;
    g.forNear(u.x, u.y, 1.1, (v) => {
      if (v === u || anchored(v)) return;
      const dx = u.x - v.x, dy = u.y - v.y;
      const min = ru + unitRadius(v.type);
      const d2 = dx * dx + dy * dy;
      if (d2 >= min * min) return;
      if (d2 < 1e-6) { const a = ((u.id * 2654435761) >>> 0) / 4294967296 * 6.283; px += Math.cos(a) * 0.1; py += Math.sin(a) * 0.1; return; }
      const d = Math.sqrt(d2);
      // moving units yield less so columns keep flowing
      const w = (u.moving ? 0.35 : 0.5) * (min - d) / d;
      px += dx * w; py += dy * w;
    });
    if (px || py) {
      const m = Math.hypot(px, py);
      if (m > 0.25) { px *= 0.25 / m; py *= 0.25 / m; }
      if (g.canStand(u.x + px, u.y + py, u.owner)) { u.x += px; u.y += py; }
      else if (g.canStand(u.x + px, u.y, u.owner)) u.x += px;
      else if (g.canStand(u.x, u.y + py, u.owner)) u.y += py;
    }
  }
}
