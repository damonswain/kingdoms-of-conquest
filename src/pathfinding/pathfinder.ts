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
  /** Distance-to-goal maps made this tick for journeys too long for A* (see field). */
  private fields = new Map<string, Int32Array>();
  private spare: Int32Array[] = [];
  private buckets: number[][] = Array.from({ length: 16 }, () => []);
  /** Statistics for the developer overlay. */
  searches = 0;
  expanded = 0;

  constructor(private g: Game) {}

  newTick() {
    this.budget = 60000;
    // shared within one tick only: a path kept across ticks is not in the save, so a loaded game would diverge
    this.cache.clear();
    for (const f of this.fields.values()) this.spare.push(f);
    this.fields.clear();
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

  find(sx: number, sy: number, x0: number, y0: number, x1: number, y1: number, reach: number, owner: number, fx = sx + 0.5, fy = sy + 0.5, maxNodes = 14000, squeezes = 2): number[] {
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
    if (found < 0 && this.hn === 0 && count < 150 && squeezes > 0) {
      const way = this.leavePocket(start, run, hfn, owner);
      if (way) {
        const out = way.flatMap((i) => [(i % W) + 0.5, ((i / W) | 0) + 0.5]), last = way[way.length - 1];
        return out.concat(this.find(last % W, (last / W) | 0, x0, y0, x1, y1, reach, owner, undefined, undefined, maxNodes, squeezes - 1));
      }
    }
    const tiles: number[] = [];
    // ran out of nodes rather than out of map: the goal is far away, or behind a maze of woods.
    // Heading for whatever looked closest can walk a whole army into a dead end for good.
    if (found < 0 && count > maxNodes && this.descend(this.field(gx0, gy0, gx1, gy1, owner), start, owner, tiles)) { /* the true way round */ }
    else {
      let end = found >= 0 ? found : best;
      while (end !== -1 && end !== start) { tiles.push(end); end = came[end]; }
      tiles.reverse();
    }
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

  /**
   * A crowd can push a unit diagonally between a tree and a rock into a pocket that has no proper
   * way out (paths never cut corners). When the search has covered such a pocket completely, find
   * the gap nearest the goal and leave through it. Never between buildings: walls stay shut.
   */
  private leavePocket(start: number, run: number, hfn: (x: number, y: number) => number, owner: number): number[] | null {
    const g = this.g, sx = start % W, sy = (start / W) | 0, R = 24;
    let from = -1, to = -1, bs = Infinity;
    for (let y = Math.max(1, sy - R); y <= Math.min(H - 2, sy + R); y++) for (let x = Math.max(1, sx - R); x <= Math.min(W - 2, sx + R); x++) {
      const i = y * W + x;
      if (this.closed[i] !== run) continue;
      for (let d = 4; d < 8; d++) {
        const nx = x + DX[d], ny = y + DY[d], ni = ny * W + nx, a = y * W + nx, b = ny * W + x;
        if (this.closed[ni] === run || !g.passable(ni, owner) || g.tileB[a] || g.tileB[b]) continue;
        const sc = this.gs[i] + hfn(nx, ny);
        if (sc < bs) { bs = sc; from = i; to = ni; }
      }
    }
    if (to < 0) return null;
    const way = [to];
    for (let i = from; i !== -1 && i !== start; i = this.came[i]) way.push(i);
    return way.reverse();
  }

  /**
   * Walking distance from every tile to a goal rectangle (10 per tile, 14 per diagonal; -1 = cannot
   * get there), flooded outwards from the goal. One map serves everyone sent to the same place in
   * a tick, so even a large army pays for it once.
   */
  private field(gx0: number, gy0: number, gx1: number, gy1: number, owner: number): Int32Array {
    const key = owner + '|' + gx0 + '|' + gy0 + '|' + gx1 + '|' + gy1;
    const hit = this.fields.get(key);
    if (hit) return hit;
    const g = this.g, B = this.buckets, dist = this.spare.pop() ?? new Int32Array(N);
    dist.fill(-1);
    for (const b of B) b.length = 0;
    let pending = 0;
    for (let y = Math.max(0, gy0); y <= Math.min(H - 1, gy1); y++) for (let x = Math.max(0, gx0); x <= Math.min(W - 1, gx1); x++) {
      const i = y * W + x;
      if (g.passable(i, owner)) { dist[i] = 0; B[0].push(i); pending++; }
    }
    let n = 0;
    for (let d = 0; pending > 0; d++) {
      const b = B[d & 15];
      for (let q = 0; q < b.length; q++) {
        const cur = b[q];
        pending--;
        if (dist[cur] !== d) continue; // a shorter way was found since
        n++;
        const cx = cur % W, cy = (cur / W) | 0;
        for (let k = 0; k < 8; k++) {
          const nx = cx + DX[k], ny = cy + DY[k];
          if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
          const ni = ny * W + nx, nd = d + (k >= 4 ? 14 : 10);
          if ((dist[ni] >= 0 && dist[ni] <= nd) || !g.passable(ni, owner)) continue;
          if (k >= 4 && (!g.passable(cy * W + nx, owner) || !g.passable(ny * W + cx, owner))) continue;
          dist[ni] = nd; B[nd & 15].push(ni); pending++;
        }
      }
      b.length = 0;
    }
    this.budget -= n >> 1; // a flood step is cheaper than an A* expansion
    this.expanded += n;
    this.fields.set(key, dist);
    return dist;
  }
  /** Follow a distance map downhill from `start`, appending the tiles walked. False when the goal cannot be reached. */
  private descend(dist: Int32Array, start: number, owner: number, tiles: number[]): boolean {
    const g = this.g;
    let cur = start;
    if (dist[cur] < 0) return false;
    while (dist[cur] > 0) {
      const cx = cur % W, cy = (cur / W) | 0;
      let next = -1;
      for (let k = 0; k < 8; k++) {
        const nx = cx + DX[k], ny = cy + DY[k];
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const ni = ny * W + nx;
        if (dist[ni] < 0 || dist[ni] + (k >= 4 ? 14 : 10) !== dist[cur]) continue;
        if (k >= 4 && (!g.passable(cy * W + nx, owner) || !g.passable(ny * W + cx, owner))) continue;
        next = ni; break;
      }
      if (next < 0) return false;
      tiles.push(next); cur = next;
    }
    return true;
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
