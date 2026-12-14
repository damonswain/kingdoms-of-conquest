// The one handcrafted map, "The Four Rivers".
// A central lake feeds four rivers that split the land into four quadrants, one per
// kingdom. Each river has one bridge and one ford (the chokepoints). A mountain ridge
// with a road pass shields every start from the centre. The terrain uses a FIXED seed
// so it is identical every match; only resources and animals are re-rolled.
//
// To edit the map: change the feature lists below (rivers, crossings, ridges, blobs)
// or paint directly into `terrain` at the end of buildMap().
import { W, H, N } from '../core/types';
import { hash2, vnoise } from '../core/rng';
import { MAP } from '../config/map';

export const T_GRASS = 0, T_DIRT = 1, T_WATER = 2, T_SHALLOW = 3, T_MOUNTAIN = 4, T_BRIDGE = 5, T_SAND = 6;

export interface GameMap {
  terrain: Uint8Array;
  forest: Uint8Array; // original forest mask (trees may regrow / spread only here or where planted)
  shade: Uint8Array; // 0..255 variation for the renderer
  starts: { x: number; y: number }[];
}

let cached: GameMap | null = null;

export function buildMap(): GameMap {
  if (cached) return cached;
  const seed = MAP.terrainSeed;
  const terrain = new Uint8Array(N);
  const forest = new Uint8Array(N);
  const shade = new Uint8Array(N);
  const noForest = new Uint8Array(N);
  const C = W / 2;
  const set = (x: number, y: number, t: number) => { if (x >= 0 && y >= 0 && x < W && y < H) terrain[y * W + x] = t; };
  const disc = (cx: number, cy: number, r: number, fn: (x: number, y: number, d: number) => void) => {
    for (let y = Math.floor(cy - r); y <= cy + r; y++) for (let x = Math.floor(cx - r); x <= cx + r; x++) {
      if (x < 0 || y < 0 || x >= W || y >= H) continue;
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      if (d <= r) fn(x, y, d);
    }
  };

  // ---- mountains: ridge arcs shielding each start, plus scattered massifs ----
  for (const s of MAP.starts) {
    const a0 = Math.atan2(C - s.y, C - s.x);
    for (let a = a0 - 0.62; a <= a0 + 0.62; a += 0.012) {
      const r = 37 + 3 * Math.sin(a * 6 + s.x);
      const th = 1.5 + 1.2 * vnoise(Math.cos(a) * 40 + s.x, Math.sin(a) * 40 + s.y, 5, seed + 7);
      disc(s.x + Math.cos(a) * r, s.y + Math.sin(a) * r, th, (x, y) => set(x, y, T_MOUNTAIN));
    }
  }
  const massifs: [number, number, number][] = [
    [92, 18, 6], [164, 18, 6], [18, 92, 6], [18, 164, 6], [238, 92, 6], [238, 164, 6], [92, 238, 6], [164, 238, 6],
    [100, 70, 4], [156, 70, 4], [70, 100, 4], [70, 156, 4], [186, 100, 4], [186, 156, 4], [100, 186, 4], [156, 186, 4],
  ];
  for (const [mx, my, mr] of massifs) {
    disc(mx, my, mr + 2, (x, y, d) => { if (d < mr * (0.55 + 0.7 * vnoise(x, y, 4, seed + 3))) set(x, y, T_MOUNTAIN); });
  }

  // ---- central lake and four rivers ----
  disc(C, C, 17, (x, y, d) => { if (d < 11 + 5 * vnoise(x, y, 7, seed + 1)) set(x, y, T_WATER); });
  const riverX = (y: number, k: number) => C + 9 * Math.sin(y / 15 + k) + 4 * Math.sin(y / 6.3 + 1 + k);
  const HW = 1.9;
  for (let t = 0; t <= C; t++) {
    const fade = Math.min(1, t / 14); // rivers straighten as they join the lake
    for (const k of [0, 1]) { // 0 = north river, 1 = south river
      const y = k ? C + t : C - t - 1;
      const cx = C + (riverX(y, k * 2) - C) * fade;
      for (let x = Math.floor(cx - HW - 1); x <= cx + HW + 1; x++) if (Math.abs(x + 0.5 - cx) <= HW) set(x, y, T_WATER);
    }
    for (const k of [0, 1]) { // west / east rivers
      const x = k ? C + t : C - t - 1;
      const cy = C + (riverX(x, 3 + k * 2) - C) * fade;
      for (let y = Math.floor(cy - HW - 1); y <= cy + HW + 1; y++) if (Math.abs(y + 0.5 - cy) <= HW) set(x, y, T_WATER);
    }
  }
  // ponds
  for (const [px, py, pr] of [[70, 70, 4], [186, 70, 4], [70, 186, 4], [186, 186, 4], [128, 30, 0], [24, 24, 3], [232, 24, 3], [24, 232, 3], [232, 232, 3]] as [number, number, number][]) {
    if (pr > 0) disc(px + 6, py - 9, pr + 1, (x, y, d) => { if (d < pr * (0.7 + 0.5 * vnoise(x, y, 3, seed + 9))) set(x, y, T_WATER); });
  }

  // ---- crossings: one bridge (far from the lake) and one ford (near it) per river ----
  const crossings: { x: number; y: number }[] = [];
  const crossV = (y0: number, n: number, type: number) => { // crossing a north/south river
    let sx = 0, c = 0;
    for (let y = y0; y < y0 + n; y++) for (let x = C - 22; x < C + 22; x++) if (terrain[y * W + x] === T_WATER) { set(x, y, type); sx += x; c++; }
    crossings.push({ x: Math.round(sx / Math.max(1, c)), y: y0 + (n >> 1) });
  };
  const crossH = (x0: number, n: number, type: number) => {
    let sy = 0, c = 0;
    for (let x = x0; x < x0 + n; x++) for (let y = C - 22; y < C + 22; y++) if (terrain[y * W + x] === T_WATER) { set(x, y, type); sy += y; c++; }
    crossings.push({ x: x0 + (n >> 1), y: Math.round(sy / Math.max(1, c)) });
  };
  crossV(38, 3, T_BRIDGE); crossV(86, 5, T_SHALLOW); crossV(215, 3, T_BRIDGE); crossV(166, 5, T_SHALLOW);
  crossH(38, 3, T_BRIDGE); crossH(86, 5, T_SHALLOW); crossH(215, 3, T_BRIDGE); crossH(166, 5, T_SHALLOW);

  // ---- roads from every start to the crossings of its two rivers (carving mountain passes) ----
  const road = (ax: number, ay: number, bx: number, by: number) => {
    const n = Math.ceil(Math.hypot(bx - ax, by - ay) * 2);
    for (let i = 0; i <= n; i++) {
      const x = ax + ((bx - ax) * i) / n, y = ay + ((by - ay) * i) / n;
      disc(x, y, 1.6, (tx, ty) => { const t = terrain[ty * W + tx]; if (t === T_GRASS || t === T_MOUNTAIN) set(tx, ty, T_DIRT); });
      disc(x, y, 3.2, (tx, ty) => { noForest[ty * W + tx] = 1; });
    }
  };
  for (const s of MAP.starts) {
    const near = crossings.slice().sort((a, b) => Math.hypot(a.x - s.x, a.y - s.y) - Math.hypot(b.x - s.x, b.y - s.y)).slice(0, 4);
    for (const c of near) {
      // stop just short of the water on the start's side
      const dx = Math.sign(s.x - c.x), dy = Math.sign(s.y - c.y);
      const vertical = Math.abs(c.x - C) < 24 && Math.abs(c.y - C) > 20; // crossing of a N/S river
      road(s.x, s.y, c.x + (vertical ? dx * 4 : 0), c.y + (vertical ? 0 : dy * 4));
      disc(c.x, c.y, 7, (tx, ty) => { noForest[ty * W + tx] = 1; if (terrain[ty * W + tx] === T_MOUNTAIN) set(tx, ty, T_GRASS); });
    }
    // centre pass through the ridge towards the lake
    road(s.x, s.y, s.x + (C - s.x) * 0.62, s.y + (C - s.y) * 0.62);
  }

  // ---- start clearings ----
  for (const s of MAP.starts) {
    disc(s.x, s.y, MAP.startClear, (x, y) => { noForest[y * W + x] = 1; const t = terrain[y * W + x]; if (t !== T_GRASS && t !== T_DIRT) set(x, y, T_GRASS); });
  }

  // ---- sand banks ----
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const i = y * W + x;
    if (terrain[i] !== T_GRASS) continue;
    const wet = (j: number) => terrain[j] === T_WATER || terrain[j] === T_SHALLOW;
    if (wet(i - 1) || wet(i + 1) || wet(i - W) || wet(i + W)) terrain[i] = T_SAND;
  }

  // ---- forests ----
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    shade[i] = Math.floor(255 * (0.6 * vnoise(x, y, 11, seed + 20) + 0.4 * hash2(x, y, seed + 21)));
    if (terrain[i] !== T_GRASS || noForest[i]) continue;
    const f = 0.62 * vnoise(x, y, 21, seed + 11) + 0.38 * vnoise(x, y, 8, seed + 12);
    const dc = Math.hypot(x - C, y - C);
    let thr = 0.565;
    if (dc < 34) thr = 0.71; // open battle plains around the lake
    if (f > thr) forest[i] = 1;
  }
  // guaranteed woods beside every start (away from the centre and to both sides)
  for (const s of MAP.starts) {
    const a0 = Math.atan2(s.y - C, s.x - C);
    for (const [da, dist, r] of [[0, 20, 7], [1.5, 19, 5], [-1.5, 19, 5]] as [number, number, number][]) {
      disc(s.x + Math.cos(a0 + da) * dist, s.y + Math.sin(a0 + da) * dist, r, (x, y, d) => {
        const i = y * W + x;
        if (terrain[i] === T_GRASS && !noForest[i] && d < r * (0.6 + 0.6 * vnoise(x, y, 4, seed + 30))) forest[i] = 1;
      });
    }
  }

  cached = { terrain, forest, shade, starts: MAP.starts.map((s) => ({ ...s })) };
  return cached;
}

export const isLand = (t: number) => t === T_GRASS || t === T_DIRT || t === T_SAND;
export const isWalkable = (t: number) => t !== T_WATER && t !== T_MOUNTAIN;
