// A* on the tile grid with string-pulling, a per-tick work budget and a short-lived
// shared cache so that groups ordered to the same place reuse one path.
import type { Game } from '../core/game';
import { W, H, N, type Unit } from '../core/types';

const SQ2 = Math.SQRT2;
const DX = [1, -1, 0, 0, 1, 1, -1, -1];
const DY = [0, 0, 1, -1, 1, -1, 1, -1];

export class Pathfinder {
  private gs = new Float32Array(N);
  private came = new Int32Array(N);
  private stamp = new Uint32Array(N);
  private closed = new Uint32Array(N);
  private heap = new Int32Array(N);
  private hf = new Float32Array(N);
  private hn = 0;
  private run = 0;
  private budget = 0;
  private cache = new Map<string, { path: number[]; tick: number }>();
  /** Statistics for the developer overlay. */
  searches = 0;
  expanded = 0;

  constructor(private g: Game) {}

  newTick() {
    this.budget = 60000;
    // shared within one tick only: a path kept across ticks is not in the save, so a loaded game would diverge
    this.cache.clear();
  }

  private pushHeap(n: number, f: number) {
    let i = this.hn++;
    const heap = this.heap, hf = this.hf;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (hf[p] <= f) break;
      heap[i] = heap[p]; hf[i] = hf[p]; i = p;
    }
    heap[i] = n; hf[i] = f;
  }
  private popHeap(): number {
    const heap = this.heap, hf = this.hf;
    const top = heap[0];
    const n = heap[--this.hn], f = hf[this.hn];
    let i = 0;
    for (;;) {
      let c = i * 2 + 1;
      if (c >= this.hn) break;
      if (c + 1 < this.hn && hf[c + 1] < hf[c]) c++;
      if (hf[c] >= f) break;
      heap[i] = heap[c]; hf[i] = hf[c]; i = c;
    }
    heap[i] = n; hf[i] = f;
    return top;
  }

  /**
   * Path for a unit towards the rectangle [x0..x1]x[y0..y1] (tile coords), ending within
   * `reach` tiles (Chebyshev) of it. Returns flat [x,y,...] waypoints, or null when the
   * per-tick budget is exhausted (the unit simply waits a tick).
   * A returned path may be partial (closest reachable point) when the goal is unreachable.
   */
  request(u: Unit, x0: number, y0: number, x1: number, y1: number, reach: number): number[] | null {
    const g = this.g;
    const sx = u.x | 0, sy = u.y | 0;
    const key = u.solo
      ? ''
      : u.owner + '|' + (sx >> 2) + '|' + (sy >> 2) + '|' + x0 + '|' + y0 + '|' + x1 + '|' + y1 + '|' + reach;
    if (key) {
      const c = this.cache.get(key);
      if (c && g.s.tick - c.tick < 10) return c.path.slice();
    }
    if (this.budget <= 0) return null;
    const path = this.find(sx, sy, x0, y0, x1, y1, reach, u.owner, u.x, u.y);
    if (key) this.cache.set(key, { path, tick: g.s.tick });
    return path.slice();
  }

  find(sx: number, sy: number, x0: number, y0: number, x1: number, y1: number, reach: number, owner: number, fx = sx + 0.5, fy = sy + 0.5, maxNodes = 14000): number[] {
    const g = this.g;
    this.searches++;
    // a point goal on a blocked tile is moved to the nearest free tile
    if (reach === 0 && x0 === x1 && y0 === y1 && !g.passable(y0 * W + x0, owner)) {
      const f = g.nearestFree(x0 + 0.5, y0 + 0.5, owner, 10);
      if (!f) return [];
      x0 = x1 = f.x | 0; y0 = y1 = f.y | 0;
    }
    const gx0 = x0 - reach, gy0 = y0 - reach, gx1 = x1 + reach, gy1 = y1 + reach;
    const run = ++this.run;
    const { gs, came, stamp, closed } = this;
    const hfn = (x: number, y: number) => {
      const dx = Math.max(gx0 - x, 0, x - gx1), dy = Math.max(gy0 - y, 0, y - gy1);
      return (Math.max(dx, dy) + (SQ2 - 1) * Math.min(dx, dy)) * 1.15;
    };
    const start = sy * W + sx;
    this.hn = 0;
    gs[start] = 0; came[start] = -1; stamp[start] = run;
    this.pushHeap(start, hfn(sx, sy));
    let best = start, bestH = hfn(sx, sy), found = -1, count = 0;
    while (this.hn > 0) {
      const cur = this.popHeap();
      if (closed[cur] === run) continue;
      closed[cur] = run;
      const cx = cur % W, cy = (cur / W) | 0;
      if (cx >= gx0 && cx <= gx1 && cy >= gy0 && cy <= gy1 && (cur === start || g.passable(cur, owner))) { found = cur; break; }
      if (++count > maxNodes) break;
      const h = hfn(cx, cy);
      if (h < bestH) { bestH = h; best = cur; }
      const cg = gs[cur];
      for (let d = 0; d < 8; d++) {
        const nx = cx + DX[d], ny = cy + DY[d];
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const ni = ny * W + nx;
        if (closed[ni] === run || !g.passable(ni, owner)) continue;
        if (d >= 4 && (!g.passable(cy * W + nx, owner) || !g.passable(ny * W + cx, owner))) continue; // no corner cutting
        const ng = cg + (d >= 4 ? SQ2 : 1);
        if (stamp[ni] !== run || ng < gs[ni]) {
          gs[ni] = ng; came[ni] = cur; stamp[ni] = run;
          this.pushHeap(ni, ng + hfn(nx, ny));
        }
      }
    }
    this.budget -= count + 50;
    this.expanded += count;
    let end = found >= 0 ? found : best;
    const tiles: number[] = [];
    while (end !== -1 && end !== start) { tiles.push(end); end = came[end]; }
    tiles.reverse();
    // string pulling
    const out: number[] = [];
    let ax = fx, ay = fy;
    for (let i = 0; i < tiles.length; i++) {
      const tx = (tiles[i] % W) + 0.5, ty = ((tiles[i] / W) | 0) + 0.5;
      if (i === tiles.length - 1) { out.push(tx, ty); break; }
      const nx = (tiles[i + 1] % W) + 0.5, ny = ((tiles[i + 1] / W) | 0) + 0.5;
      if (Math.abs(nx - ax) + Math.abs(ny - ay) > 40 || !this.lineClear(ax, ay, nx, ny, owner)) { out.push(tx, ty); ax = tx; ay = ty; }
    }
    return out;
  }

  /** Can a unit walk straight from a to b? Samples the segment with a small body width. */
  lineClear(ax: number, ay: number, bx: number, by: number, owner: number): boolean {
    const g = this.g;
    const dx = bx - ax, dy = by - ay;
    const d = Math.hypot(dx, dy);
    if (d < 0.01) return true;
    const n = Math.ceil(d / 0.35);
    const ox = (-dy / d) * 0.3, oy = (dx / d) * 0.3;
    for (let i = 1; i <= n; i++) {
      const x = ax + (dx * i) / n, y = ay + (dy * i) / n;
      if (!g.canStand(x, y, owner) || !g.canStand(x + ox, y + oy, owner) || !g.canStand(x - ox, y - oy, owner)) return false;
    }
    return true;
  }
}
