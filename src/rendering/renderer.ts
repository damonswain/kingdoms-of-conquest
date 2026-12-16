// Canvas renderer. Reads the game state and never changes it.
//
//  * Terrain is painted per chunk by a small software shader (blended grass / dirt / sand /
//    rock / water with noise-warped borders) and cached; two levels of detail are kept.
//  * Up close, trees are drawn every frame, sorted in with units and buildings, and lean
//    with the wind. Zoomed out they are baked into the far terrain chunks.
//  * Units come from sprite atlases; only what is on screen is drawn.
import type { Game } from '../core/game';
import { W, H, N, TICK, type Unit, type Building, type GEvent, type Projectile } from '../core/types';
import { T_DIRT, T_WATER, T_SHALLOW, T_MOUNTAIN, T_BRIDGE, T_SAND, T_GRASS } from '../maps/terrain';
import { UNITS, unitRadius } from '../config/units';
import { BUILDINGS } from '../config/buildings';
import { RANK_COLORS, RANK_NAMES } from '../config/veterans';
import { unitStats, buildingMaxHp } from '../entities/stats';
import { unitStrip, unitGeom, workFrame, windupTime, WALK0, WALKN, buildingSprite, buildingShadow, buildingMeta, constructionSprite, nodeSprite, treeSprite, groundPlant, carrySprite, shadowBlob, shade, BTOP, SHADOW_PAD, TREE_W, TREE_H, TREE_FOOT } from './sprites';
import { hash2 } from '../core/rng';

export const TILE = 32;
/** Which work strip a villager's tool plays, and its moment of impact (the frame the simple setting shows). */
const WORK_STRIP: Record<string, string> = { hatchet: 'w:chop', pick: 'w:mine', hoe: 'w:hoe', hammer: 'w:build', basket: 'w:pick' };
const WORK_HIT: Record<string, number> = { 'w:chop': 2, 'w:mine': 2, 'w:hoe': 1, 'w:build': 1, 'w:pick': 1 };
const CH = 16; // tiles per chunk
const CHN = W / CH;
const BP = 16; // pixels per tile of the shaded terrain base
const BR = CH * BP;
const SS = 2; // sprite supersampling (see sprites.ts)

export interface Camera { x: number; y: number; zoom: number }
export interface GfxSettings { shadows: boolean; envAnim: boolean; particles: boolean; terrainDetail: number; unitAnim: number; fogSmooth: boolean; vetFx: boolean }
export interface DrawOpts {
  selected: Set<number>;
  healthBars: string;
  box: { x0: number; y0: number; x1: number; y1: number } | null;
  ghost: { type: string; x: number; y: number; ok: boolean }[];
  showPaths: boolean;
  hover: number;
  markers: { x: number; y: number; t: number; color: string }[];
  realTime: number;
  rallies: { x: number; y: number; bx: number; by: number }[];
  areas: { x: number; y: number; r: number }[];
  armyRally: { x: number; y: number } | null;
  posts: { x: number; y: number }[];
  autoIcons: boolean;
  animate: boolean;
}

interface Fx { kind: string; x: number; y: number; t: number; rank?: number; utype?: string; color?: string; face?: number; a?: number }
interface Particle { x: number; y: number; z: number; vx: number; vy: number; vz: number; life: number; max: number; color: string; size: number; grav: number; puff?: boolean }
interface Chunk { c: HTMLCanvasElement; used: number; sig: number }

// ------------------------------------------------------------------ tileable value noise
const NS = 256;
const NOISE = new Float32Array(NS * NS);
for (let i = 0; i < NS * NS; i++) NOISE[i] = hash2(i % NS, (i / NS) | 0, 4242);
function nz(x: number, y: number): number {
  const xi = Math.floor(x), yi = Math.floor(y);
  let tx = x - xi, ty = y - yi;
  tx = tx * tx * (3 - 2 * tx); ty = ty * ty * (3 - 2 * ty);
  const x0 = xi & 255, x1 = (xi + 1) & 255, y0 = (yi & 255) << 8, y1 = ((yi + 1) & 255) << 8;
  const a = NOISE[y0 | x0], b = NOISE[y0 | x1], c = NOISE[y1 | x0], d = NOISE[y1 | x1];
  return a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty;
}
const sstep = (a: number, b: number, v: number) => { const t = v <= a ? 0 : v >= b ? 1 : (v - a) / (b - a); return t * t * (3 - 2 * t); };

/** How a tree on a given tile looks: species, size and a small offset so forests are not a grid. */
function treeLook(wx: number, wy: number) {
  const h1 = hash2(wx, wy, 11), h2 = hash2(wx, wy, 12), h3 = hash2(wx, wy, 13);
  const pine = nz(wx * 0.09 + 3, wy * 0.09 + 8) + (h1 - 0.5) * 0.3 > 0.58;
  let v = pine ? 6 + ((h2 * 3) | 0) : h3 < 0.07 ? 5 : h3 < 0.13 ? 9 : h3 > 0.94 ? 10 : (h2 * 5) | 0;
  if (v === 4 && h1 > 0.22) v = 1; // apple trees are a rare find
  return { v, ox: (h2 - 0.5) * 12, oy: (h3 - 0.5) * 9, s: 0.86 + h1 * 0.36 };
}

export class Renderer {
  ctx: CanvasRenderingContext2D;
  private near = new Map<number, Chunk>();
  private far = new Map<number, Chunk>();
  private farDirty = new Set<number>();
  private bsig = new Int32Array(CHN * CHN);
  private bsigAt = -1;
  private scratch: HTMLCanvasElement;
  private baseImg: ImageData;
  private fog: HTMLCanvasElement;
  private fogCtx: CanvasRenderingContext2D;
  private fogVer = -1;
  private fogA = new Float32Array(N);
  private fogB = new Float32Array(N);
  private fx: Fx[] = [];
  private parts: Particle[] = [];
  /** Arrows in flight last frame, so one that lands can leave a shaft stuck in the ground. */
  private flying = new Map<Projectile, { gen: number; x: number; y: number; a: number }>();
  private flyGen = 0;
  private frame = 0;
  private lastT = 0;
  private fresh = true;
  private mini: HTMLCanvasElement;
  private miniBase: HTMLCanvasElement;
  private miniBaseAt = -1e9;
  private vw = 800; private vh = 600; private dpr = 1;
  private gfx: GfxSettings = { shadows: true, envAnim: true, particles: true, terrainDetail: 2, unitAnim: 1, fogSmooth: true, vetFx: true };
  alerts: { x: number; y: number; t: number }[] = [];
  drawn = 0;

  constructor(public canvas: HTMLCanvasElement, mini: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d', { alpha: false })!;
    this.fog = document.createElement('canvas'); this.fog.width = W; this.fog.height = H;
    this.fogCtx = this.fog.getContext('2d')!;
    this.scratch = document.createElement('canvas'); this.scratch.width = this.scratch.height = BR;
    this.baseImg = this.scratch.getContext('2d')!.createImageData(BR, BR);
    this.mini = mini;
    this.miniBase = document.createElement('canvas'); this.miniBase.width = W; this.miniBase.height = H;
  }

  configure(u: GfxSettings) {
    const g = this.gfx;
    if (g.terrainDetail !== u.terrainDetail || g.shadows !== u.shadows) { this.near.clear(); this.far.clear(); }
    if (g.fogSmooth !== u.fogSmooth) this.fogVer = -1;
    this.gfx = { shadows: u.shadows, envAnim: u.envAnim, particles: u.particles, terrainDetail: u.terrainDetail, unitAnim: u.unitAnim, fogSmooth: u.fogSmooth, vetFx: u.vetFx };
  }
  setView(vw: number, vh: number, dpr: number) { this.vw = vw; this.vh = vh; this.dpr = dpr; }
  reset() { this.near.clear(); this.far.clear(); this.farDirty.clear(); this.bsig.fill(0); this.bsigAt = -1; this.fogVer = -1; this.fx = []; this.parts = []; this.flying.clear(); this.alerts = []; this.miniBaseAt = -1e9; this.fresh = true; }

  addEvent(e: GEvent, now: number, g?: Game) {
    if (e.t === 'fx') {
      const color = e.owner !== undefined && e.owner >= 0 && g ? g.s.players[e.owner]?.color : '#888888';
      this.fx.push({ kind: e.kind, x: e.x, y: e.y, t: now, rank: e.rank, utype: e.utype, color, face: e.face });
      if (this.fx.length > 400) this.fx.splice(0, 100);
      if (!this.gfx.particles) return;
      if (e.kind === 'rubble') this.burst(e.x, e.y, 26, ['#8a7f70', '#6b6258', '#b8a888', '#5a4326'], 3.4, 1.4);
      else if (e.kind === 'impact') this.burst(e.x, e.y, 12, ['#b8a888', '#8a7f70', '#6b6258'], 2.4, 0.8);
      else if (e.kind === 'promo') this.burst(e.x, e.y, 14, [RANK_COLORS[e.rank ?? 1], '#fff3b0'], 1.6, 1.3, -0.4);
    } else if (e.t === 'alert') { if (!this.alerts.some((a) => now - a.t < 4 && Math.hypot(a.x - e.x, a.y - e.y) < 12)) this.alerts.push({ x: e.x, y: e.y, t: now }); }
  }
  /** A few sparks where steel meets steel (called for melee hits that are on screen). */
  spark(x: number, y: number) { if (this.gfx.particles && this.parts.length < 380) this.burst(x, y - 0.5, 3, ['#ffe9a8', '#ffffff', '#ffb84a'], 1.8, 0.28); }
  private burst(x: number, y: number, n: number, colors: string[], speed: number, life: number, grav = 1) {
    for (let i = 0; i < n && this.parts.length < 420; i++) {
      const a = Math.random() * 6.283, v = speed * (0.35 + Math.random() * 0.65);
      this.parts.push({ x, y, z: 0.2 + Math.random() * 0.4, vx: Math.cos(a) * v, vy: Math.sin(a) * v * 0.6, vz: 1.5 + Math.random() * 2.5, life: 0, max: life * (0.6 + Math.random() * 0.6), color: colors[(Math.random() * colors.length) | 0], size: 0.05 + Math.random() * 0.07, grav: 9 * grav });
    }
  }

  // ------------------------------------------------------------------ terrain: shaded base
  /** Paint one chunk's ground into the scratch canvas (16 px per tile). */
  private genBase(g: Game, cx: number, cy: number) {
    const { terrain, shade: sh, forest } = g.map;
    const x0 = cx * CH, y0 = cy * CH;
    const G = CH + 4;
    const fw = new Float32Array(G * G), fs = new Float32Array(G * G), fm = new Float32Array(G * G), fd = new Float32Array(G * G), fa = new Float32Array(G * G), ff = new Float32Array(G * G), fn = new Float32Array(G * G), fh = new Float32Array(G * G);
    for (let gy = 0; gy < G; gy++) for (let gx = 0; gx < G; gx++) {
      const wx = Math.max(0, Math.min(W - 1, x0 - 2 + gx)), wy = Math.max(0, Math.min(H - 1, y0 - 2 + gy));
      const i = wy * W + wx, k = gy * G + gx, t = terrain[i];
      fw[k] = t === T_WATER || t === T_BRIDGE ? 1 : 0; fs[k] = t === T_SHALLOW ? 1 : 0; fm[k] = t === T_MOUNTAIN ? 1 : 0;
      fd[k] = t === T_DIRT ? 1 : 0; fa[k] = t === T_SAND ? 1 : 0; ff[k] = forest[i] ? 1 : 0; fh[k] = sh[i] / 255;
      // ground worn bare by buildings and trodden for a tile or two around them (fields and walls leave the grass alone)
      let worn = 0;
      for (let dy = -2; dy <= 2 && worn < 1; dy++) for (let dx = -2; dx <= 2; dx++) {
        const qx = wx + dx, qy = wy + dy;
        if (qx < 0 || qy < 0 || qx >= W || qy >= H) continue;
        const id = g.tileB[qy * W + qx];
        if (!id) continue;
        const b = g.buildings.get(id);
        if (!b || BUILDINGS[b.type].wall || BUILDINGS[b.type].walkable) continue;
        const d = Math.max(Math.abs(dx), Math.abs(dy)), v = d === 0 ? 1 : d === 1 ? 0.62 : 0.3;
        if (v > worn) worn = v;
      }
      fn[k] = worn;
    }
    const d = this.baseImg.data;
    for (let py = 0; py < BR; py++) {
      const v = y0 + (py + 0.5) / BP, gyp = y0 * BP + py;
      for (let px = 0; px < BR; px++) {
        const u = x0 + (px + 0.5) / BP, gxp = x0 * BP + px;
        const n1 = nz(gxp * 0.093, gyp * 0.093), n1b = nz(gxp * 0.093 + 71.3, gyp * 0.093 + 13.7);
        const n2 = nz(gxp * 0.027 + 40, gyp * 0.027 + 17), n3 = nz(gxp * 0.61 + 7, gyp * 0.61 + 3), n4 = nz(gxp * 0.011 + 5, gyp * 0.011 + 9);
        // warp the lookup so borders wander instead of following the tile grid
        const fx = u + (n1 - 0.5) * 0.7 + (n2 - 0.5) * 0.3 - 0.5 - (x0 - 2), fy = v + (n1b - 0.5) * 0.7 + (n4 - 0.5) * 0.3 - 0.5 - (y0 - 2);
        let ix = Math.floor(fx), iy = Math.floor(fy);
        if (ix < 0) ix = 0; else if (ix > G - 2) ix = G - 2;
        if (iy < 0) iy = 0; else if (iy > G - 2) iy = G - 2;
        const ax = Math.max(0, Math.min(1, fx - ix)), ay = Math.max(0, Math.min(1, fy - iy));
        const k = iy * G + ix, w00 = (1 - ax) * (1 - ay), w10 = ax * (1 - ay), w01 = (1 - ax) * ay, w11 = ax * ay;
        const wv = fw[k] * w00 + fw[k + 1] * w10 + fw[k + G] * w01 + fw[k + G + 1] * w11;
        const sv = fs[k] * w00 + fs[k + 1] * w10 + fs[k + G] * w01 + fs[k + G + 1] * w11;
        const mv = fm[k] * w00 + fm[k + 1] * w10 + fm[k + G] * w01 + fm[k + G + 1] * w11;
        const water = wv + sv;
        const gr = (n3 - 0.5) * 14;
        let r: number, gg: number, b: number;
        if (water > 0.5) {
          const depth = sstep(0.5, 0.95, water), shr = sv / (water + 1e-6);
          r = 62 + (40 - 62) * depth; gg = 124 + (96 - 124) * depth; b = 176 + (156 - 176) * depth;
          const ks = shr * 0.85;
          r += (112 - r) * ks; gg += (172 - gg) * ks; b += (188 - b) * ks;
          const wave = (n2 - 0.5) * 14 + Math.sin(v * 9 + n1 * 6) * 3;
          r += wave * 0.6; gg += wave; b += wave;
          const foam = (1 - sstep(0.5, 0.6, water)) * 0.55;
          r += (196 - r) * foam; gg += (222 - gg) * foam; b += (226 - b) * foam;
        } else if (mv > 0.5) {
          const strata = Math.sin(v * 5.5 + n1 * 4) * 6 + (n2 - 0.5) * 24 + gr;
          const edge = Math.min(1, 0.82 + (mv - 0.5) * 2);
          r = (112 + strata) * edge; gg = (104 + strata) * edge; b = (92 + strata * 0.9) * edge;
        } else {
          const dv = fd[k] * w00 + fd[k + 1] * w10 + fd[k + G] * w01 + fd[k + G + 1] * w11;
          const av = fa[k] * w00 + fa[k + 1] * w10 + fa[k + G] * w01 + fa[k + G + 1] * w11;
          const fv = ff[k] * w00 + ff[k + 1] * w10 + ff[k + G] * w01 + ff[k + G + 1] * w11;
          const nv = fn[k] * w00 + fn[k + 1] * w10 + fn[k + G] * w01 + fn[k + G + 1] * w11;
          const hv = fh[k] * w00 + fh[k + 1] * w10 + fh[k + G] * w01 + fh[k + G + 1] * w11;
          // grass: broad lighter and darker patches, dry meadow and lush regions, blades and speckle
          r = 92 + (n2 - 0.5) * 32; gg = 133 + (n2 - 0.5) * 32; b = 57 + (n2 - 0.5) * 16;
          if (n4 > 0.56) { const q = Math.min(1, (n4 - 0.56) * 3); r += 36 * q; gg += 12 * q; b -= 3 * q; } else if (n4 < 0.4) { const q = Math.min(1, (0.4 - n4) * 2.6); r -= 20 * q; gg -= 8 * q; b -= 5 * q; }
          const s = (hv - 0.5) * 20; r += s; gg += s; b += s * 0.6;
          if (fv > 0.05) { const q = Math.min(1, fv) * 0.62; r += (58 - r) * q; gg += (86 - gg) * q; b += (44 - b) * q; }
          const blades = (nz(gxp * 0.33 + 90, gyp * 1.25 + 33) - 0.5) * 12;
          r += gr + blades * 0.7; gg += gr + blades; b += (gr + blades) * 0.6;
          // patches of bare earth break up the meadow
          const bare = sstep(0.6, 0.76, nz(gxp * 0.041 + 200, gyp * 0.041 + 77) * 0.72 + n1 * 0.28) * (1 - Math.min(1, fv * 2));
          // dirt roads and worn ground, with a trampled fringe
          const dd = dv + nv * 0.62 + bare * 0.3 + (n1 - 0.5) * 0.32;
          const kd = sstep(0.32, 0.6, dd);
          if (kd > 0) {
            const m2 = (n2 - 0.5), peb = n3 > 0.78 ? 14 : n3 < 0.2 ? -12 : 0;
            r += (152 + m2 * 30 + gr + peb - r) * kd; gg += (122 + m2 * 26 + gr + peb - gg) * kd; b += (80 + m2 * 16 + gr * 0.6 + peb * 0.8 - b) * kd;
          }
          const fringe = sstep(0.18, 0.32, dd) * (1 - kd); r += 14 * fringe; gg -= 5 * fringe; b -= 6 * fringe;
          const ks = sstep(0.36, 0.6, av + (n1b - 0.5) * 0.25);
          if (ks > 0) { r += (204 + gr - r) * ks; gg += (188 + gr - gg) * ks; b += (138 + gr * 0.6 - b) * ks; }
          const km = sstep(0.22, 0.5, mv);
          if (km > 0) { r += (118 - r) * km; gg += (110 - gg) * km; b += (96 - b) * km; }
          const kw = sstep(0.2, 0.5, water);
          r *= 1 - 0.18 * kw; gg *= 1 - 0.12 * kw; b *= 1 - 0.05 * kw;
        }
        const o = (py * BR + px) * 4;
        d[o] = r; d[o + 1] = gg; d[o + 2] = b; d[o + 3] = 255;
      }
    }
    this.scratch.getContext('2d')!.putImageData(this.baseImg, 0, 0);
  }

  /** Crisp details on top of the shaded base, in 32 px per tile coordinates. */
  private decor(x: CanvasRenderingContext2D, g: Game, cx: number, cy: number, far: boolean) {
    const terrain = g.map.terrain;
    const x0 = cx * CH, y0 = cy * CH;
    const det = far ? 0 : this.gfx.terrainDetail;
    const T = (wx: number, wy: number) => (wx < 0 || wy < 0 || wx >= W || wy >= H ? T_GRASS : terrain[wy * W + wx]);
    const wet = (t: number) => t === T_WATER || t === T_SHALLOW;
    for (let ty = -1; ty <= CH; ty++) for (let tx = -1; tx <= CH; tx++) {
      const wx = x0 + tx, wy = y0 + ty;
      if (wx < 0 || wy < 0 || wx >= W || wy >= H) continue;
      const t = terrain[wy * W + wx], px = tx * TILE, py = ty * TILE;
      const h1 = hash2(wx, wy, 31), h2 = hash2(wx, wy, 32), h3 = hash2(wx, wy, 33);
      const inside = tx >= 0 && ty >= 0 && tx < CH && ty < CH;
      if (t === T_MOUNTAIN) {
        // crags: big ones deep in the range, boulders along its edge, all lit from the upper left
        const deep = (T(wx - 1, wy) === T_MOUNTAIN ? 1 : 0) + (T(wx + 1, wy) === T_MOUNTAIN ? 1 : 0) + (T(wx, wy - 1) === T_MOUNTAIN ? 1 : 0) + (T(wx, wy + 1) === T_MOUNTAIN ? 1 : 0);
        const n = deep === 4 ? 2 : 1 + (h1 > 0.6 ? 1 : 0);
        for (let q = 0; q < n; q++) {
          const a1 = hash2(wx, wy, 34 + q), a2 = hash2(wx, wy, 37 + q), a3 = hash2(wx, wy, 41 + q);
          const sz = (deep === 4 ? 16 + a1 * a1 * 20 : deep >= 2 ? 10 + a1 * 9 : 6 + a1 * 6) * (q ? 0.66 : 1);
          this.crag(x, px + 6 + a2 * 20, py + 16 + a3 * 14, sz, wx * 131 + wy * 17 + q);
        }
        continue;
      }
      if (!inside) continue;
      if (t === T_BRIDGE) {
        // timber deck with planks across the direction of travel, and rails over the water
        const end = (dx: number, dy: number) => { let ex = wx, ey = wy; for (let q = 0; q < 12 && T(ex, ey) === T_BRIDGE; q++) { ex += dx; ey += dy; } return T(ex, ey); };
        const alongX = !wet(end(-1, 0)) && !wet(end(1, 0));
        x.fillStyle = '#8a6238'; x.fillRect(px, py, TILE, TILE);
        x.fillStyle = 'rgba(0,0,0,0.16)';
        if (alongX) for (let k2 = 0; k2 < 6; k2++) x.fillRect(px + k2 * 5.4 + 4.6, py, 0.9, TILE); else for (let k2 = 0; k2 < 6; k2++) x.fillRect(px, py + k2 * 5.4 + 4.6, TILE, 0.9);
        x.fillStyle = 'rgba(255,255,255,0.07)'; x.fillRect(px + (h1 * 4 | 0) * 5.4, py, 5, TILE * (alongX ? 1 : 0));
        x.fillStyle = '#5a3f24';
        if (wet(T(wx, wy - 1))) { x.fillRect(px, py, TILE, 3); x.fillStyle = '#6b4a2b'; for (let k2 = 0; k2 < 3; k2++) x.fillRect(px + 3 + k2 * 11, py - 5, 2.4, 7); x.fillRect(px, py - 5, TILE, 1.8); }
        x.fillStyle = '#5a3f24';
        if (wet(T(wx, wy + 1))) { x.fillRect(px, py + TILE - 3, TILE, 3); x.fillStyle = '#6b4a2b'; for (let k2 = 0; k2 < 3; k2++) x.fillRect(px + 3 + k2 * 11, py + TILE - 8, 2.4, 7); x.fillRect(px, py + TILE - 8, TILE, 1.8); }
        x.fillStyle = '#5a3f24';
        if (wet(T(wx - 1, wy))) x.fillRect(px, py, 3, TILE);
        if (wet(T(wx + 1, wy))) x.fillRect(px + TILE - 3, py, 3, TILE);
        continue;
      }
      if (t === T_SHALLOW) {
        // stepping stones in the ford
        for (let k2 = 0; k2 < 2; k2++) { const sx = px + 5 + hash2(wx, wy, 40 + k2) * 22, sy = py + 6 + hash2(wx, wy, 44 + k2) * 20; x.fillStyle = 'rgba(40,60,70,0.3)'; x.beginPath(); x.ellipse(sx + 1, sy + 1.4, 4.2, 2.6, 0, 0, 6.3); x.fill(); x.fillStyle = '#8f9590'; x.beginPath(); x.ellipse(sx, sy, 4, 2.6, h1, 0, 6.3); x.fill(); x.fillStyle = 'rgba(255,255,255,0.25)'; x.beginPath(); x.ellipse(sx - 1, sy - 0.8, 1.8, 0.9, h1, 0, 6.3); x.fill(); }
        continue;
      }
      if (det <= 0) continue;
      const near = (tt: number) => T(wx - 1, wy) === tt || T(wx + 1, wy) === tt || T(wx, wy - 1) === tt || T(wx, wy + 1) === tt;
      if (t === T_GRASS) {
        const n = det === 2 ? 3 : 1;
        // tufts
        for (let k2 = 0; k2 < n; k2++) {
          const gx = px + 3 + hash2(wx, wy, 50 + k2) * 26, gy = py + 5 + hash2(wx, wy, 60 + k2) * 24;
          x.strokeStyle = hash2(wx, wy, 70 + k2) > 0.5 ? 'rgba(46,96,34,0.55)' : 'rgba(126,170,74,0.5)'; x.lineWidth = 0.9;
          x.beginPath(); x.moveTo(gx - 1.6, gy); x.lineTo(gx - 2.2, gy - 3); x.moveTo(gx, gy); x.lineTo(gx, gy - 3.8); x.moveTo(gx + 1.6, gy); x.lineTo(gx + 2.4, gy - 2.8); x.stroke();
        }
        // flowers grow in drifts, not evenly
        const drift = nz(wx * 0.19 + 11, wy * 0.19 + 5);
        if (drift > 0.7 && h1 < 0.75) {
          const col = ['#f4f1e4', '#f0d04a', '#c98ad8', '#e8705a'][(nz(wx * 0.05, wy * 0.05) * 4) | 0] ?? '#f4f1e4';
          for (let k2 = 0; k2 < (det === 2 ? 4 : 2); k2++) { const fx2 = px + 3 + hash2(wx, wy, 80 + k2) * 26, fy2 = py + 4 + hash2(wx, wy, 84 + k2) * 24; x.fillStyle = 'rgba(40,90,30,0.5)'; x.fillRect(fx2 - 0.3, fy2, 0.7, 2.4); x.fillStyle = col; x.beginPath(); x.arc(fx2, fy2, 1.25, 0, 6.3); x.fill(); x.fillStyle = 'rgba(255,255,255,0.5)'; x.fillRect(fx2 - 0.4, fy2 - 0.5, 0.7, 0.7); }
        }
        // now and then a low shrub, or a clump of darker sward
        if (det === 2 && h3 > 0.955) { const bx2 = px + 8 + h1 * 16, by2 = py + 12 + h2 * 14; x.fillStyle = 'rgba(0,0,0,0.2)'; x.beginPath(); x.ellipse(bx2 + 2, by2 + 2.6, 6, 2.4, 0, 0, 6.3); x.fill(); for (const [ox2, oy2, rr, cc] of [[0, 0, 4.6, '#3c7a32'], [-3.6, 1.2, 3.2, '#356e2e'], [3.6, 1, 3.4, '#356e2e'], [-1, -2.2, 3, '#4f9440'], [2, -1.6, 2.2, '#63a84c']] as [number, number, number, string][]) { x.fillStyle = cc; x.beginPath(); x.arc(bx2 + ox2, by2 + oy2, rr, 0, 6.3); x.fill(); } }
        else if (h3 < 0.1) { x.fillStyle = 'rgba(40,84,34,0.22)'; x.beginPath(); x.ellipse(px + 6 + h1 * 20, py + 8 + h2 * 16, 5 + h1 * 4, 2.6 + h2 * 2, h3 * 30, 0, 6.3); x.fill(); }
        // the odd stone
        if (h2 < 0.035) { const rx = px + 8 + h3 * 16, ry = py + 10 + h1 * 14, rs = 2.4 + h3 * 2.6; x.fillStyle = 'rgba(0,0,0,0.22)'; x.beginPath(); x.ellipse(rx + 1.4, ry + 1.2, rs * 1.1, rs * 0.55, 0, 0, 6.3); x.fill(); x.fillStyle = '#8e8f8c'; x.beginPath(); x.moveTo(rx - rs, ry + rs * 0.5); x.lineTo(rx - rs * 0.6, ry - rs * 0.6); x.lineTo(rx + rs * 0.3, ry - rs * 0.8); x.lineTo(rx + rs, ry + rs * 0.5); x.closePath(); x.fill(); x.fillStyle = 'rgba(255,255,255,0.28)'; x.beginPath(); x.moveTo(rx - rs * 0.6, ry - rs * 0.6); x.lineTo(rx + rs * 0.3, ry - rs * 0.8); x.lineTo(rx - rs * 0.1, ry); x.closePath(); x.fill(); }
      } else if (t === T_DIRT) {
        for (let k2 = 0; k2 < (det === 2 ? 2 : 1); k2++) { x.fillStyle = hash2(wx, wy, 90 + k2) > 0.5 ? 'rgba(90,70,40,0.4)' : 'rgba(200,180,140,0.35)'; x.beginPath(); x.ellipse(px + 3 + hash2(wx, wy, 94 + k2) * 26, py + 3 + hash2(wx, wy, 98 + k2) * 26, 1.6, 1, h1 * 3, 0, 6.3); x.fill(); }
        if (det === 2 && h3 < 0.12) { x.strokeStyle = 'rgba(90,70,40,0.22)'; x.lineWidth = 1.2; x.beginPath(); x.moveTo(px + h1 * 8, py + 8 + h2 * 16); x.quadraticCurveTo(px + 16, py + 6 + h3 * 20, px + 32 - h2 * 8, py + 8 + h1 * 16); x.stroke(); }
      } else if (t === T_SAND) {
        if (near(T_WATER) && h1 < 0.4) {
          // reeds at the water's edge
          const rx = px + 6 + h2 * 20, ry = py + 12 + h3 * 14;
          for (let k2 = 0; k2 < 4; k2++) { const ox = (k2 - 1.5) * 2.2; x.strokeStyle = k2 % 2 ? '#4f7a3a' : '#6a9448'; x.lineWidth = 1; x.beginPath(); x.moveTo(rx + ox, ry); x.quadraticCurveTo(rx + ox + (k2 - 1.5), ry - 6, rx + ox + (k2 - 1.5) * 1.6, ry - 10 - (k2 % 2) * 2); x.stroke(); if (k2 % 2) { x.fillStyle = '#6b4a2b'; x.fillRect(rx + ox + (k2 - 1.5) * 1.6 - 0.7, ry - 13, 1.5, 3.4); } }
        } else if (h2 < 0.2) { x.fillStyle = 'rgba(150,135,95,0.5)'; x.beginPath(); x.ellipse(px + 6 + h3 * 20, py + 6 + h1 * 20, 1.8, 1.1, 0, 0, 6.3); x.fill(); }
      }
    }
  }

  /** One rock outcrop: an irregular faceted boulder with a lit face, a shaded face and a shadow. */
  private crag(x: CanvasRenderingContext2D, cx: number, by: number, sz: number, seed: number) {
    const h = (k: number) => hash2(seed, k, 77);
    const tall = sz * (0.95 + h(1) * 0.5), w = sz * (0.9 + h(2) * 0.3);
    const px = cx + (h(3) - 0.5) * w * 0.5, py = by - tall; // the peak
    // outline, clockwise from the left foot
    const L = [cx - w, by - tall * 0.08], LS = [cx - w * (0.72 + h(4) * 0.16), by - tall * (0.42 + h(5) * 0.2)], RS = [cx + w * (0.62 + h(6) * 0.2), by - tall * (0.36 + h(7) * 0.2)], R = [cx + w, by - tall * 0.04];
    const KN = [px + w * (0.18 + h(8) * 0.2), py + tall * (0.1 + h(9) * 0.12)]; // a shoulder beside the peak
    const mid = [cx + (h(10) - 0.5) * w * 0.3, by + sz * 0.12];
    x.fillStyle = 'rgba(0,0,0,0.26)'; x.beginPath(); x.ellipse(cx + w * 0.35, by + sz * 0.06, w * 1.15, sz * 0.24, 0, 0, 6.3); x.fill();
    const face = (pts: number[][], col: string) => { x.fillStyle = col; x.beginPath(); x.moveTo(pts[0][0], pts[0][1]); for (let i = 1; i < pts.length; i++) x.lineTo(pts[i][0], pts[i][1]); x.closePath(); x.fill(); };
    const tone = h(11);
    const base = tone > 0.5 ? [148, 140, 126] : [136, 132, 124];
    const c = (f: number) => `rgb(${Math.round(base[0] * f)},${Math.round(base[1] * f)},${Math.round(base[2] * f)})`;
    face([L, LS, [px, py], KN, RS, R, mid], c(0.86));
    face([L, LS, [px, py], [cx - w * 0.12, by - tall * 0.3], [cx - w * 0.3, by + sz * 0.06]], c(1.12)); // lit face
    face([[px, py], KN, RS, R, mid, [cx - w * 0.12, by - tall * 0.3]], c(0.62)); // shaded face
    face([[px, py], KN, [cx + w * 0.2, by - tall * 0.34], [cx - w * 0.12, by - tall * 0.3]], c(0.78));
    face([LS, [px, py], [px - w * 0.06, py + tall * 0.2], [cx - w * 0.5, by - tall * 0.3]], c(1.3)); // the brightest plane, under the peak
    x.strokeStyle = 'rgba(40,34,28,0.4)'; x.lineWidth = 0.8;
    x.beginPath(); x.moveTo(px, py); x.lineTo(cx - w * 0.12, by - tall * 0.3); x.lineTo(mid[0] - w * 0.1, by + sz * 0.02); x.stroke();
    if (sz > 11) { x.beginPath(); x.moveTo(cx + w * 0.2, by - tall * 0.34); x.lineTo(cx + w * 0.46, by - tall * 0.08); x.moveTo(cx - w * 0.5, by - tall * 0.3); x.lineTo(cx - w * 0.62, by - tall * 0.06); x.stroke(); }
    // grass and scree at the foot
    x.fillStyle = 'rgba(78,112,52,0.75)'; for (let i = 0; i < 4; i++) { const gx = cx - w + h(20 + i) * w * 2, gy = by + sz * 0.02 + h(30 + i) * sz * 0.12; x.fillRect(gx, gy - 2.4, 1, 2.6); x.fillRect(gx + 1.4, gy - 1.8, 1, 2); }
    x.fillStyle = c(0.9); for (let i = 0; i < 3; i++) { x.beginPath(); x.ellipse(cx - w * 1.1 + h(40 + i) * w * 2.4, by + sz * 0.1 + h(50 + i) * 3, 1.3 + h(60 + i) * 1.4, 0.9 + h(61 + i), 0, 0, 6.3); x.fill(); }
  }

  private chunkSig(g: Game, now: number) {
    // which buildings stand in each chunk: a change means the worn ground must be repainted
    if (now - this.bsigAt < 0.5) return;
    this.bsigAt = now;
    this.bsig.fill(0);
    for (const b of g.s.buildings) {
      if (BUILDINGS[b.type].wall || BUILDINGS[b.type].walkable) continue;
      const cx0 = Math.max(0, ((b.x - 2) / CH) | 0), cx1 = Math.min(CHN - 1, ((b.x + b.w + 1) / CH) | 0), cy0 = Math.max(0, ((b.y - 2) / CH) | 0), cy1 = Math.min(CHN - 1, ((b.y + b.h + 1) / CH) | 0);
      for (let cy = cy0; cy <= cy1; cy++) for (let cx = cx0; cx <= cx1; cx++) this.bsig[cy * CHN + cx] = (this.bsig[cy * CHN + cx] + b.id * 31 + b.x * 7 + b.y) | 0;
    }
  }

  /** Cached chunk for the wanted level of detail, or null when there is no time left to paint it this frame. */
  private chunk(g: Game, cx: number, cy: number, far: boolean, deadline: number): HTMLCanvasElement | null {
    const key = cy * CHN + cx, cache = far ? this.far : this.near, cap = far ? 150 : 84;
    let e = cache.get(key);
    const stale = !!e && (e.sig !== this.bsig[key] || (far && this.farDirty.has(key)));
    if (e && !stale) { e.used = this.frame; return e.c; }
    if (performance.now() > deadline) { if (e) e.used = this.frame; return e ? e.c : null; }
    if (!e) {
      let c: HTMLCanvasElement | null = null;
      if (cache.size >= cap) {
        let old = -1, oldUsed = Infinity;
        for (const [k, v] of cache) if (v.used < oldUsed) { oldUsed = v.used; old = k; }
        c = cache.get(old)!.c; cache.delete(old);
      }
      if (!c) { c = document.createElement('canvas'); c.width = c.height = far ? BR : CH * TILE; }
      e = { c, used: this.frame, sig: 0 };
      cache.set(key, e);
    }
    this.genBase(g, cx, cy);
    const x = e.c.getContext('2d')!;
    x.setTransform(1, 0, 0, 1, 0, 0);
    x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
    x.drawImage(this.scratch, 0, 0, e.c.width, e.c.height);
    if (far) x.scale(0.5, 0.5);
    this.decor(x, g, cx, cy, far);
    if (far) {
      // zoomed out, trees are part of the picture (including the row beyond each edge so crowns are not cut)
      const s = g.s;
      for (let ty = -1; ty <= CH + 2; ty++) for (let tx = -2; tx <= CH; tx++) {
        const wx = cx * CH + tx, wy = cy * CH + ty;
        if (wx < 0 || wy < 0 || wx >= W || wy >= H) continue;
        const k = s.treeKind[wy * W + wx];
        if (k === 1) { const L = treeLook(wx, wy); x.drawImage(treeSprite(L.v, 0, this.gfx.shadows), tx * TILE + 16 + L.ox - TREE_FOOT.x * L.s, ty * TILE + 26 + L.oy - TREE_FOOT.y * L.s, TREE_W * L.s, TREE_H * L.s); }
        else if (k) x.drawImage(groundPlant(k, this.gfx.shadows), tx * TILE, ty * TILE, TILE, TILE);
      }
      this.farDirty.delete(key);
    }
    e.sig = this.bsig[key];
    e.used = this.frame;
    return e.c;
  }

  // ------------------------------------------------------------------ fog of war
  private updateFog(g: Game) {
    if (this.fogVer === g.fogVersion) return;
    this.fogVer = g.fogVersion;
    const vis = g.visible, exp = g.s.explored;
    const a = this.fogA, t = this.fogB;
    const UNSEEN = 1, SHROUD = 0.44;
    if (!this.gfx.fogSmooth) { for (let i = 0; i < N; i++) a[i] = vis[i] ? 0 : exp[i] ? SHROUD : UNSEEN; }
    else {
      // push the edge one tile outwards first so that nothing currently visible is dimmed, then soften it
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const i = y * W + x;
        let v = vis[i], e = exp[i];
        if (!v || !e) {
          const x0 = x > 0 ? -1 : 0, x1 = x < W - 1 ? 1 : 0, y0 = y > 0 ? -1 : 0, y1 = y < H - 1 ? 1 : 0;
          for (let dy = y0; dy <= y1 && !(v && e); dy++) for (let dx = x0; dx <= x1; dx++) { const j = i + dy * W + dx; if (vis[j]) v = 1; if (exp[j]) e = 1; }
        }
        a[i] = v ? 0 : e ? SHROUD : UNSEEN;
      }
      for (let pass = 0; pass < 3; pass++) {
        for (let y = 0; y < H; y++) { const r = y * W; for (let x = 0; x < W; x++) { const l = x > 0 ? a[r + x - 1] : a[r + x], rr = x < W - 1 ? a[r + x + 1] : a[r + x]; t[r + x] = (l + a[r + x] * 2 + rr) * 0.25; } }
        for (let y = 0; y < H; y++) { const r = y * W; for (let x = 0; x < W; x++) { const u = y > 0 ? t[r + x - W] : t[r + x], d2 = y < H - 1 ? t[r + x + W] : t[r + x]; a[r + x] = (u + t[r + x] * 2 + d2) * 0.25; } }
      }
    }
    const img = this.fogCtx.createImageData(W, H), d = img.data;
    // unexplored land is near-black; land seen before lies under a cool blue-grey veil
    for (let i = 0; i < N; i++) { const q = Math.min(1, Math.max(0, (a[i] - SHROUD) / (UNSEEN - SHROUD))); d[i * 4] = 16 - 10 * q; d[i * 4 + 1] = 22 - 14 * q; d[i * 4 + 2] = 36 - 24 * q; d[i * 4 + 3] = a[i] * 255; }
    this.fogCtx.putImageData(img, 0, 0);
  }

  // ------------------------------------------------------------------ main draw
  /** Milliseconds spent in the last draw call (developer overlay). */
  drawMs = 0;
  draw(g: Game, cam: Camera, alpha: number, o: DrawOpts) {
    const t0 = performance.now();
    this.paint(g, cam, alpha, o);
    this.drawMs = performance.now() - t0;
  }
  private paint(g: Game, cam: Camera, alpha: number, o: DrawOpts) {
    const ctx = this.ctx, gfx = this.gfx;
    this.frame++;
    const now = o.realTime;
    const dt = Math.min(0.1, Math.max(0, now - this.lastT));
    this.lastT = now;
    if (g.dirty.length) { for (const i of g.dirty) { const key = ((((i / W) | 0) / CH) | 0) * CHN + (((i % W) / CH) | 0); this.farDirty.add(key); } g.dirty.length = 0; }
    this.chunkSig(g, now);
    const ts = TILE * cam.zoom, k = ts / TILE;
    const cw = this.vw, chh = this.vh;
    const ox = cw / 2 - cam.x * ts, oy = chh / 2 - cam.y * ts;
    const vx0 = Math.max(0, Math.floor(-ox / ts)), vy0 = Math.max(0, Math.floor(-oy / ts));
    const vx1 = Math.min(W - 1, Math.ceil((cw - ox) / ts)), vy1 = Math.min(H - 1, Math.ceil((chh - oy) / ts));
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = '#07090e'; ctx.fillRect(0, 0, cw, chh);
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'low';
    const farLod = ts < 18;
    // terrain: paint missing chunks within a time budget so scrolling never stalls
    const deadline = performance.now() + (this.fresh ? 400 : 9);
    this.fresh = false;
    const cs = CH * ts;
    const cy1 = (vy1 / CH) | 0, cx1 = (vx1 / CH) | 0;
    for (let cy = (vy0 / CH) | 0; cy <= cy1; cy++) for (let cx = (vx0 / CH) | 0; cx <= cx1; cx++) {
      const c = this.chunk(g, cx, cy, farLod, deadline) ?? (farLod ? this.near : this.far).get(cy * CHN + cx)?.c;
      const dx = Math.floor(ox + cx * cs), dy = Math.floor(oy + cy * cs);
      if (c) ctx.drawImage(c, dx, dy, Math.ceil(cs) + 1, Math.ceil(cs) + 1);
      else { ctx.fillStyle = '#4f7a3c'; ctx.fillRect(dx, dy, Math.ceil(cs) + 1, Math.ceil(cs) + 1); }
    }
    const s = g.s, vis = g.visible, exp = s.explored, terrain = g.map.terrain;
    const sx = (x: number) => ox + x * ts, sy = (y: number) => oy + y * ts;
    const colors = s.players.map((p) => p.color);
    const anim = o.animate ? now : this.lastAnim;
    if (o.animate) this.lastAnim = now;

    // water glints
    if (gfx.envAnim && !farLod) {
      ctx.strokeStyle = 'rgba(255,255,255,0.5)'; ctx.lineWidth = Math.max(1, ts * 0.035);
      for (let ty = vy0; ty <= vy1; ty++) for (let tx = vx0; tx <= vx1; tx++) {
        const i = ty * W + tx, t = terrain[i];
        if ((t !== T_WATER && t !== T_SHALLOW) || !exp[i]) continue;
        const h = hash2(tx, ty, 5);
        if (h > 0.22) continue;
        const ph = (anim * 0.45 + h * 9) % 1;
        ctx.globalAlpha = Math.sin(ph * Math.PI) * 0.4;
        const gx = sx(tx + 0.15 + h * 2.4 + ph * 0.25), gy = sy(ty + 0.3 + hash2(tx, ty, 6) * 0.5);
        ctx.beginPath(); ctx.moveTo(gx, gy); ctx.quadraticCurveTo(gx + ts * 0.16, gy - ts * 0.07, gx + ts * 0.32, gy); ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }

    // stumps and saplings lie flat, so they go down before anything that stands
    if (!farLod) {
      for (let ty = vy0; ty <= vy1; ty++) for (let tx = vx0; tx <= vx1; tx++) {
        const i = ty * W + tx, kd = s.treeKind[i];
        if (kd > 1 && exp[i]) ctx.drawImage(groundPlant(kd, gfx.shadows), sx(tx), sy(ty), ts, ts);
      }
    }
    // arrows stuck in the ground where they landed
    for (let i = this.fx.length - 1; i >= 0; i--) {
      const e = this.fx[i];
      if (e.kind !== 'stuck') continue;
      const age = now - e.t;
      if (age > 1.6) { this.fx.splice(i, 1); continue; }
      if (e.x < vx0 - 1 || e.x > vx1 + 1 || e.y < vy0 - 1 || e.y > vy1 + 1 || !vis[(e.y | 0) * W + (e.x | 0)]) continue;
      const gx = sx(e.x), gy = sy(e.y), c = Math.cos(e.a ?? 0), len = ts * 0.3;
      const ex = gx - c * len * 0.75, ey = gy - len * 0.62; // the shaft leans back the way it came
      ctx.globalAlpha = Math.min(1, (1.6 - age) * 2.5);
      ctx.strokeStyle = e.rank === 1 ? '#4a3826' : '#cdbb94'; ctx.lineWidth = Math.max(1, ts * 0.04);
      ctx.beginPath(); ctx.moveTo(gx, gy); ctx.lineTo(ex, ey); ctx.stroke();
      ctx.strokeStyle = '#f3ead8'; ctx.lineWidth = Math.max(1, ts * 0.06);
      ctx.beginPath(); ctx.moveTo(ex + (gx - ex) * 0.22, ey + (gy - ey) * 0.22); ctx.lineTo(ex, ey); ctx.stroke();
      ctx.globalAlpha = 1;
    }
    // the fallen
    for (let i = this.fx.length - 1; i >= 0; i--) {
      const e = this.fx[i];
      if (e.kind !== 'death') continue;
      const age = now - e.t;
      if (age > 6) { this.fx.splice(i, 1); continue; }
      if (!e.utype || UNITS[e.utype].cls === 'animal' || e.x < vx0 - 2 || e.x > vx1 + 2 || e.y < vy0 - 2 || e.y > vy1 + 2 || !vis[(e.y | 0) * W + (e.x | 0)]) continue;
      const x = sx(e.x), y = sy(e.y), left = e.face !== undefined && e.face < 0;
      ctx.globalAlpha = Math.min(1, (6 - age) / 2.5);
      // a short fall (hit, knees go, topple, hit the ground), then he lies still and fades
      const df = gfx.unitAnim === 0 ? 4 : age < 0.09 ? 0 : age < 0.2 ? 1 : age < 0.32 ? 2 : age < 0.44 ? 3 : 4;
      if (UNITS[e.utype].cls !== 'siege' && age > 0.3) { const bx = x + (left ? 1 : -1) * ts * 0.12; ctx.fillStyle = 'rgba(110,24,24,0.5)'; ctx.beginPath(); ctx.ellipse(bx, y, ts * Math.min(0.42, 0.12 + (age - 0.3) * 0.3), ts * 0.13, 0, 0, 6.3); ctx.fill(); }
      this.blitUnit(unitStrip(e.utype, e.color ?? '#888888', e.rank ?? 0, 'death', '', false), e.utype, df, x, y, k, left);
      ctx.globalAlpha = 1;
    }

    // resource nodes
    for (const n of s.nodes) {
      if (n.x < vx0 - 1 || n.x > vx1 + 1 || n.y < vy0 - 1 || n.y > vy1 + 1 || !exp[n.y * W + n.x]) continue;
      ctx.drawImage(nodeSprite(n.type, (n.x * 7 + n.y * 3) % 3, n.type === 'berries' && (n.amount <= 0 || n.regrowAt > 0)), sx(n.x), sy(n.y) - ts * 0.06, ts, ts * (34 / 32));
    }

    // buildings and units, sorted by their base line; up close, trees are woven in row by row
    const list: { y: number; u?: Unit; b?: Building }[] = [];
    for (const b of s.buildings) {
      if (b.x + b.w < vx0 - 1 || b.x > vx1 + 1 || b.y + b.h < vy0 - 2 || b.y > vy1 + 3) continue;
      if (b.owner !== 0 && !(b.seen & 1)) continue;
      list.push({ y: BUILDINGS[b.type].walkable ? -1 : b.y + b.h - 0.01, b });
    }
    for (const u of s.units) {
      if (u.inside || u.dead || u.x < vx0 - 1 || u.x > vx1 + 1 || u.y < vy0 - 1 || u.y > vy1 + 2) continue;
      if (u.owner !== 0 && !vis[(u.y | 0) * W + (u.x | 0)]) continue;
      list.push({ y: u.py + (u.y - u.py) * alpha, u });
    }
    list.sort((a, b) => a.y - b.y);
    this.drawn = list.length;
    // cast shadows go down first, so a building's shadow lies on the ground and never on its neighbour
    if (gfx.shadows && ts >= 13) {
      ctx.globalAlpha = 0.3;
      for (const e of list) {
        const b = e.b;
        if (!b || b.progress < 1) continue;
        const cfg = BUILDINGS[b.type];
        if (cfg.wall || cfg.walkable) continue;
        ctx.drawImage(buildingShadow(b.type, s.players[b.owner].civ), sx(b.x), sy(b.y) - BTOP * k, (b.w * TILE + SHADOW_PAD) * k, (b.h * TILE + BTOP) * k);
      }
      ctx.globalAlpha = 1;
    }
    let li = 0;
    const flush = (limit: number) => { while (li < list.length && list[li].y < limit) { const e = list[li++]; if (e.b) this.drawBuilding(g, e.b, o, sx, sy, ts, anim, colors); else this.drawUnit(g, e.u!, e.y, o, sx, sy, ts, alpha, anim, colors); } };
    if (!farLod) {
      const tx0 = Math.max(0, vx0 - 2), tx1 = Math.min(W - 1, vx1 + 1), ty1 = Math.min(H - 1, vy1 + 3);
      const sway = gfx.envAnim;
      for (let ty = Math.max(0, vy0 - 1); ty <= ty1; ty++) {
        flush(ty + 0.8);
        const row = ty * W;
        for (let tx = tx0; tx <= tx1; tx++) {
          const i = row + tx;
          if (s.treeKind[i] !== 1 || !exp[i]) continue;
          const L = treeLook(tx, ty);
          const sw = sway ? [-1, 0, 1, 0][Math.floor(anim * 1.15 + tx * 0.37 + ty * 0.23) & 3] : 0;
          ctx.drawImage(treeSprite(L.v, sw, gfx.shadows), sx(tx + 0.5) + (L.ox - TREE_FOOT.x * L.s) * k, sy(ty + 0.8) + (L.oy - TREE_FOOT.y * L.s) * k, TREE_W * L.s * k, TREE_H * L.s * k);
        }
      }
    }
    flush(1e9);

    // projectiles; an arrow that was in flight last frame and is gone now has landed
    const gen = ++this.flyGen;
    if (gfx.particles) {
      for (const p of s.projectiles) {
        if (p.kind === 'rock') continue;
        const f = this.flying.get(p);
        if (f) { f.gen = gen; f.x = p.tx; f.y = p.ty; f.a = Math.atan2(p.ty - p.y, p.tx - p.x); } else this.flying.set(p, { gen, x: p.tx, y: p.ty, a: Math.atan2(p.ty - p.y, p.tx - p.x) });
      }
      for (const [p, f] of this.flying) {
        if (f.gen === gen) continue;
        this.flying.delete(p);
        // it lands at the target's feet: scatter it a little so the shafts do not hide under him
        const j = (p.srcId * 7 + Math.round(f.x * 13)) % 11;
        if (this.fx.length < 380) this.fx.push({ kind: 'stuck', x: f.x + (j - 5) * 0.05 - Math.cos(f.a) * 0.25, y: f.y + 0.18 + (j % 3) * 0.06, t: now, a: f.a, rank: p.kind === 'bolt' ? 1 : 0 });
      }
    } else if (this.flying.size) this.flying.clear();
    for (const p of s.projectiles) {
      const x = p.px + (p.x - p.px) * alpha, y = p.py + (p.y - p.py) * alpha;
      if (x < vx0 || x > vx1 || y < vy0 || y > vy1 || !vis[(y | 0) * W + (x | 0)]) continue;
      const total = Math.hypot(p.tx - x, p.ty - y);
      const arc = p.kind === 'rock' ? Math.sin(Math.min(1, total / 8) * Math.PI) * 1.6 : Math.min(0.5, total * 0.08);
      const px = sx(x), py = sy(y - arc);
      if (gfx.shadows) { ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.beginPath(); ctx.ellipse(sx(x), sy(y), ts * (p.kind === 'rock' ? 0.16 : 0.1), ts * 0.05, 0, 0, 6.3); ctx.fill(); }
      if (p.kind === 'rock') { ctx.fillStyle = '#4a4642'; ctx.beginPath(); ctx.arc(px, py, ts * 0.16, 0, 6.3); ctx.fill(); ctx.fillStyle = 'rgba(255,255,255,0.25)'; ctx.beginPath(); ctx.arc(px - ts * 0.05, py - ts * 0.05, ts * 0.06, 0, 6.3); ctx.fill(); }
      else {
        const a = Math.atan2(p.ty - y - (arc > 0.1 ? 0.15 : 0), p.tx - x), c = Math.cos(a), sn = Math.sin(a), len = ts * (p.kind === 'bolt' ? 0.26 : 0.36);
        ctx.strokeStyle = p.kind === 'bolt' ? '#4a3826' : '#d8c9a8'; ctx.lineWidth = Math.max(1, ts * 0.045); ctx.beginPath(); ctx.moveTo(px - c * len, py - sn * len); ctx.lineTo(px, py); ctx.stroke();
        ctx.fillStyle = '#c9ced4'; ctx.beginPath(); ctx.moveTo(px + c * ts * 0.08, py + sn * ts * 0.08); ctx.lineTo(px - sn * ts * 0.04, py + c * ts * 0.04); ctx.lineTo(px + sn * ts * 0.04, py - c * ts * 0.04); ctx.fill();
        ctx.strokeStyle = '#f3ead8'; ctx.lineWidth = Math.max(1, ts * 0.06); ctx.beginPath(); ctx.moveTo(px - c * len, py - sn * len); ctx.lineTo(px - c * len * 0.72, py - sn * len * 0.72); ctx.stroke();
      }
    }

    // particles (dust, debris, sparks)
    if (this.parts.length) {
      for (let i = this.parts.length - 1; i >= 0; i--) {
        const p = this.parts[i];
        p.life += dt;
        if (p.life >= p.max) { this.parts[i] = this.parts[this.parts.length - 1]; this.parts.pop(); continue; }
        p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; p.vz -= p.grav * dt;
        if (p.z < 0) { p.z = 0; p.vz *= -0.3; p.vx *= 0.5; p.vy *= 0.5; }
        if (p.x < vx0 || p.x > vx1 || p.y < vy0 || p.y > vy1 + 1) continue;
        ctx.globalAlpha = Math.min(1, (1 - p.life / p.max) * 1.6);
        ctx.fillStyle = p.color;
        const r = Math.max(1, p.size * ts);
        if (p.puff) { ctx.beginPath(); ctx.arc(sx(p.x), sy(p.y - p.z), r * (0.6 + p.life / p.max), 0, 6.3); ctx.fill(); } // soft dust that spreads as it fades
        else ctx.fillRect(sx(p.x) - r / 2, sy(p.y - p.z) - r / 2, r, r);
      }
      ctx.globalAlpha = 1;
    }

    // effects
    for (let i = this.fx.length - 1; i >= 0; i--) {
      const e = this.fx[i], age = now - e.t;
      if (e.kind === 'death' || e.kind === 'stuck') continue;
      const life = e.kind === 'promo' ? 2.2 : 0.9;
      if (age > life) { this.fx.splice(i, 1); continue; }
      if (e.x < vx0 - 2 || e.x > vx1 + 2 || e.y < vy0 - 2 || e.y > vy1 + 2 || !vis[(e.y | 0) * W + (e.x | 0)]) continue;
      const p = age / life, x = sx(e.x), y = sy(e.y);
      ctx.globalAlpha = 1 - p;
      if (e.kind === 'promo') {
        const col = RANK_COLORS[e.rank ?? 1];
        if (gfx.vetFx) {
          // a column of light and a ring spreading out along the ground
          const gr = ctx.createLinearGradient(x, y, x, y - ts * 3); gr.addColorStop(0, col); gr.addColorStop(1, 'rgba(255,255,255,0)');
          ctx.fillStyle = gr; ctx.globalAlpha = (1 - p) * 0.5; ctx.fillRect(x - ts * 0.28, y - ts * 3, ts * 0.56, ts * 3);
          ctx.globalAlpha = 1 - p; ctx.strokeStyle = col; ctx.lineWidth = 3; ctx.beginPath(); ctx.ellipse(x, y, ts * (0.4 + p * 1.6), ts * (0.2 + p * 0.8), 0, 0, 6.3); ctx.stroke();
        }
        ctx.fillStyle = col; ctx.font = `bold ${Math.max(11, Math.round(ts * 0.42))}px Georgia, serif`; ctx.textAlign = 'center';
        ctx.strokeStyle = '#000'; ctx.lineWidth = 3; ctx.strokeText(RANK_NAMES[e.rank ?? 1].toUpperCase() + '!', x, y - ts * (1.6 + p * 1.2)); ctx.fillText(RANK_NAMES[e.rank ?? 1].toUpperCase() + '!', x, y - ts * (1.6 + p * 1.2));
      } else {
        // a puff of dust
        ctx.fillStyle = e.kind === 'rubble' ? '#8a7f70' : '#b8a888';
        for (let q = 0; q < 6; q++) { const a = q * 1.05 + e.x; ctx.beginPath(); ctx.arc(x + Math.cos(a) * ts * p * (e.kind === 'rubble' ? 1.7 : 0.9), y + Math.sin(a) * ts * p * 0.6 - p * ts * 0.5, ts * (0.16 + p * 0.26), 0, 6.3); ctx.fill(); }
      }
      ctx.globalAlpha = 1;
    }

    // slow cloud shadows drifting across the land (part of the environmental animations)
    if (gfx.envAnim) {
      const blob = this.cloudBlob();
      for (let i = 0; i < 9; i++) {
        const span = W + 90, size = 30 + hash2(i, 3, 91) * 26;
        const wx = ((hash2(i, 1, 91) * span + anim * (0.5 + hash2(i, 2, 91) * 0.4)) % span) - 45, wy = hash2(i, 4, 91) * H + Math.sin(anim * 0.03 + i) * 6;
        if (wx + size < vx0 || wx - size > vx1 || wy + size * 0.6 < vy0 || wy - size * 0.6 > vy1) continue;
        ctx.drawImage(blob, sx(wx - size), sy(wy - size * 0.6), size * 2 * ts, size * 1.2 * ts);
      }
    }

    // fog of war (one texel per tile, softened, and smoothed again when scaled up)
    if (s.settings.fog && !s.settings.dev.revealed) { this.updateFog(g); ctx.drawImage(this.fog, ox, oy, W * ts, H * ts); }

    // ---- overlays: protected areas, posts, rally points, order markers, ghosts, selection box ----
    for (const a of o.areas) {
      ctx.strokeStyle = 'rgba(120,190,255,0.85)'; ctx.fillStyle = 'rgba(120,190,255,0.07)'; ctx.lineWidth = 2; ctx.setLineDash([8, 6]);
      ctx.beginPath(); ctx.ellipse(sx(a.x), sy(a.y), a.r * ts, a.r * ts, 0, 0, 6.3); ctx.fill(); ctx.stroke(); ctx.setLineDash([]);
    }
    for (const p of o.posts) { ctx.strokeStyle = 'rgba(120,190,255,0.9)'; ctx.lineWidth = 1.5; const x = sx(p.x), y = sy(p.y); ctx.beginPath(); ctx.moveTo(x - 4, y - 4); ctx.lineTo(x + 4, y + 4); ctx.moveTo(x + 4, y - 4); ctx.lineTo(x - 4, y + 4); ctx.stroke(); }
    const banner = (x: number, y: number, col: string) => {
      ctx.strokeStyle = '#3a2c1c'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y - ts * 0.9); ctx.stroke();
      ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(x, y - ts * 0.9); ctx.lineTo(x + ts * 0.5, y - ts * 0.72); ctx.lineTo(x, y - ts * 0.5); ctx.fill();
    };
    for (const r of o.rallies) {
      ctx.strokeStyle = 'rgba(255,255,255,0.5)'; ctx.setLineDash([5, 5]); ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(sx(r.bx), sy(r.by)); ctx.lineTo(sx(r.x), sy(r.y)); ctx.stroke(); ctx.setLineDash([]);
      banner(sx(r.x), sy(r.y), colors[0]);
    }
    if (o.armyRally) { banner(sx(o.armyRally.x), sy(o.armyRally.y), '#ffffff'); ctx.fillStyle = '#ffffff'; ctx.font = 'bold 11px sans-serif'; ctx.textAlign = 'center'; ctx.fillText('Army rally', sx(o.armyRally.x), sy(o.armyRally.y) + 13); }
    for (const m of o.markers) {
      const p = (now - m.t) / 0.6;
      if (p > 1) continue;
      ctx.strokeStyle = m.color; ctx.globalAlpha = 1 - p; ctx.lineWidth = 2; ctx.beginPath(); ctx.ellipse(sx(m.x), sy(m.y), ts * (0.6 - p * 0.4), ts * (0.3 - p * 0.2), 0, 0, 6.3); ctx.stroke(); ctx.globalAlpha = 1;
    }
    for (const gh of o.ghost) {
      const cfg = BUILDINGS[gh.type];
      ctx.globalAlpha = 0.6;
      ctx.drawImage(buildingSprite(gh.type, s.players[0].civ, colors[0]), sx(gh.x), sy(gh.y) - BTOP * k, cfg.w * ts, (cfg.h * TILE + BTOP) * k);
      ctx.globalAlpha = 1;
      ctx.fillStyle = gh.ok ? 'rgba(60,220,80,0.3)' : 'rgba(230,50,40,0.42)'; ctx.fillRect(sx(gh.x), sy(gh.y), cfg.w * ts, cfg.h * ts);
      ctx.strokeStyle = gh.ok ? '#4cff66' : '#ff4a3a'; ctx.lineWidth = 2; ctx.strokeRect(sx(gh.x), sy(gh.y), cfg.w * ts, cfg.h * ts);
    }
    if (o.box) { ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1; ctx.fillStyle = 'rgba(255,255,255,0.08)'; const b = o.box; ctx.fillRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0); ctx.strokeRect(b.x0 + 0.5, b.y0 + 0.5, b.x1 - b.x0, b.y1 - b.y0); }
  }
  private lastAnim = 0;
  private cloud: HTMLCanvasElement | null = null;
  private cloudBlob(): HTMLCanvasElement {
    if (this.cloud) return this.cloud;
    const c = document.createElement('canvas'); c.width = 160; c.height = 96;
    const x = c.getContext('2d')!;
    // a few overlapping soft puffs make one ragged-edged shadow
    for (const [px, py, r] of [[62, 50, 44], [98, 44, 40], [80, 56, 46], [44, 46, 30], [120, 52, 30]]) {
      const g = x.createRadialGradient(px, py, 0, px, py, r);
      g.addColorStop(0, 'rgba(10,16,30,0.1)'); g.addColorStop(0.6, 'rgba(10,16,30,0.06)'); g.addColorStop(1, 'rgba(10,16,30,0)');
      x.fillStyle = g; x.fillRect(0, 0, 160, 96);
    }
    this.cloud = c;
    return c;
  }

  // ------------------------------------------------------------------ buildings
  /** Which way a wall segment runs, from its neighbours: 'h' east-west, 'v' north-south, 'x' corner or junction. */
  private wallVariant(g: Game, b: Building): string {
    const at = (tx: number, ty: number) => {
      if (tx < 0 || ty < 0 || tx >= W || ty >= H) return false;
      const id = g.tileB[ty * W + tx];
      const nb = id ? g.buildings.get(id) : undefined;
      return !!nb && !!BUILDINGS[nb.type].wall;
    };
    const hz = at(b.x - 1, b.y) || at(b.x + 1, b.y), vt = at(b.x, b.y - 1) || at(b.x, b.y + 1);
    return vt && hz ? 'x' : vt ? 'v' : 'h';
  }
  private drawBuilding(g: Game, b: Building, o: DrawOpts, sx: (x: number) => number, sy: (y: number) => number, ts: number, now: number, colors: string[]) {
    const ctx = this.ctx, gfx = this.gfx, k = ts / TILE;
    const cfg = BUILDINGS[b.type], civ = g.s.players[b.owner].civ, color = colors[b.owner];
    const dx = sx(b.x), dy = sy(b.y) - BTOP * k, dw = b.w * ts, dh = (b.h * TILE + BTOP) * k;
    const small = ts < 13;
    if (b.progress < 1) {
      // the building goes up in visible stages
      const stage = b.progress < 0.25 ? 0 : b.progress < 0.62 ? 1 : 2;
      ctx.drawImage(constructionSprite(b.type, civ, color, stage), dx, dy, dw, dh);
      bar(ctx, dx + dw * 0.1, sy(b.y + b.h) - 6, dw * 0.8, 4, b.progress, '#e8c04a');
    } else {
      const f = b.hp / buildingMaxHp(g, b);
      const dmg = cfg.wall ? (f < 0.4 ? 1 : 0) : f < 0.33 ? 2 : f < 0.66 ? 1 : 0;
      ctx.drawImage(buildingSprite(b.type, civ, color, dmg, cfg.wall && !cfg.gate ? this.wallVariant(g, b) : ''), dx, dy, dw, dh);
      if (b.type === 'farm' && b.food <= 0) { ctx.fillStyle = 'rgba(90,60,30,0.5)'; ctx.fillRect(dx + 2 * k, sy(b.y) + 2 * k, dw - 4 * k, b.h * ts - 4 * k); }
      if (!small && !cfg.wall && !cfg.walkable) {
        const meta = buildingMeta(b.type, civ);
        // windmill sails
        if (meta.mill) {
          const [mx, my, len] = meta.mill, cx = dx + mx * k, cy = dy + my * k, a0 = gfx.envAnim ? now * 0.7 + b.id : 0.5;
          for (let i = 0; i < 4; i++) {
            const a = a0 + (i * Math.PI) / 2, c = Math.cos(a), s2 = Math.sin(a), L = len * k;
            ctx.strokeStyle = '#6b4a2b'; ctx.lineWidth = Math.max(1, 1.6 * k); ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + c * L, cy + s2 * L); ctx.stroke();
            ctx.fillStyle = 'rgba(236,226,200,0.92)'; ctx.beginPath(); ctx.moveTo(cx + c * L * 0.28, cy + s2 * L * 0.28); ctx.lineTo(cx + c * L, cy + s2 * L); ctx.lineTo(cx + c * L - s2 * L * 0.24, cy + s2 * L + c * L * 0.24); ctx.lineTo(cx + c * L * 0.28 - s2 * L * 0.24, cy + s2 * L * 0.28 + c * L * 0.24); ctx.closePath(); ctx.fill();
          }
          ctx.fillStyle = '#4a3524'; ctx.beginPath(); ctx.arc(cx, cy, 2.2 * k, 0, 6.3); ctx.fill();
        }
        // flags flying in the owner's colour
        for (const [fx, fy, size] of meta.flags) {
          const x = dx + fx * k, y = dy + fy * k, ph = size === 2 ? 15 * k : 10 * k, L = (size === 2 ? 12 : 8.5) * k, hgt = (size === 2 ? 7 : 5) * k;
          ctx.strokeStyle = '#3f3024'; ctx.lineWidth = Math.max(1, 1.3 * k); ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y - ph); ctx.stroke();
          const t = gfx.envAnim ? now * 5 + b.id : 1;
          ctx.fillStyle = color; ctx.beginPath(); ctx.moveTo(x, y - ph);
          for (let i = 1; i <= 4; i++) ctx.lineTo(x + (L * i) / 4, y - ph + Math.sin(t + i * 1.2) * 1.1 * k * (i / 4) + hgt * 0.12 * (i / 4));
          for (let i = 4; i >= 1; i--) ctx.lineTo(x + (L * i) / 4, y - ph + hgt + Math.sin(t + i * 1.2 + 0.5) * 1.1 * k * (i / 4) - hgt * 0.12 * (i / 4));
          ctx.lineTo(x, y - ph + hgt); ctx.closePath(); ctx.fill();
          ctx.fillStyle = 'rgba(255,255,255,0.2)'; ctx.fillRect(x, y - ph + hgt * 0.4, L * 0.8, hgt * 0.16);
        }
        // chimney smoke
        if (gfx.envAnim) for (const [mx, my] of meta.smoke) {
          for (let i = 0; i < 4; i++) {
            const p = (now * 0.22 + i / 4 + (b.id % 7) * 0.13) % 1;
            ctx.fillStyle = `rgba(215,212,205,${(1 - p) * 0.3})`;
            ctx.beginPath(); ctx.arc(dx + mx * k + Math.sin(p * 5 + i + b.id) * 3 * k + p * 5 * k, dy + my * k - p * 24 * k, (2.2 + p * 5.5) * k, 0, 6.3); ctx.fill();
          }
        }
        // heavy damage: fire and black smoke
        if (dmg > 0 && gfx.particles) {
          for (let q = 0; q < (dmg === 2 ? 3 : 1); q++) {
            const fx = sx(b.x + 0.5 + ((q * 0.37 + 0.2) % 1) * Math.max(0.2, b.w - 1)), fy = sy(b.y + 0.3 + q * 0.5);
            const fl = 0.75 + 0.25 * Math.sin(now * 14 + q * 2 + b.id);
            for (let i = 0; i < 3; i++) { const p = (now * 0.4 + i / 3 + q * 0.2) % 1; ctx.fillStyle = `rgba(40,36,34,${(1 - p) * 0.4})`; ctx.beginPath(); ctx.arc(fx + p * ts * 0.4, fy - ts * (0.3 + p * 1.3), ts * (0.14 + p * 0.3), 0, 6.3); ctx.fill(); }
            if (dmg === 2 || q === 0) { ctx.fillStyle = '#ff7a1a'; ctx.beginPath(); ctx.ellipse(fx, fy, ts * 0.16 * fl, ts * 0.3 * fl, 0, 0, 6.3); ctx.fill(); ctx.fillStyle = '#ffd34a'; ctx.beginPath(); ctx.ellipse(fx, fy + ts * 0.06, ts * 0.08, ts * 0.16 * fl, 0, 0, 6.3); ctx.fill(); }
          }
        }
      }
      if (b.bell && !small) {
        // the bell is ringing: rings of sound spreading from the tower
        const cx = dx + dw * 0.8, cy = dy + BTOP * k * 0.75;
        ctx.strokeStyle = '#ffe08a'; ctx.lineWidth = Math.max(1.2, 1.6 * k);
        for (let i = 0; i < 3; i++) { const p = (now * 0.9 + i / 3) % 1; ctx.globalAlpha = (1 - p) * 0.85; ctx.beginPath(); ctx.arc(cx, cy, (4 + p * 15) * k, -2.5, -0.6); ctx.stroke(); ctx.beginPath(); ctx.arc(cx, cy, (4 + p * 15) * k, 0.6, 2.5); ctx.stroke(); }
        ctx.globalAlpha = 1;
      }
      const sel = o.selected.has(b.id);
      if (sel || (o.healthBars === 'always' && !cfg.wall) || (o.healthBars !== 'hidden' && f < 1 && g.s.time - b.lastHit < 6)) bar(ctx, dx + dw * 0.1, sy(b.y) - (cfg.wall ? 2 : BTOP * k * 0.5), dw * 0.8, 4, f, f > 0.5 ? '#5fd45f' : f > 0.25 ? '#e8c04a' : '#e04a3a');
      if (!small && b.owner === 0) {
        let bx = dx + dw;
        const badge = (txt: string, bg: string) => { ctx.font = 'bold 11px sans-serif'; const w = Math.max(16, ctx.measureText(txt).width + 8); bx -= w + 2; ctx.fillStyle = bg; ctx.fillRect(bx, sy(b.y + b.h) - 15, w, 14); ctx.fillStyle = '#ffe9a8'; ctx.textAlign = 'center'; ctx.fillText(txt, bx + w / 2, sy(b.y + b.h) - 4); };
        if (b.garrison.length) badge(String(b.garrison.length), 'rgba(0,0,0,0.65)');
        if (b.repeat) badge('↻', 'rgba(20,70,110,0.8)');
        if (b.queue.length && !sel) badge(String(b.queue.length), 'rgba(70,50,20,0.75)');
      }
    }
    if (o.selected.has(b.id)) { ctx.strokeStyle = b.owner === 0 ? '#ffffff' : '#ffd24a'; ctx.lineWidth = 2; ctx.strokeRect(sx(b.x) - 1, sy(b.y) - 1, dw + 2, b.h * ts + 2); }
  }

  // ------------------------------------------------------------------ units
  /** One unit frame from its strip; strips face right and are mirrored here for units facing left. */
  private blitUnit(img: HTMLCanvasElement, type: string, frame: number, x: number, y: number, k: number, left: boolean) {
    const ctx = this.ctx, G = unitGeom(type), cw = G.w * SS, ch = G.h * SS;
    if (!left) { ctx.drawImage(img, frame * cw, 0, cw, ch, x - G.fx * k, y - G.fy * k, G.w * k, G.h * k); return; }
    // mirror about the unit's own x; the world is drawn under a plain (dpr, 0, 0, dpr, 0, 0) transform
    const d = this.dpr;
    ctx.setTransform(-d, 0, 0, d, 2 * x * d, 0);
    ctx.drawImage(img, frame * cw, 0, cw, ch, x - G.fx * k, y - G.fy * k, G.w * k, G.h * k);
    ctx.setTransform(d, 0, 0, d, 0, 0);
  }

  private drawUnit(g: Game, u: Unit, yy: number, o: DrawOpts, sx: (x: number) => number, sy: (y: number) => number, ts: number, alpha: number, now: number, colors: string[]) {
    const ctx = this.ctx, gfx = this.gfx, k = ts / TILE;
    const cfg = UNITS[u.type];
    const x = sx(u.px + (u.x - u.px) * alpha), y = sy(yy);
    const color = u.owner >= 0 ? colors[u.owner] : '#888888';
    const sel = o.selected.has(u.id);
    const r = unitRadius(u.type) * ts;
    const small = ts < 13;
    if (gfx.shadows && !small) ctx.drawImage(shadowBlob(), x - r * 1.35, y - r * 0.66, r * 3.6, r * 1.5);
    if (sel) { ctx.strokeStyle = '#ffffff'; ctx.lineWidth = Math.max(1.2, ts * 0.05); ctx.beginPath(); ctx.ellipse(x, y, r * 1.5, r * 0.8, 0, 0, 6.3); ctx.stroke(); }
    else if (o.hover === u.id) { ctx.strokeStyle = 'rgba(255,255,255,0.5)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.ellipse(x, y, r * 1.5, r * 0.8, 0, 0, 6.3); ctx.stroke(); }
    const ord = u.order;
    if (small) {
      // zoomed far out: simple markers, but ranks stay readable
      ctx.fillStyle = color;
      if (cfg.military) ctx.fillRect(x - ts * 0.3, y - ts * 0.6, ts * 0.6, ts * 0.6); else { ctx.beginPath(); ctx.arc(x, y - ts * 0.3, ts * 0.26, 0, 6.3); ctx.fill(); }
      if (u.rank > 0) { ctx.strokeStyle = RANK_COLORS[u.rank]; ctx.lineWidth = 2; ctx.strokeRect(x - ts * 0.3 - 1, y - ts * 0.6 - 1, ts * 0.6 + 2, ts * 0.6 + 2); }
    } else {
      // ---- choose the strip and frame ----
      let tool = '';
      const working = !!ord && ((ord.t === 'gather' && (ord.phase === 1 || ord.phase === 3)) || ord.t === 'build' || ord.t === 'repair' || ord.t === 'plant');
      if (u.type === 'villager' && ord) {
        if (ord.t === 'gather') tool = ord.kind === 'wood' ? 'hatchet' : ord.kind === 'gold' || ord.kind === 'stone' ? 'pick' : g.buildings.has(ord.node) ? 'hoe' : 'basket';
        else if (ord.t === 'build' || ord.t === 'repair') tool = 'hammer';
        else if (ord.t === 'plant') tool = 'hoe';
        else if (ord.t === 'hunt') tool = 'huntspear';
        if (ord.t === 'gather' && ord.phase === 2) tool = '';
        if (ord.t === 'gather' && ord.phase === 3) tool = 'hatchet'; // cutting a way out of regrown forest
      }
      const full = gfx.unitAnim > 0;
      // timers move in 0.1 s ticks; interpolate them so a swing is smooth between ticks
      const anim = u.anim - alpha * TICK, cd = u.cd - alpha * TICK;
      let strip = 'base', frame = 0;
      const work = working && u.type === 'villager' ? WORK_STRIP[tool] : undefined;
      if (anim > 0) { const p = 1 - anim / 0.35; strip = 'attack'; frame = !full || p < 0.3 ? 2 : p < 0.65 ? 3 : 4; }
      else if (work) {
        strip = work;
        const t = now + u.id * 0.37;
        frame = full ? workFrame(work, t) : (Math.floor(t * 1.6) & 1) * WORK_HIT[work];
      } else if (u.moving) {
        // one stride (eight frames) covers a fixed distance, so feet do not skate
        const cyc = cfg.cls === 'siege' ? 1.6 : cfg.speed / (cfg.cls === 'cavalry' ? 1.9 : cfg.cls === 'animal' ? 1.1 : 0.85);
        const ph = now * cyc + u.id * 0.618;
        frame = full ? WALK0 + (Math.floor(ph * WALKN) % WALKN) : WALK0 + (Math.floor(ph * 2) & 1) * (WALKN / 2);
      } else if (cfg.attack > 0 && cfg.cls !== 'animal' && (u.target || ord?.t === 'attack') && !(u.type === 'villager' && !tool)) {
        // squared up to the enemy: guard, and wind up just before the blow lands
        if (full) { strip = 'attack'; frame = cd > 0 && cd < windupTime(u.type) ? 1 : 0; }
      } else if (full && cfg.cls !== 'animal' && cfg.cls !== 'siege' && (Math.floor(now * 1.3 + u.id * 0.37) & 1)) frame = 1; // standing easy: a slow breath
      const img = unitStrip(u.type, color, u.rank, strip, tool, gfx.vetFx);
      // what the villager carries home
      if (u.carry >= 1 && u.carryKind && ord?.t === 'gather' && ord.phase === 2) { const cs = 12 * k; ctx.drawImage(carrySprite(u.carryKind), x - u.face * 7 * k - cs / 2, y - 24 * k, cs, cs); }
      this.blitUnit(img, u.type, frame, x, y, k, u.face < 0);
      // dust kicked up by cavalry at speed
      if (full && o.animate && gfx.particles && cfg.cls === 'cavalry' && u.moving && ((this.frame + u.id) % 8 === 0) && this.parts.length < 300) {
        const wx = u.px + (u.x - u.px) * alpha - u.face * 0.32, wy = yy - 0.02;
        this.parts.push({ x: wx, y: wy, z: 0.05, vx: -u.face * (0.3 + Math.random() * 0.4), vy: (Math.random() - 0.5) * 0.3, vz: 0.5 + Math.random() * 0.6, life: 0, max: 0.45 + Math.random() * 0.3, color: Math.random() < 0.5 ? 'rgba(184,168,136,0.45)' : 'rgba(150,132,104,0.4)', size: 0.06 + Math.random() * 0.05, grav: 1.5, puff: true });
      }
      // monks at work
      if (cfg.cls === 'monk' && ord?.t === 'heal' && u.anim > 0 && gfx.particles) { ctx.strokeStyle = 'rgba(160,255,150,0.6)'; ctx.lineWidth = 1.5; const p = (now * 1.4 + u.id) % 1; ctx.beginPath(); ctx.ellipse(x, y, ts * (0.3 + p * 0.5), ts * (0.15 + p * 0.25), 0, 0, 6.3); ctx.stroke(); }
    }
    // rank insignia: chevrons above the head with a minimum on-screen size
    if (u.rank > 0) {
      const kk = Math.max(3.6, ts * 0.13), top = y - (small ? ts * 0.75 : ts * (cfg.cls === 'cavalry' ? 1.38 : 1.1)) - kk;
      ctx.strokeStyle = '#1a1a1a'; ctx.lineWidth = Math.max(2.4, kk * 0.7);
      for (let pass = 0; pass < 2; pass++) {
        for (let c = 0; c < u.rank; c++) { ctx.beginPath(); ctx.moveTo(x - kk, top + c * kk * 0.55); ctx.lineTo(x, top - kk * 0.5 + c * kk * 0.55); ctx.lineTo(x + kk, top + c * kk * 0.55); ctx.stroke(); }
        ctx.strokeStyle = RANK_COLORS[u.rank]; ctx.lineWidth = Math.max(1.2, kk * 0.34);
      }
    }
    const st = unitStats(g, u);
    const f = u.hp / st.maxHp;
    const head = small ? ts * 0.9 : ts * (cfg.cls === 'cavalry' ? 1.32 : 1.1);
    if (u.owner >= 0 && (o.healthBars === 'always' || (o.healthBars === 'selected' && sel) || (o.healthBars === 'injured' && (f < 0.999 || sel)))) {
      const bw = Math.max(14, ts * 0.8);
      bar(ctx, x - bw / 2, y - head, bw, 3, f, u.owner === 0 ? (f > 0.5 ? '#5fd45f' : f > 0.25 ? '#e8c04a' : '#e04a3a') : colors[u.owner]);
    }
    if (small) return;
    // healing indicator
    if (g.s.time - u.healT < 0.5) { ctx.fillStyle = '#7dff8a'; ctx.font = `bold ${Math.round(ts * 0.42)}px sans-serif`; ctx.textAlign = 'center'; ctx.fillText('+', x + ts * 0.35, y - ts * 0.7 - ((now * 20 + u.id) % 10) * ts * 0.02); }
    if (u.retreating) { ctx.fillStyle = '#ffffff'; ctx.font = `bold ${Math.round(ts * 0.3)}px sans-serif`; ctx.textAlign = 'center'; ctx.fillText('↩', x - ts * 0.4, y - ts * 0.8); }
    // a small pip marks units an advisor is running (hollow while the player's own order is in force)
    if (o.autoIcons && u.owner === 0 && !u.manual) {
      const A = g.s.auto;
      const role = u.auto || (u.type === 'villager' && A.eco.on && A.eco.manageAll ? 'eco' : '');
      if (role) {
        const px = x + r * 1.25, py = y - 2 * k, pr = Math.max(2.2, 2.6 * k);
        ctx.beginPath(); ctx.arc(px, py, pr, 0, 6.3);
        const col = role === 'eco' ? '#7ddc6a' : role === 'army' ? '#ff7a5a' : '#6ab8ff';
        ctx.lineWidth = 1.2;
        if (u.ovr) { ctx.strokeStyle = col; ctx.stroke(); } else { ctx.fillStyle = col; ctx.fill(); ctx.strokeStyle = 'rgba(0,0,0,0.6)'; ctx.stroke(); }
      }
    }
    if (g.s.time - u.fx < 2 && gfx.vetFx) {
      const p = (g.s.time - u.fx) / 2;
      ctx.strokeStyle = RANK_COLORS[u.rank]; ctx.globalAlpha = 1 - p; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.ellipse(x, y, ts * (0.4 + p * 1.4), ts * (0.2 + p * 0.7), 0, 0, 6.3); ctx.stroke();
      ctx.globalAlpha = 1;
    }
    if (o.showPaths && u.path && sel) {
      ctx.strokeStyle = 'rgba(255,255,0,0.7)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x, y);
      for (let q = u.pi; q < u.path.length; q += 2) ctx.lineTo(sx(u.path[q]), sy(u.path[q + 1]));
      ctx.stroke();
    }
  }

  // ------------------------------------------------------------------ minimap
  drawMinimap(g: Game, cam: Camera, now: number) {
    const m = this.mini, x = m.getContext('2d')!;
    const s = g.s;
    if (now - this.miniBaseAt > 3) {
      this.miniBaseAt = now;
      const bx = this.miniBase.getContext('2d')!;
      const img = bx.createImageData(W, H), d = img.data, t = g.map.terrain;
      const pal: Record<number, [number, number, number]> = { 0: [96, 152, 68], 1: [156, 130, 90], 2: [50, 108, 172], 3: [104, 164, 184], 4: [108, 104, 100], 5: [138, 98, 56], 6: [206, 190, 140] };
      for (let i = 0; i < N; i++) {
        let c = pal[t[i]];
        if (s.treeKind[i] === 1) c = [44, 100, 48];
        else if (g.tileNode[i]) { const n = g.nodes.get(g.tileNode[i]); c = n?.type === 'gold' ? [242, 197, 49] : n?.type === 'stone' ? [190, 190, 195] : c; }
        d[i * 4] = c[0]; d[i * 4 + 1] = c[1]; d[i * 4 + 2] = c[2]; d[i * 4 + 3] = 255;
      }
      bx.putImageData(img, 0, 0);
    }
    const k = m.width / W;
    x.imageSmoothingEnabled = false;
    x.drawImage(this.miniBase, 0, 0, m.width, m.height);
    const vis = g.visible;
    for (const b of s.buildings) {
      if (b.owner !== 0 && !(b.seen & 1)) continue;
      x.fillStyle = s.players[b.owner].color; x.fillRect(b.x * k, b.y * k, Math.max(2, b.w * k), Math.max(2, b.h * k));
    }
    for (const u of s.units) {
      if (u.inside || u.owner < 0 || (u.owner !== 0 && !vis[(u.y | 0) * W + (u.x | 0)])) continue;
      x.fillStyle = s.players[u.owner].color; x.fillRect(u.x * k - 1, u.y * k - 1, 2, 2);
    }
    if (s.settings.fog && !s.settings.dev.revealed) { this.updateFog(g); x.imageSmoothingEnabled = true; x.drawImage(this.fog, 0, 0, m.width, m.height); }
    for (const a of s.auto.defense.on ? s.auto.defense.areas : []) { x.strokeStyle = 'rgba(120,190,255,0.9)'; x.lineWidth = 1; x.beginPath(); x.arc(a.x * k, a.y * k, a.r * k, 0, 6.3); x.stroke(); }
    // attack alerts
    for (let i = this.alerts.length - 1; i >= 0; i--) {
      const a = this.alerts[i], age = now - a.t;
      if (age > 5) { this.alerts.splice(i, 1); continue; }
      const r = 4 + ((age * 12) % 10);
      x.strokeStyle = `rgba(255,60,40,${1 - ((age * 12) % 10) / 10})`; x.lineWidth = 2; x.beginPath(); x.arc(a.x * k, a.y * k, r, 0, 6.3); x.stroke();
      x.fillStyle = '#ff3c28'; x.fillRect(a.x * k - 2, a.y * k - 2, 4, 4);
    }
    const ts = TILE * cam.zoom, vw = this.vw / ts, vh = this.vh / ts;
    x.strokeStyle = '#ffffff'; x.lineWidth = 1.5; x.strokeRect((cam.x - vw / 2) * k, (cam.y - vh / 2) * k, vw * k, vh * k);
  }
}

function bar(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, f: number, col: string) {
  ctx.fillStyle = 'rgba(0,0,0,0.65)'; ctx.fillRect(x - 1, y - 1, w + 2, h + 2);
  ctx.fillStyle = col; ctx.fillRect(x, y, Math.max(0, Math.min(1, f)) * w, h);
}

export { shade };
