// Fog of war for the human player (and allies when shared vision is on).
import type { Game } from '../core/game';
import { W, H, N } from '../core/types';
import { BUILDINGS } from '../config/buildings';
import { UNITS } from '../config/units';

const circles = new Map<number, Int16Array>();
function circle(r: number): Int16Array {
  let c = circles.get(r);
  if (c) return c;
  const pts: number[] = [];
  for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (dx * dx + dy * dy <= r * r + r * 0.6) pts.push(dx, dy);
  c = new Int16Array(pts);
  circles.set(r, c);
  return c;
}

export function updateFog(g: Game) {
  const s = g.s, vis = g.visible, exp = s.explored;
  g.fogVersion++;
  if (!s.settings.fog || s.settings.dev.revealed) {
    vis.fill(1); exp.fill(1);
    for (const b of s.buildings) b.seen |= 1;
    return;
  }
  vis.fill(0);
  const shared = s.settings.diplomacy.sharedVision;
  const stamp = (cx: number, cy: number, r: number) => {
    const c = circle(r);
    for (let i = 0; i < c.length; i += 2) {
      const x = cx + c[i], y = cy + c[i + 1];
      if (x < 0 || y < 0 || x >= W || y >= H) continue;
      const k = y * W + x;
      vis[k] = 1; exp[k] = 1;
    }
  };
  for (const u of s.units) {
    if (u.dead || u.inside || u.owner < 0) continue;
    if (u.owner === 0 || (shared && g.allied(0, u.owner))) stamp(u.x | 0, u.y | 0, UNITS[u.type].sight);
  }
  for (const b of s.buildings) {
    if (b.owner === 0 || (shared && g.allied(0, b.owner))) { stamp((b.x + b.w / 2) | 0, (b.y + b.h / 2) | 0, BUILDINGS[b.type].sight + (b.w >> 1)); b.seen |= 1; }
  }
  for (const b of s.buildings) {
    if (b.seen & 1) continue;
    if (vis[b.y * W + b.x] || vis[(b.y + b.h - 1) * W + b.x + b.w - 1]) b.seen |= 1;
  }
}

export const tileVisible = (g: Game, x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H && g.visible[(y | 0) * W + (x | 0)] === 1;
export { N };
