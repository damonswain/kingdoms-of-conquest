// Canvas renderer. Reads the game state and never changes it.
//
//  * Terrain is painted per chunk by a small software shader (blended grass / dirt / sand /
//    rock / water with noise-warped borders) and cached; two levels of detail are kept. Every
//    pixel depends on world position only, so chunks meet without seams (see genBase).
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
import { unitStrip, unitGeom, workFrame, windupTime, WALK0, WALKN, buildingSprite, buildingShadow, buildingMeta, constructionSprite, ruinSprite, forgetBuildingAge, nodeSprite, treeSprite, shrubSprite, groundPlant, shadowBlob, shade, btop, shadowPad, TREE_W, TREE_H, TREE_FOOT, unitStripLeft, unitStripShadowed, unitStripTick, stripStandIn } from './sprites';
import { hash2 } from '../core/rng';

export const TILE = 32;
/** How long the ruin of a fallen building lies on the ground (game seconds). */
const RUIN_LIFE = 150;
/** Below this tile size (pixels; zoom 0.75) every veteran wears chevrons, above it only selected or hovered ones. */
const CHEV_ZOOM = 24;
/** Which work strip a villager's tool plays, and its moment of impact (the frame the simple setting shows). */
const WORK_STRIP: Record<string, string> = { hatchet: 'w:chop', pick: 'w:mine', hoe: 'w:hoe', hammer: 'w:build', basket: 'w:pick' };
const WORK_HIT: Record<string, number> = { 'w:chop': 2, 'w:mine': 2, 'w:hoe': 1, 'w:build': 1, 'w:pick': 1 };
const CH = 16; // tiles per chunk
const CHN = W / CH;
const BP = 16; // pixels per tile of the shaded terrain base
const BR = CH * BP;
const SS = 2; // sprite supersampling (see sprites.ts)
const NC = 12; // channels of the terrain material pass (see genBase)
const GA = 4; // tiles of apron around a chunk in the terrain material grid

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

interface Fx { kind: string; x: number; y: number; t: number; rank?: number; utype?: string; color?: string; face?: number; a?: number; civ?: string }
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
// The terrain material pass samples five noise fields on the pixel grid. nz() is separable in
// its lookups, so each field's column terms (cells and smoothed fraction) are worked out once
// per chunk and its row terms once per row: the same numbers nz() computes, far fewer times.
const NZ_F: [number, number, number][] = [[0.093, 0, 0], [0.093, 71.3, 13.7], [0.027, 40, 17], [0.011, 5, 9], [0.041, 200, 77]];
const NZ_N = NZ_F.length;
/** Fill axis terms for field f at pixel coordinates p0..p0+n-1: cell index (x0, x1 or y0<<8, y1<<8) and smoothed fraction. */
function nzAxis(lo: Int32Array, hi: Int32Array, t: Float64Array, f: number, p0: number, n: number, off: number, shift: number) {
  const k = NZ_F[f][0], o = NZ_F[f][1 + off], base = f * n;
  for (let i = 0; i < n; i++) {
    const v = (p0 + i) * k + o, vi = Math.floor(v);
    let tv = v - vi; tv = tv * tv * (3 - 2 * tv);
    lo[base + i] = (vi & 255) << shift; hi[base + i] = ((vi + 1) & 255) << shift; t[base + i] = tv;
  }
}
const sstep = (a: number, b: number, v: number) => { const t = v <= a ? 0 : v >= b ? 1 : (v - a) / (b - a); return t * t * (3 - 2 * t); };
/** Integer hash of a pixel position, 0..1. */
function ihash(x: number, y: number): number {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
// Fine grain for the terrain detail pass, 1024 px square (32 tiles near, 64 far) so it does not
// repeat chunk by chunk: GRAIN is per-pixel speckle, BLADE runs in short vertical strokes like grass.
const GS = 1024;
const GRAIN = new Uint8Array(GS * GS), BLADE = new Uint8Array(GS * GS);
for (let y = 0; y < GS; y++) for (let x = 0; x < GS; x++) {
  GRAIN[y * GS + x] = (ihash(x, y) * 256) | 0;
  BLADE[y * GS + x] = (ihash(x, ((y + ((ihash(x, 977) * 3) | 0)) / 3) | 0) * 256) | 0;
}

/**
 * How a tree on a given tile looks: species, size, tone and a small offset so forests are not a
 * grid. dep is how deep in the wood the tile lies (1 at the edge, 3 well inside): young trees,
 * birches and undergrowth at the margin, big dark crowns that overlap inside.
 */
/**
 * What an idle unit is doing at time t: 0 nothing, 1 weight on one hip, 2 a look over his
 * shoulder, 3 leaning on his weapon. Each unit has his own period and phase, so a line of
 * soldiers never moves in step.
 */
function idleAct(id: number, t: number): number {
  const per = 7 + hash2(id, 1, 31) * 6, tt = t + id * 3.1, cyc = Math.floor(tt / per), ph = tt - cyc * per;
  const h = hash2(id, cyc, 37);
  if (h < 0.3) return 0;
  if (h < 0.55) return ph < 2.6 ? 1 : 0;
  if (h < 0.75) return ph < 1.1 ? 2 : 0;
  return ph < 3.2 ? 3 : 0;
}

function treeLook(wx: number, wy: number, dep: number) {
  const h1 = hash2(wx, wy, 11), h2 = hash2(wx, wy, 12), h3 = hash2(wx, wy, 13), h4 = hash2(wx, wy, 14);
  const d = Math.max(1, dep);
  const pine = nz(wx * 0.09 + 3, wy * 0.09 + 8) + (h1 - 0.5) * 0.3 > 0.58;
  let v = pine ? 6 + ((h2 * 3) | 0) : h3 < (d === 1 ? 0.16 : 0.05) ? 5 : h3 < 0.2 && d > 1 ? 9 : h3 > 0.95 ? 10 : (h2 * 5) | 0;
  if (v === 4 && h1 > 0.22) v = 1; // apple trees are a rare find
  if (d === 1 && pine && h4 < 0.3) v = 7; // the smaller spruce at the edge
  const s = d === 1 ? 0.78 + h1 * 0.24 : d === 2 ? 0.94 + h1 * 0.24 : 1.1 + h1 * 0.32;
  return { v, ox: (h2 - 0.5) * 16 + (hash2(wx, wy, 15) - 0.5) * 6, oy: (hash2(wx, wy, 16) - 0.5) * 14, s, deep: d >= 3 ? 1 : 0, shrub: d === 1 && h4 > 0.28 ? ((h4 * 7) | 0) % 3 : -1 };
}

export class Renderer {
  ctx: CanvasRenderingContext2D;
  private near = new Map<number, Chunk>();
  private far = new Map<number, Chunk>();
  private farDirty = new Set<number>();
  private bsig = new Int32Array(CHN * CHN);
  private bsigAt = -1;
  private baseImg: ImageData;
  private baseFar: ImageData;
  private gf = Array.from({ length: 10 }, () => new Float32Array((CH + 2 * GA) * (CH + 2 * GA)));
  private tapI = new Int32Array(CH * TILE);
  private tapT = new Float32Array(CH * TILE);
  private hrow = new Float32Array(2 * NC * CH * TILE);
  private rowE = new Uint8Array(BR + 2);
  private rowW = new Uint8Array(BR + 2);
  /** Ground worn bare by buildings, their yards and the paths between them, 0..1 per tile. */
  private worn = new Float32Array(N);
  private wornKey = -1;
  /** A chunk whose material pass is done and waits in lowRes for its detail pass. */
  private pending: { key: number; far: boolean; sig: number; stage: number; touched: number } | null = null;
  private fog: HTMLCanvasElement;
  private fogCtx: CanvasRenderingContext2D;
  private fogVer = -1;
  private fogA = new Float32Array(N);
  private fogA0 = new Float32Array(N);
  private fogH = [new Float32Array(N), new Float32Array(N), new Float32Array(N)];
  private fogV = [new Float32Array(N), new Float32Array(N)];
  private fogRows = new Uint8Array(H);
  private fogPrimed = false;
  private fogRV = new Uint8Array(N);
  private fogRE = new Uint8Array(N);
  private fogImg: ImageData | null = null;
  private fx: Fx[] = [];
  /** Buildings that have fallen: their ruins lie on the ground for a while (game seconds). */
  private ruins: { type: string; civ: string; age: number; variant: string; x: number; y: number; t: number; seen: boolean }[] = [];
  private parts: Particle[] = [];
  /** Arrows in flight last frame, so one that lands can leave a shaft stuck in the ground. */
  /** Units drawn before a building that stands in front of them; shown through it as a silhouette after everything stands (seeThrough). */
  private hidden: { img: HTMLCanvasElement; type: string; frame: number; x: number; y: number; left: boolean; color: string; bs: number[] }[] = [];
  private occImg = new Map<number, HTMLCanvasElement>();
  private scratch: HTMLCanvasElement | null = null;
  /** Each unit's health as last drawn and when it last fell, for the flinch (forgotten with the unit). */
  private hurt = new WeakMap<Unit, { hp: number; t: number }>();
  private scratchM: HTMLCanvasElement | null = null;
  private flying = new Map<Projectile, { gen: number; x: number; y: number; a: number; x0: number; y0: number; j: number }>();
  private flyN = 0;
  private flyGen = 0;
  private frame = 0;
  private lastT = 0;
  private fresh = true;
  private depthMap: Uint8Array | null = null;
  private depthOf: Uint8Array | null = null;
  private woodMap: Uint8Array | null = null;
  private woodOf: unknown = null;
  /**
   * Where woods stand or stood: the map's forest where a tree, stump or sapling was present when
   * the renderer first saw the game. Felled woods keep their floor; ground cleared before play
   * (the test battlefield, the space round each start) is open grass.
   */
  private woodland(g: Game): Uint8Array {
    if (this.woodOf === g.map.forest && this.woodMap) return this.woodMap;
    const f = g.map.forest, k = g.s.treeKind, m = new Uint8Array(N);
    for (let i = 0; i < N; i++) m[i] = f[i] && k[i] ? 1 : 0;
    this.woodMap = m; this.woodOf = g.map.forest;
    return m;
  }
  /** How deep each tile lies in the original woods: 0 open, 1 edge, 2 next row in, 3 inside. Fixed for a map, so trees keep their size when a neighbour is felled. */
  private forestDepth(g: Game): Uint8Array {
    const f = this.woodland(g);
    if (this.depthOf === f && this.depthMap) return this.depthMap;
    const d = new Uint8Array(N);
    for (let i = 0; i < N; i++) d[i] = f[i] ? 3 : 0;
    for (let pass = 1; pass <= 2; pass++) for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (d[i] <= pass) continue;
      let edge = false;
      for (let dy = -1; dy <= 1 && !edge; dy++) for (let dx = -1; dx <= 1; dx++) { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue; if (d[yy * W + xx] < pass) { edge = true; break; } }
      if (edge) d[i] = pass;
    }
    this.depthMap = d; this.depthOf = f;
    return d;
  }
  private mini: HTMLCanvasElement;
  private miniBase: HTMLCanvasElement;
  private miniBaseAt = -1e9;
  private miniImg: ImageData | null = null;
  private vw = 800; private vh = 600; private dpr = 1;
  private gfx: GfxSettings = { shadows: true, envAnim: true, particles: true, terrainDetail: 2, unitAnim: 1, fogSmooth: true, vetFx: true };
  alerts: { x: number; y: number; t: number }[] = [];
  drawn = 0;

  constructor(public canvas: HTMLCanvasElement, mini: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d', { alpha: false })!;
    this.fog = document.createElement('canvas'); this.fog.width = W; this.fog.height = H;
    this.fogCtx = this.fog.getContext('2d')!;
    const sc = document.createElement('canvas').getContext('2d')!;
    this.baseImg = sc.createImageData(CH * TILE, CH * TILE);
    this.baseFar = sc.createImageData(BR, BR);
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
  reset() { this.woodMap = null; this.depthMap = null; this.near.clear(); this.far.clear(); this.farDirty.clear(); this.bsig.fill(0); this.bsigAt = -1; this.wornKey = -1; this.worn.fill(0); this.pending = null; this.fogVer = -1; this.fx = []; this.ruins = []; this.parts = []; this.flying.clear(); this.alerts = []; this.miniBaseAt = -1e9; this.fresh = true; }

  addEvent(e: GEvent, now: number, g?: Game) {
    if (e.t === 'fx') {
      const color = e.owner !== undefined && e.owner >= 0 && g ? g.s.players[e.owner]?.color : '#888888';
      this.fx.push({ kind: e.kind, x: e.x, y: e.y, t: now, rank: e.rank, utype: e.utype, color, face: e.face, civ: e.owner !== undefined && e.owner >= 0 && g ? g.s.players[e.owner]?.civ : '' });
      if (this.fx.length > 400) this.fx.splice(0, 100);
      if (e.kind === 'rubble' && e.btype && g && BUILDINGS[e.btype] && !BUILDINGS[e.btype].wall && !BUILDINGS[e.btype].walkable) {
        const c = BUILDINGS[e.btype], pl = g.s.players[e.owner ?? 0], x = Math.round(e.x - c.w / 2), y = Math.round(e.y - c.h / 2);
        if (pl) { this.ruins.push({ type: e.btype, civ: pl.civ, age: pl.age, variant: e.btype === 'house' ? this.houseVariant(g, x, y) : '', x, y, t: g.s.time, seen: false }); if (this.ruins.length > 40) this.ruins.shift(); }
      }
      if (!this.gfx.particles) return;
      if (e.kind === 'rubble') this.burst(e.x, e.y, 26, ['#8a7f70', '#6b6258', '#b8a888', '#5a4326'], 3.4, 1.4);
      else if (e.kind === 'impact') {
        // a stone lands: dust, flying chips of rock and earth, and a scar left on the ground
        this.burst(e.x, e.y, 12, ['#b8a888', '#8a7f70', '#6b6258'], 2.4, 0.8);
        this.burst(e.x, e.y, 9, ['#4e4a46', '#6a6660', '#3a2f24', '#7a6a52'], 3.6, 1.0, 1.4);
        if (this.fx.length < 390) this.fx.push({ kind: 'crater', x: e.x, y: e.y, t: now });
      }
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
  //
  // Two passes. The material pass runs at BP (16) pixels per tile, with a one-pixel apron,
  // and works out for every pixel the colour of the ground (grass, sand, rock), of bare earth,
  // and of water, plus how much earth and how much water there is. The detail pass then
  // upsamples that in software, exactly, at the chunk's own resolution and decides there,
  // pixel by pixel, where earth gives way to grass and land to water, using fine grain so the
  // edges are crisp and ragged; it also adds grass blades, pebbles, wet banks and foam.
  //
  // Every value is a function of world position only, so neighbouring chunks meet without a
  // seam. (They used to be upscaled by the browser with imageSmoothingQuality 'high', which
  // clamps at the canvas edge and resamples differently from one canvas to the next.)
  private lowRes = new Float32Array((BR + 2) * (BR + 2) * NC);
  private nzCx0 = new Int32Array(NZ_N * (BR + 2)); private nzCx1 = new Int32Array(NZ_N * (BR + 2)); private nzCt = new Float64Array(NZ_N * (BR + 2));
  private nzRy0 = new Int32Array(NZ_N * (BR + 2)); private nzRy1 = new Int32Array(NZ_N * (BR + 2)); private nzRt = new Float64Array(NZ_N * (BR + 2));
  /** Paint one chunk's ground into baseImg (CH*TILE px square) or baseFar (BR px square). */
  private genBase(g: Game, cx: number, cy: number, far: boolean): ImageData { this.material(g, cx, cy); return this.compose(cx, cy, far); }
  /** The material pass for one chunk, into lowRes. */
  private material(g: Game, cx: number, cy: number, pyFrom = -1, pyTo = BR) {
    const { terrain, shade: sh } = g.map, forest = this.woodland(g), worn = this.worn;
    const x0 = cx * CH, y0 = cy * CH;
    const G = CH + 2 * GA;
    const fw = this.gf[0], fs = this.gf[1], fm = this.gf[2], fd = this.gf[3], fa = this.gf[4], ff = this.gf[5], fh = this.gf[6], fn = this.gf[7], fwb = this.gf[8], fdb = this.gf[9];
    for (let gy = 0; gy < G; gy++) for (let gx = 0; gx < G; gx++) {
      const wx = Math.max(0, Math.min(W - 1, x0 - GA + gx)), wy = Math.max(0, Math.min(H - 1, y0 - GA + gy));
      const i = wy * W + wx, k = gy * G + gx, t = terrain[i];
      fw[k] = t === T_WATER || t === T_BRIDGE ? 1 : 0; fs[k] = t === T_SHALLOW ? 1 : 0; fm[k] = t === T_MOUNTAIN ? 1 : 0;
      fd[k] = t === T_DIRT ? 1 : 0; fa[k] = t === T_SAND ? 1 : 0; ff[k] = forest[i] ? 1 : 0; fh[k] = sh[i] / 255;
      fn[k] = t === T_GRASS || t === T_DIRT || t === T_SAND ? worn[i] : 0;
    }
    // broad fields: how far into the water (5x5) and how far into a road (3x3)
    for (let gy = 0; gy < G; gy++) for (let gx = 0; gx < G; gx++) {
      const k = gy * G + gx;
      if (gx < 2 || gy < 2 || gx >= G - 2 || gy >= G - 2) { fwb[k] = fw[k] + fs[k]; fdb[k] = fd[k]; continue; }
      let s = 0, d = 0;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const j = k + dy * G + dx; s += fw[j] + fs[j] * 0.7; if (dx >= -1 && dx <= 1 && dy >= -1 && dy <= 1) d += fd[j]; }
      fwb[k] = s / 25; fdb[k] = d / 9;
    }
    const L = this.lowRes, LW = BR + 2;
    const CX0 = this.nzCx0, CX1 = this.nzCx1, CT = this.nzCt, RY0 = this.nzRy0, RY1 = this.nzRy1, RT = this.nzRt;
    for (let f = 0; f < NZ_N; f++) { nzAxis(CX0, CX1, CT, f, x0 * BP - 1, LW, 0, 0); nzAxis(RY0, RY1, RT, f, y0 * BP - 1, LW, 1, 8); }
    const N = NOISE;
    // one noise field at column c of the current row (same arithmetic as nz)
    const at = (f: number, c: number, r: number) => {
      const xc = f * LW + c, yr = f * LW + r, xa = CX0[xc], xb = CX1[xc], ya = RY0[yr], yb = RY1[yr], tx = CT[xc], ty = RT[yr];
      const a = N[ya | xa], b = N[ya | xb], cc = N[yb | xa], d = N[yb | xb];
      return a + (b - a) * tx + (cc - a) * ty + (a - b - cc + d) * tx * ty;
    };
    for (let py = pyFrom; py <= pyTo; py++) {
      const v = y0 + (py + 0.5) / BP, ri = py + 1;
      for (let px = -1; px <= BR; px++) {
        const u = x0 + (px + 0.5) / BP, ci = px + 1;
        const n1 = at(0, ci, ri), n1b = at(1, ci, ri);
        const n2 = at(2, ci, ri), n4 = at(3, ci, ri);
        // warp the lookup so borders wander instead of following the tile grid
        const fx = u + (n1 - 0.5) * 0.7 + (n2 - 0.5) * 0.3 - 0.5 - (x0 - GA), fy = v + (n1b - 0.5) * 0.7 + (n4 - 0.5) * 0.3 - 0.5 - (y0 - GA);
        let ix = Math.floor(fx), iy = Math.floor(fy);
        if (ix < 0) ix = 0; else if (ix > G - 2) ix = G - 2;
        if (iy < 0) iy = 0; else if (iy > G - 2) iy = G - 2;
        const ax = Math.max(0, Math.min(1, fx - ix)), ay = Math.max(0, Math.min(1, fy - iy));
        const k = iy * G + ix, w00 = (1 - ax) * (1 - ay), w10 = ax * (1 - ay), w01 = (1 - ax) * ay, w11 = ax * ay;
        const wv = (fw[k] * w00 + fw[k + 1] * w10 + fw[k + G] * w01 + fw[k + G + 1] * w11), sv = (fs[k] * w00 + fs[k + 1] * w10 + fs[k + G] * w01 + fs[k + G + 1] * w11), mv = (fm[k] * w00 + fm[k + 1] * w10 + fm[k + G] * w01 + fm[k + G + 1] * w11), water = wv + sv;
        const o = ((py + 1) * LW + px + 1) * NC;
        // ---- ground: meadow grass with soft, broad variation
        const m2 = n2 - 0.5;
        let r = 84 + m2 * 15 + (n1 - 0.5) * 7, gg = 121 + m2 * 17 + (n1 - 0.5) * 9, b = 58 + m2 * 7;
        if (n4 > 0.58) { const q = Math.min(1, (n4 - 0.58) * 3); r += 12 * q; gg += 6 * q; b -= 2 * q; } else if (n4 < 0.4) { const q = Math.min(1, (0.4 - n4) * 2.6); r -= 9 * q; gg -= 3 * q; b -= 3 * q; }
        const hv = (fh[k] * w00 + fh[k + 1] * w10 + fh[k + G] * w01 + fh[k + G + 1] * w11), s = (hv - 0.5) * 18; r += s; gg += s; b += s * 0.6;
        const fv = (ff[k] * w00 + ff[k + 1] * w10 + ff[k + G] * w01 + ff[k + G + 1] * w11);
        if (fv > 0.05) {
          // the floor of the wood: dark moss under the trees, drifts of brown leaf litter
          const q = Math.min(1, fv * 1.15) * 0.82, lit = sstep(0.45, 0.7, nz((x0 * BP + px) * 0.06 + 90, (y0 * BP + py) * 0.06 + 31));
          const fr = 50 + lit * 30 + (n1 - 0.5) * 10, fg = 66 + lit * 6 + (n1 - 0.5) * 10, fb = 36 + lit * 4;
          r += (fr - r) * q; gg += (fg - gg) * q; b += (fb - b) * q;
        }
        // sandy banks that come and go along the shore instead of a ribbon of constant width
        // (the sand itself is laid in the detail pass so its edge can be crisp: here only how much)
        const av = (fa[k] * w00 + fa[k + 1] * w10 + fa[k + G] * w01 + fa[k + G + 1] * w11), near = (fwb[k] * w00 + fwb[k + 1] * w10 + fwb[k + G] * w01 + fwb[k + G + 1] * w11);
        const sb = av * 0.8 + Math.min(1, near * 3) * 0.3 * (1 - water);
        const sc = sb + ((n4 - 0.5) * 0.9 + (n1b - 0.5) * 0.3 + (n2 - 0.5) * 0.25) * Math.min(1, sb * 2.5);
        const ks = sstep(0.42, 0.62, sc);
        const km = sstep(0.22, 0.5, mv);
        if (km > 0) { r += (116 - r) * km; gg += (110 - gg) * km; b += (96 - b) * km; }
        let dd: number;
        if (mv > 0.5) {
          const strata = Math.sin(v * 5.5 + n1 * 4) * 6 + m2 * 24;
          const edge = Math.min(1, 0.82 + (mv - 0.5) * 2);
          r = (112 + strata) * edge; gg = (104 + strata) * edge; b = (92 + strata * 0.9) * edge;
          dd = 0;
        } else {
          // earth: roads, yards and paths, worn ground; a faint patch of bare soil here and there
          const dv = (fd[k] * w00 + fd[k + 1] * w10 + fd[k + G] * w01 + fd[k + G + 1] * w11), nv = (fn[k] * w00 + fn[k + 1] * w10 + fn[k + G] * w01 + fn[k + G + 1] * w11);
          const bare = sstep(0.66, 0.8, at(4, ci, ri) * 0.72 + n1 * 0.28) * (1 - Math.min(1, fv * 2)) * (1 - ks);
          // the 3x3 road field is smoother than the tile mask, so road edges do not show the tile staircase
          dd = dv * 0.4 + Math.min(1, (fdb[k] * w00 + fdb[k + 1] * w10 + fdb[k + G] * w01 + fdb[k + G + 1] * w11) * 1.6) * 0.6 + nv * 0.82 + bare * 0.22 + (n1 - 0.5) * 0.2;
        }
        L[o] = r; L[o + 1] = gg; L[o + 2] = b;
        // ---- bare earth colour: packed, greyish brown, lighter and smoother down the middle where trodden hardest
        // (only where there may be earth; elsewhere the ground colour stands in, so blending stays sane)
        if (dd < 0.08) { L[o + 3] = r; L[o + 4] = gg; L[o + 5] = b; } else {
          const dbv = (fdb[k] * w00 + fdb[k + 1] * w10 + fdb[k + G] * w01 + fdb[k + G + 1] * w11), nv = (fn[k] * w00 + fn[k + 1] * w10 + fn[k + G] * w01 + fn[k + G + 1] * w11);
          let er = 128 + m2 * 14 + (n4 - 0.5) * 10, eg = 108 + m2 * 12 + (n4 - 0.5) * 7, eb = 80 + m2 * 8;
          const pack = sstep(0.7, 1, dbv + nv * 0.35); er += 10 * pack; eg += 9 * pack; eb += 7 * pack;
          L[o + 3] = er; L[o + 4] = eg; L[o + 5] = eb;
        }
        L[o + 6] = dd;
        // ---- water: sandy bed seen through the shallows, deep blue in the middle, a slow swell
        if (water < 0.1) { L[o + 7] = r; L[o + 8] = gg; L[o + 9] = b; } else {
          const deep = (fwb[k] * w00 + fwb[k + 1] * w10 + fwb[k + G] * w01 + fwb[k + G + 1] * w11), shf = sv / (water + 1e-6);
          let wr = 76 + (50 - 76) * sstep(0.4, 0.75, deep), wg = 136 + (108 - 136) * sstep(0.4, 0.75, deep), wb = 146 + (146 - 146) * sstep(0.4, 0.75, deep);
          const dq = sstep(0.72, 1, deep); wr += (30 - wr) * dq; wg += (74 - wg) * dq; wb += (116 - wb) * dq;
          const bed = (1 - sstep(0.36, 0.78, deep)) * 0.62 + shf * 0.4, bn = (n1 - 0.5) * 34 + (n1b - 0.5) * 16;
          wr += (132 + bn - wr) * bed; wg += (142 + bn - wg) * bed; wb += (112 + bn * 0.6 - wb) * bed;
          const wave = m2 * 10 + Math.sin(v * 7 + u * 1.3 + n1 * 5) * 2.4;
          wr += wave * 0.5; wg += wave * 0.8; wb += wave;
          L[o + 7] = wr; L[o + 8] = wg; L[o + 9] = wb;
        }
        L[o + 10] = water; L[o + 11] = mv > 0.5 ? 0 : sc;
      }
    }
  }

  /** The detail pass: upsample the material pass exactly and decide edges and texture per pixel. */
  private compose(cx: number, cy: number, far: boolean, yFrom = 0, yTo = 1e9): ImageData {
    const img = far ? this.baseFar : this.baseImg, d = img.data;
    const S = img.width, f = S / BR, L = this.lowRes, LW = BR + 2;
    // where each output column / row samples the material pass (apron offset +1)
    const i0 = this.tapI, t0 = this.tapT;
    for (let X = 0; X < S; X++) { const sa = (X + 0.5) / f - 0.5 + 1; i0[X] = Math.floor(sa); t0[X] = sa - i0[X]; }
    const gX0 = cx * CH * TILE * (f / 2), gY0 = cy * CH * TILE * (f / 2);
    const amp = far ? 0.55 : 1;
    // separable upsampling: low-res rows are widened once into two row buffers, then each
    // output pixel blends the two, and only for the channels it actually needs
    const HR = this.hrow, slot = [-1, -1];
    // which low-res rows can show earth or water at all (rows without them skip those channels)
    const rowE = this.rowE, rowW = this.rowW;
    for (let j = 0; j < LW; j++) { let me = 0, mw = 0; for (let i = 0, o = j * LW * NC; i < LW; i++, o += NC) { if (L[o + 6] > me) me = L[o + 6]; if (L[o + 10] > mw) mw = L[o + 10]; } rowE[j] = me > 0.15 ? 1 : 0; rowW[j] = mw > 0.24 ? 1 : 0; }
    const lerpRow = (base: number, row: number, q0: number, q1: number) => {
      // one channel at a time, so each output row is written straight through
      for (let q = q0; q < q1; q++) {
        const hb = base + q * S, rq = row * NC + q;
        for (let X = 0; X < S; X++) { const o0 = rq + i0[X] * NC, v0 = L[o0]; HR[hb + X] = v0 + (L[o0 + NC] - v0) * t0[X]; }
      }
    };
    const widen = (sl: number, j: number) => {
      const base = sl * NC * S, row = j * LW;
      lerpRow(base, row, 0, 3); lerpRow(base, row, 6, 7); lerpRow(base, row, 10, 12);
      if (rowE[j] || rowE[Math.min(LW - 1, j + 1)] || rowE[Math.max(0, j - 1)]) lerpRow(base, row, 3, 6);
      if (rowW[j] || rowW[Math.min(LW - 1, j + 1)] || rowW[Math.max(0, j - 1)]) lerpRow(base, row, 7, 10);
      slot[sl] = j;
    };
    // At one output pixel per material pixel (the far level) every tap falls exactly on a
    // material pixel (weights 1 and 0), so the rows need no widening: read the material pass
    // directly, pixel-major. The blend below then returns those values unchanged.
    const one = f === 1, HB = one ? L : HR, cs = one ? 1 : S, xs = one ? NC : 1;
    const s1 = cs, s2 = 2 * cs, s3 = 3 * cs, s4 = 4 * cs, s5 = 5 * cs, s6 = 6 * cs, s7 = 7 * cs, s8 = 8 * cs, s9 = 9 * cs, s10 = 10 * cs, s11 = 11 * cs;
    const px32 = new Uint32Array(d.buffer, d.byteOffset, S * S);
    for (let Y = Math.max(0, yFrom), Y1 = Math.min(S, yTo); Y < Y1; Y++) {
      const iy = i0[Y], ty = t0[Y], uy = 1 - ty, grow = ((gY0 + Y) & (GS - 1)) * GS;
      let pa: number, pb: number;
      if (one) { pa = pb = (iy * LW + 1) * NC; } else {
        // slot of the row above (iy) and below (iy + 1)
        let sa = slot[0] === iy ? 0 : slot[1] === iy ? 1 : -1;
        if (sa < 0) { sa = slot[0] === iy + 1 ? 1 : 0; widen(sa, iy); }
        const sb = 1 - sa;
        if (slot[sb] !== iy + 1) widen(sb, iy + 1);
        pa = sa * NC * S; pb = sb * NC * S;
      }
      for (let X = 0; X < S; X++) {
        const A0 = pa + X * xs, B0 = pb + X * xs, gi = grow | ((gX0 + X) & (GS - 1));
        const nn = GRAIN[gi] * (1 / 256), blade = BLADE[gi] * (1 / 256);
        const dd = (HB[A0 + s6] * uy + HB[B0 + s6] * ty), wf = (HB[A0 + s10] * uy + HB[B0 + s10] * ty);
        // earth against grass: a ragged, crisp edge, a yellowed trodden fringe, grass blades and pebbles
        const kd = dd > 0.24 ? sstep(0.36, 0.56, dd + ((nn - 0.5) * 0.14 + (blade - 0.5) * 0.1) * amp) : 0;
        let r = (HB[A0] * uy + HB[B0] * ty), gg = (HB[A0 + s1] * uy + HB[B0 + s1] * ty), bb = (HB[A0 + s2] * uy + HB[B0 + s2] * ty);
        const sc = (HB[A0 + s11] * uy + HB[B0 + s11] * ty);
        let ks = 0;
        if (sc > 0.3) {
          // sand with a crisp, wind-ragged edge, fine grain and the odd shell or pebble
          ks = sstep(0.44, 0.56, sc + ((nn - 0.5) * 0.1 + (blade - 0.5) * 0.05) * amp);
          const sg = (nn > 0.985 ? 30 : nn < 0.012 ? -24 : (nn - 0.5) * 10) * amp + (r - 84) * 0.25;
          r += (192 + sg - r) * ks; gg += (176 + sg - gg) * ks; bb += (132 + sg * 0.8 - bb) * ks;
        }
        const fr = dd > 0.16 ? sstep(0.16, 0.36, dd) * (1 - kd) : 0;
        r += 10 * fr; gg += 2 * fr; bb -= 5 * fr;
        const gb = (blade - 0.5) * 16 * amp * (1 - kd) * (1 - ks);
        r += gb * 0.8; gg += gb; bb += gb * 0.5;
        if (kd > 0) {
          let er = (HB[A0 + s3] * uy + HB[B0 + s3] * ty), eg = (HB[A0 + s4] * uy + HB[B0 + s4] * ty), eb = (HB[A0 + s5] * uy + HB[B0 + s5] * ty);
          const peb = nn > 0.972 ? 26 : nn < 0.03 ? -20 : (nn - 0.5) * 9;
          er += peb * amp; eg += peb * amp; eb += peb * 0.85 * amp;
          r += (er - r) * kd; gg += (eg - gg) * kd; bb += (eb - bb) * kd;
        }
        // land against water: damp bank, crisp shoreline, broken foam just inside it
        if (wf > 0.28) {
          const wet = sstep(0.2, 0.47, wf) * 0.4;
          r *= 1 - wet; gg *= 1 - wet * 0.82; bb *= 1 - wet * 0.55;
          const aw = sstep(0.475, 0.505, wf + (nn - 0.5) * 0.025 * amp);
          if (aw > 0) {
            let wr = (HB[A0 + s7] * uy + HB[B0 + s7] * ty), wg = (HB[A0 + s8] * uy + HB[B0 + s8] * ty), wb = (HB[A0 + s9] * uy + HB[B0 + s9] * ty);
            const foam = (1 - sstep(0.5, 0.6, wf + (blade - 0.5) * 0.05)) * (nn > 0.3 ? 0.62 : 0.3);
            wr += (214 - wr) * foam; wg += (228 - wg) * foam; wb += (224 - wb) * foam;
            const sp = (nn - 0.5) * 4 * amp; wr += sp; wg += sp; wb += sp;
            // in the shallows the bed shows: pale pebbles and the wavering light of ripples
            const sh = 1 - sstep(0.5, 0.78, wf);
            if (sh > 0) { const bedq = (nn > 0.93 ? 16 : nn < 0.05 ? -10 : 0) * sh * amp + (blade - 0.5) * 7 * sh * amp; wr += bedq; wg += bedq; wb += bedq * 0.8; }
            r += (wr - r) * aw; gg += (wg - gg) * aw; bb += (wb - bb) * aw;
          }
        }
        // pack as RGBA (little-endian), clamped
        const ri = r < 0 ? 0 : r > 255 ? 255 : r | 0, gi2 = gg < 0 ? 0 : gg > 255 ? 255 : gg | 0, bi = bb < 0 ? 0 : bb > 255 ? 255 : bb | 0;
        px32[Y * S + X] = 0xff000000 | (bi << 16) | (gi2 << 8) | ri;
      }
    }
    return img;
  }

  /** Crisp details on top of the shaded base, in 32 px per tile coordinates. */
  private decor(x: CanvasRenderingContext2D, g: Game, cx: number, cy: number, far: boolean) {
    const terrain = g.map.terrain;
    const x0 = cx * CH, y0 = cy * CH;
    const det = far ? 0 : this.gfx.terrainDetail;
    const T = (wx: number, wy: number) => (wx < 0 || wy < 0 || wx >= W || wy >= H ? T_GRASS : terrain[wy * W + wx]);
    const wet = (t: number) => t === T_WATER || t === T_SHALLOW;
    // Details of the tiles just outside the chunk are drawn too (clipped by the canvas), so
    // anything that overhangs its tile continues across the border; crags reach two tiles.
    for (let ty = -2; ty <= CH + 1; ty++) for (let tx = -2; tx <= CH + 1; tx++) {
      const wx = x0 + tx, wy = y0 + ty;
      if (wx < 0 || wy < 0 || wx >= W || wy >= H) continue;
      const t = terrain[wy * W + wx], px = tx * TILE, py = ty * TILE;
      if (t !== T_MOUNTAIN && (tx < -1 || ty < -1 || tx > CH || ty > CH)) continue;
      const h1 = hash2(wx, wy, 31), h2 = hash2(wx, wy, 32), h3 = hash2(wx, wy, 33);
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
      if (t === T_GRASS && this.woodland(g)[wy * W + wx]) {
        // the floor of the wood: fallen leaves, ferns, moss and the odd dead branch
        for (let k2 = 0; k2 < (det === 2 ? 9 : 4); k2++) {
          const lx = px + hash2(wx, wy, 140 + k2) * 32, ly = py + hash2(wx, wy, 150 + k2) * 32, q = hash2(wx, wy, 160 + k2);
          x.fillStyle = q > 0.66 ? 'rgba(150,104,52,0.55)' : q > 0.33 ? 'rgba(120,96,48,0.5)' : 'rgba(176,138,64,0.45)';
          x.beginPath(); x.ellipse(lx, ly, 1.3, 0.8, q * 6, 0, 6.3); x.fill();
        }
        if (h1 < (det === 2 ? 0.5 : 0.3)) {
          // a fern: fronds fanning out from the root, lit on the left
          const fx2 = px + 6 + h2 * 20, fy2 = py + 10 + h3 * 16;
          x.fillStyle = 'rgba(0,0,0,0.2)'; x.beginPath(); x.ellipse(fx2 + 1.5, fy2 + 0.8, 6, 2, 0, 0, 6.3); x.fill();
          for (let k2 = 0; k2 < 6; k2++) {
            const a = Math.PI * (1.08 + k2 * 0.17), len = 5 + hash2(wx, wy, 170 + k2) * 3, ex = fx2 + Math.cos(a) * len, ey = fy2 + Math.sin(a) * len * 0.75;
            x.strokeStyle = k2 < 3 ? '#5e8a3c' : '#3f6a2c'; x.lineWidth = 1.1; x.beginPath(); x.moveTo(fx2, fy2); x.quadraticCurveTo((fx2 + ex) / 2, (fy2 + ey) / 2 - 1.6, ex, ey); x.stroke();
          }
        } else if (h1 > 0.9 && det === 2) {
          // a fallen branch
          const bx2 = px + 5 + h2 * 16, by2 = py + 10 + h3 * 16, l = 8 + h2 * 6;
          x.strokeStyle = 'rgba(0,0,0,0.25)'; x.lineWidth = 2; x.beginPath(); x.moveTo(bx2 + 0.8, by2 + 1); x.lineTo(bx2 + l + 0.8, by2 - 2); x.stroke();
          x.strokeStyle = '#6a4c2e'; x.lineWidth = 1.6; x.beginPath(); x.moveTo(bx2, by2); x.lineTo(bx2 + l, by2 - 3); x.moveTo(bx2 + l * 0.6, by2 - 1.8); x.lineTo(bx2 + l * 0.7, by2 - 5); x.stroke();
        }
        if (h3 > 0.7) { x.fillStyle = 'rgba(70,110,50,0.35)'; x.beginPath(); x.ellipse(px + 8 + h1 * 16, py + 8 + h2 * 16, 4 + h3 * 3, 2 + h1, 0, 0, 6.3); x.fill(); } // moss
      } else if (t === T_GRASS) {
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
        // the odd stone pressed into the track, and grass creeping in from the verge
        for (let k2 = 0; k2 < (det === 2 ? 2 : 1); k2++) {
          if (hash2(wx, wy, 90 + k2) > 0.55) continue;
          const sx2 = px + 4 + hash2(wx, wy, 94 + k2) * 24, sy2 = py + 4 + hash2(wx, wy, 98 + k2) * 24, rs = 1.1 + hash2(wx, wy, 92 + k2) * 1.3;
          x.fillStyle = 'rgba(40,30,18,0.3)'; x.beginPath(); x.ellipse(sx2 + 0.7, sy2 + 0.6, rs * 1.1, rs * 0.6, 0, 0, 6.3); x.fill();
          x.fillStyle = h1 > 0.5 ? '#9a9286' : '#8c7a62'; x.beginPath(); x.ellipse(sx2, sy2, rs, rs * 0.7, h2 * 3, 0, 6.3); x.fill();
          x.fillStyle = 'rgba(255,255,255,0.3)'; x.fillRect(sx2 - rs * 0.5, sy2 - rs * 0.45, rs * 0.6, rs * 0.3);
        }
        if (det === 2) {
          const sides: [number, number][] = [];
          if (T(wx - 1, wy) === T_GRASS) sides.push([0, 0.5]); if (T(wx + 1, wy) === T_GRASS) sides.push([1, 0.5]);
          if (T(wx, wy - 1) === T_GRASS) sides.push([0.5, 0]); if (T(wx, wy + 1) === T_GRASS) sides.push([0.5, 1]);
          for (const [sxf, syf] of sides) for (let k2 = 0; k2 < 2; k2++) {
            const q1 = hash2(wx * 3 + k2, wy, 120 + sxf * 7 + syf * 3), q2 = hash2(wx, wy * 3 + k2, 124 + sxf * 7 + syf * 3);
            const gx = px + (sxf === 0.5 ? 3 + q1 * 26 : sxf * 32 + (sxf ? -1 : 1) * (2 + q1 * 7)), gy = py + (syf === 0.5 ? 5 + q2 * 24 : syf * 32 + (syf ? -1 : 1) * (2 + q2 * 6)) + 2;
            x.strokeStyle = q2 > 0.5 ? 'rgba(62,98,40,0.7)' : 'rgba(104,138,62,0.65)'; x.lineWidth = 0.9;
            x.beginPath(); x.moveTo(gx - 1.4, gy); x.lineTo(gx - 2, gy - 2.6); x.moveTo(gx, gy); x.lineTo(gx + 0.2, gy - 3.4); x.moveTo(gx + 1.4, gy); x.lineTo(gx + 2.1, gy - 2.4); x.stroke();
          }
        }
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
    // the worn-ground map follows the buildings; a chunk is repainted when its part of the map changes
    if (now - this.bsigAt < 0.5) return;
    this.bsigAt = now;
    let key = 7;
    for (const b of g.s.buildings) { if (!BUILDINGS[b.type].wall) key = (Math.imul(key, 31) + b.id * 7919 + b.x * 131 + b.y * 17 + (b.progress >= 1 ? 3 : 0)) | 0; }
    if (key === this.wornKey) return;
    this.wornKey = key;
    this.buildWorn(g);
    const wm = this.worn;
    for (let cy = 0; cy < CHN; cy++) for (let cx = 0; cx < CHN; cx++) {
      let h = 0;
      const ty0 = Math.max(0, cy * CH - GA), ty1 = Math.min(H - 1, cy * CH + CH + GA), tx0 = Math.max(0, cx * CH - GA), tx1 = Math.min(W - 1, cx * CH + CH + GA);
      for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) { const v = wm[ty * W + tx]; if (v) h = (Math.imul(h, 31) + ((v * 255) | 0) + ty * 3 + tx) | 0; }
      this.bsig[cy * CHN + cx] = h;
    }
  }

  /**
   * Where people walk: packed yards in front of buildings, a trodden margin round the sides,
   * a headland round the fields, and paths from each door to its nearest neighbour and to the
   * owner's Town Center. One value per tile; the terrain shader gives it ragged edges.
   */
  private buildWorn(g: Game) {
    const wm = this.worn, terrain = g.map.terrain;
    wm.fill(0);
    const land = (x: number, y: number) => { const t = terrain[y * W + x]; return t === T_GRASS || t === T_DIRT || t === T_SAND; };
    const put = (x: number, y: number, v: number) => {
      if (x < 0 || y < 0 || x >= W || y >= H || v <= 0) return;
      const i = y * W + x;
      if (wm[i] < v) wm[i] = v;
    };
    const blds = g.s.buildings.filter((b) => !BUILDINGS[b.type].wall);
    for (const b of blds) {
      if (BUILDINGS[b.type].walkable) {
        for (let dy = -1; dy <= b.h; dy++) for (let dx = -1; dx <= b.w; dx++) {
          const edge = dx < 0 || dy < 0 || dx >= b.w || dy >= b.h;
          put(b.x + dx, b.y + dy, edge ? 0.14 + hash2(b.x + dx, b.y + dy, 5) * 0.16 : 0.42);
        }
        continue;
      }
      for (let dy = -2; dy <= b.h + 2; dy++) for (let dx = -2; dx <= b.w + 1; dx++) {
        const ex = dx < 0 ? -dx : dx >= b.w ? dx - b.w + 1 : 0, ey = dy < 0 ? -dy : dy >= b.h ? dy - b.h + 1 : 0;
        const j = (hash2(b.x + dx, b.y + dy, 6) - 0.5) * 0.2;
        let v = 0;
        if (!ex && !ey) v = 1;
        else if (dy >= b.h) v = ex === 0 ? (ey === 1 ? 0.72 : ey === 2 ? 0.3 : 0) : ex === 1 ? (ey === 1 ? 0.4 : 0) : 0; // the yard in front
        else if (dy < 0) v = ey === 1 && ex === 0 ? 0.24 : 0; // behind
        else v = ex === 1 ? 0.36 : 0; // the sides
        put(b.x + dx, b.y + dy, v + (v > 0 ? j : 0));
      }
    }
    // paths
    const doors = blds.filter((b) => !BUILDINGS[b.type].walkable).map((b) => ({ b, x: b.x + b.w / 2, y: b.y + b.h + 0.6 }));
    const walk = (a: { x: number; y: number; b: { id: number } }, c: { x: number; y: number; b: { id: number } }) => {
      const len = Math.hypot(c.x - a.x, c.y - a.y);
      if (len < 1.5) return;
      const bend = (hash2(a.b.id, c.b.id, 8) - 0.5) * 0.3 * len, nx = -(c.y - a.y) / len, ny = (c.x - a.x) / len;
      const mx = (a.x + c.x) / 2 + nx * bend, my = (a.y + c.y) / 2 + ny * bend;
      const steps = Math.ceil(len * 3);
      for (let s = 0; s <= steps; s++) {
        const t = s / steps, it = 1 - t;
        const px = it * it * a.x + 2 * it * t * mx + t * t * c.x, py = it * it * a.y + 2 * it * t * my + t * t * c.y;
        const tx = Math.floor(px), ty = Math.floor(py);
        if (tx < 0 || ty < 0 || tx >= W || ty >= H || !land(tx, ty)) continue;
        const on = g.tileB[ty * W + tx];
        if (on && BUILDINGS[g.buildings.get(on)?.type ?? 'house']?.walkable) continue;
        put(tx, ty, 0.6);
        // the path is a little over a tile wide: lean onto the neighbour on the side the centre line favours
        const fx = px - tx - 0.5, fy = py - ty - 0.5;
        if (Math.abs(fx) > 0.25) put(tx + Math.sign(fx), ty, 0.3);
        if (Math.abs(fy) > 0.25) put(tx, ty + Math.sign(fy), 0.3);
      }
    };
    for (const a of doors) {
      let best: typeof a | null = null, bd = 18;
      for (const c of doors) { if (c === a) continue; const d = Math.hypot(c.x - a.x, c.y - a.y); if (d < bd) { bd = d; best = c; } }
      if (best) walk(a, best);
      if (a.b.type !== 'townCenter') {
        let tc: typeof a | null = null, td = 30;
        for (const c of doors) { if (c.b.type !== 'townCenter' || c.b.owner !== a.b.owner) continue; const d = Math.hypot(c.x - a.x, c.y - a.y); if (d < td) { td = d; tc = c; } }
        if (tc && tc !== best) walk(a, tc);
      }
    }
  }

  /** Cached chunk for the wanted level of detail, or null when there is no time left to paint it this frame. */
  private chunk(g: Game, cx: number, cy: number, far: boolean, deadline: number): HTMLCanvasElement | null {
    const key = cy * CHN + cx, cache = far ? this.far : this.near, cap = far ? 150 : 84;
    let e = cache.get(key);
    const stale = !!e && (e.sig !== this.bsig[key] || (far && this.farDirty.has(key)));
    if (e && !stale) { e.used = this.frame; return e.c; }
    const fallback = () => { if (e) e.used = this.frame; return e ? e.c : null; };
    if (performance.now() > deadline) return fallback();
    // Painting is spread over several frames, in six steps of a few milliseconds each: the
    // material pass in three bands of rows, the detail pass in three, the last with the decor.
    // A step starts only if its usual cost fits in what is left of this frame's budget (the
    // first step of a frame always may, so painting never stalls). Only one chunk is in
    // progress at a time (they share the buffers).
    let p = this.pending;
    if (!p || p.key !== key || p.far !== far) {
      // never throw away a chunk that is part way through and still wanted (worked on this frame or the last)
      if (p && p.touched >= this.frame - 1) return fallback();
      if (!this.fits(0, far, deadline)) return fallback();
      p = this.pending = { key, far, sig: this.bsig[key], stage: 0, touched: this.frame };
    }
    p.touched = this.frame;
    const side = far ? BR : CH * TILE, band = (i: number, n: number) => Math.round((n * i) / 3);
    while (p.stage < 5) {
      if (!this.fits(p.stage, far, deadline)) return fallback();
      const t = performance.now(), st = p.stage;
      // material rows run from -1 to BR (the apron)
      if (st < 3) this.material(g, cx, cy, band(st, BR + 2) - 1, band(st + 1, BR + 2) - 2);
      else this.compose(cx, cy, far, band(st - 3, side), band(st - 2, side));
      this.spent(st, far, t);
      p.stage++;
    }
    if (!this.fits(5, far, deadline)) return fallback();
    const t3 = performance.now();
    const sig = p.sig;
    this.pending = null;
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
    const x = e.c.getContext('2d')!;
    x.setTransform(1, 0, 0, 1, 0, 0);
    x.putImageData(this.compose(cx, cy, far, band(2, side)), 0, 0);
    if (far) x.scale(0.5, 0.5);
    this.decor(x, g, cx, cy, far);
    if (far) {
      // zoomed out, trees are part of the picture (including the row beyond each edge so crowns are not cut)
      const s = g.s, dmap = this.forestDepth(g);
      for (let ty = -1; ty <= CH + 2; ty++) for (let tx = -2; tx <= CH; tx++) {
        const wx = cx * CH + tx, wy = cy * CH + ty;
        if (wx < 0 || wy < 0 || wx >= W || wy >= H) continue;
        const k = s.treeKind[wy * W + wx];
        if (k === 1) { const L = treeLook(wx, wy, dmap[wy * W + wx]); x.drawImage(treeSprite(L.v, 0, this.gfx.shadows, L.deep), tx * TILE + 16 + L.ox - TREE_FOOT.x * L.s, ty * TILE + 26 + L.oy - TREE_FOOT.y * L.s, TREE_W * L.s, TREE_H * L.s); if (L.shrub >= 0) x.drawImage(shrubSprite(L.shrub, this.gfx.shadows), tx * TILE + 2 + L.ox * 0.6, ty * TILE + 10, TILE, TILE); }
        else if (k) x.drawImage(groundPlant(k, this.gfx.shadows), tx * TILE, ty * TILE, TILE, TILE);
      }
      this.farDirty.delete(key);
    }
    this.spent(5, far, t3);
    e.sig = sig;
    e.used = this.frame;
    return e.c;
  }
  /** The chunks on screen last frame, and which way the camera moved. */
  private view = { cx0: 0, cy0: 0, cx1: -1, cy1: -1, far: false, camX: 0, camY: 0, vx: 0, vy: 0, ok: false };
  /**
   * Paint terrain chunks just off screen while the browser is idle, those the camera is moving
   * towards first, so scrolling finds them ready. remaining() is the idle time left (ms).
   */
  paintAhead(g: Game, remaining: () => number) {
    const v = this.view;
    if (!v.ok) return;
    const cache = v.far ? this.far : this.near, todo: [number, number, number][] = [];
    const mx = (v.cx0 + v.cx1) / 2, my = (v.cy0 + v.cy1) / 2, sp = Math.hypot(v.vx, v.vy) || 1;
    for (let cy = Math.max(0, v.cy0 - 1); cy <= Math.min(CHN - 1, v.cy1 + 1); cy++) for (let cx = Math.max(0, v.cx0 - 1); cx <= Math.min(CHN - 1, v.cx1 + 1); cx++) {
      const key = cy * CHN + cx, e = cache.get(key);
      if (e && e.sig === this.bsig[key] && !(v.far && this.farDirty.has(key))) continue;
      const dx = cx - mx, dy = cy - my;
      todo.push([cx, cy, (dx * v.vx + dy * v.vy) / sp - Math.hypot(dx, dy) * 0.5]); // ahead first, then nearest
    }
    todo.sort((a, b) => b[2] - a[2]);
    // a chunk already in progress is finished first (the frame may have started it for the screen)
    const p = this.pending;
    if (p && p.far === v.far) todo.unshift([p.key % CHN, (p.key / CHN) | 0, 0]);
    this.stepFrame = this.frame; // in idle time every step must fit what is left
    for (const [cx, cy] of todo) {
      if (remaining() < 3) return;
      this.chunk(g, cx, cy, v.far, performance.now() + Math.min(remaining() - 1, 10));
      if (this.pending) return; // ran out of time part way through
    }
    // then, a few at a time, the pictures of every building each player can put up, so the
    // first sight of one (an enemy town coming out of the fog) does not stall a frame
    while (this.warmQ.length && remaining() > 8) this.warmOne(g);
  }
  /** Usual cost of each painting step (ms, near then far), learned as chunks are painted. */
  private stepMs = new Float64Array([3, 3, 3, 3.5, 3.5, 4.5, 3, 3, 3, 1, 1, 3]);
  private stepFrame = -1;
  private fits(stage: number, far: boolean, deadline: number) {
    if (this.stepFrame !== this.frame) return performance.now() < deadline; // nothing done yet this frame
    return performance.now() + this.stepMs[(far ? 6 : 0) + stage] <= deadline;
  }
  private spent(stage: number, far: boolean, t: number) {
    const i = (far ? 6 : 0) + stage;
    this.stepMs[i] += (performance.now() - t - this.stepMs[i]) * 0.2;
    this.stepFrame = this.frame;
  }

  // ------------------------------------------------------------------ fog of war
  private updateFog(g: Game) {
    if (this.fogVer === g.fogVersion) return;
    const full = this.fogVer === -1 || !this.fogPrimed;
    this.fogVer = g.fogVersion;
    const vis = g.visible, exp = g.s.explored;
    const UNSEEN = 1, SHROUD = 0.44;
    const img = this.fogImg ??= this.fogCtx.createImageData(W, H), d = img.data;
    const m = this.fogRows, a = this.fogA;
    if (!this.gfx.fogSmooth) { for (let i = 0; i < N; i++) a[i] = vis[i] ? 0 : exp[i] ? SHROUD : UNSEEN; m.fill(1); this.fogPrimed = false; }
    else {
      // Push the edge one tile outwards first so that nothing currently visible is dimmed (a 3x3
      // maximum, done as a row pass and a column pass), then soften it with three [1 2 1] blurs
      // across and down. Every stage keeps its own buffer, so only the rows whose input changed
      // since the last update are worked out again; the others still hold the same numbers.
      const rv = this.fogRV, re = this.fogRE, a0 = this.fogA0;
      for (let y = 0; y < H; y++) {
        const r = y * W;
        rv[r] = (vis[r] | vis[r + 1]) ? 1 : 0; re[r] = (exp[r] | exp[r + 1]) ? 1 : 0;
        for (let x = 1; x < W - 1; x++) { const i = r + x; rv[i] = (vis[i - 1] | vis[i] | vis[i + 1]) ? 1 : 0; re[i] = (exp[i - 1] | exp[i] | exp[i + 1]) ? 1 : 0; }
        const l = r + W - 1; rv[l] = (vis[l - 1] | vis[l]) ? 1 : 0; re[l] = (exp[l - 1] | exp[l]) ? 1 : 0;
      }
      for (let y = 0; y < H; y++) {
        const r = y * W, up = y > 0 ? -W : 0, dn = y < H - 1 ? W : 0;
        let ch = full ? 1 : 0;
        for (let x = 0; x < W; x++) { const i = r + x, v = (rv[i + up] | rv[i] | rv[i + dn]) ? 0 : (re[i + up] | re[i] | re[i + dn]) ? SHROUD : UNSEEN; if (a0[i] !== v) { a0[i] = v; ch = 1; } }
        m[y] = ch;
      }
      const grow = () => { let prev = 0; for (let y = 0; y < H; y++) { const c = m[y]; m[y] = prev | c | (y < H - 1 ? m[y + 1] : 0); prev = c; } };
      for (let pass = 0; pass < 3; pass++) {
        const src = pass ? this.fogV[pass - 1] : a0, t = this.fogH[pass], out = pass === 2 ? a : this.fogV[pass];
        for (let y = 0; y < H; y++) {
          if (!m[y]) continue;
          const r = y * W, e = r + W - 1;
          t[r] = (src[r] + src[r] * 2 + src[r + 1]) * 0.25;
          for (let i = r + 1; i < e; i++) t[i] = (src[i - 1] + src[i] * 2 + src[i + 1]) * 0.25;
          t[e] = (src[e - 1] + src[e] * 2 + src[e]) * 0.25;
        }
        grow();
        for (let y = 0; y < H; y++) {
          if (!m[y]) continue;
          const r = y * W, up = y > 0 ? -W : 0, dn = y < H - 1 ? W : 0;
          for (let i = r; i < r + W; i++) out[i] = (t[i + up] + t[i] * 2 + t[i + dn]) * 0.25;
        }
      }
      this.fogPrimed = true;
    }
    // unexplored land is near-black; land seen before lies under a cool blue-grey veil
    let y0 = H, y1 = -1;
    for (let y = 0; y < H; y++) {
      if (!m[y]) continue;
      if (y < y0) y0 = y; y1 = y;
      for (let i = y * W; i < (y + 1) * W; i++) { const q = Math.min(1, Math.max(0, (a[i] - SHROUD) / (UNSEEN - SHROUD))); d[i * 4] = 16 - 10 * q; d[i * 4 + 1] = 22 - 14 * q; d[i * 4 + 2] = 36 - 24 * q; d[i * 4 + 3] = a[i] * 255; }
    }
    if (y1 >= y0) this.fogCtx.putImageData(img, 0, 0, 0, y0, W, y1 - y0 + 1);
  }

  // ------------------------------------------------------------------ main draw
  /** Milliseconds spent in the last draw call (developer overlay). */
  drawMs = 0;
  draw(g: Game, cam: Camera, alpha: number, o: DrawOpts) {
    const t0 = performance.now();
    this.paint(g, cam, alpha, o);
    this.drawMs = performance.now() - t0;
    this.prewarm(g, t0);
  }

  // ------------------------------------------------------------------ building pictures ahead of time
  /** Each player's civilization and age as last seen, so an age-up can be noticed. */
  private seenAge: string[] = [];
  private warmQ: [string, string, string, number, string][] = [];
  /**
   * Buildings are redrawn in the style of their owner's age. When a player starts or advances,
   * queue every building type for that look and paint them in idle time, so the first sight of
   * a building never stalls a frame; the pictures of the age left behind are dropped.
   */
  private prewarm(g: Game, t0: number) {
    const ps = g.s.players;
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i], key = `${p.civ}|${p.color}|${p.age}`;
      if (this.seenAge[i] === key) continue;
      const old = this.seenAge[i];
      this.seenAge[i] = key;
      if (old) {
        const [civ, , a] = old.split('|');
        if (!ps.some((q) => q.civ === civ && String(q.age) === a)) forgetBuildingAge(civ, +a);
      }
      for (const [t, cfg] of Object.entries(BUILDINGS)) {
        const variants = cfg.walkable ? ['f0', 'f1', 'f2', 'f3'] : cfg.wall ? ['h', 'v', 'x'] : t === 'house' ? ['p0', 'p1', 'p2', 'p3', 'p0m', 'p1m', 'p2m', 'p3m'] : [''];
        for (const va of variants) this.warmQ.push([t, p.civ, p.color, p.age, va]);
      }
    }
    // idle time normally empties the queue (paintAhead); browsers without idle callbacks get one picture per quiet frame
    if (this.warmQ.length && typeof requestIdleCallback !== 'function' && performance.now() - t0 < 6) this.warmOne(g);
  }
  private warmOne(g: Game) {
    const [t, civ, color, age, va] = this.warmQ.shift()!;
    if (!g.s.players.some((p) => p.civ === civ && p.age === age)) return; // that age has passed
    buildingSprite(t, civ, color, 0, va, age); buildingShadow(t, civ, va, age);
  }
  private paint(g: Game, cam: Camera, alpha: number, o: DrawOpts) {
    const ctx = this.ctx, gfx = this.gfx;
    this.frame++;
    const now = o.realTime;
    unitStripTick(g.s.time); // strips not drawn for a while (game time) are let go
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
    const v = this.view;
    v.vx = cam.x - v.camX; v.vy = cam.y - v.camY; v.camX = cam.x; v.camY = cam.y;
    v.cx0 = (vx0 / CH) | 0; v.cy0 = (vy0 / CH) | 0; v.cx1 = cx1; v.cy1 = cy1; v.far = farLod; v.ok = true;
    for (let cy = (vy0 / CH) | 0; cy <= cy1; cy++) for (let cx = (vx0 / CH) | 0; cx <= cx1; cx++) {
      const c = this.chunk(g, cx, cy, farLod, deadline) ?? (farLod ? this.near : this.far).get(cy * CHN + cx)?.c;
      // snap both edges to device pixels so neighbouring chunks share their border exactly
      const dpr = this.dpr, dx = Math.round((ox + cx * cs) * dpr) / dpr, dy = Math.round((oy + cy * cs) * dpr) / dpr;
      const dw = Math.round((ox + (cx + 1) * cs) * dpr) / dpr - dx, dh = Math.round((oy + (cy + 1) * cs) * dpr) / dpr - dy;
      if (c) ctx.drawImage(c, dx, dy, dw, dh);
      else { ctx.fillStyle = '#56763f'; ctx.fillRect(dx, dy, dw, dh); }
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
    // scars where stones landed
    for (let i = this.fx.length - 1; i >= 0; i--) {
      const e = this.fx[i];
      if (e.kind !== 'crater') continue;
      const age = now - e.t;
      if (age > 5) { this.fx.splice(i, 1); continue; }
      if (e.x < vx0 - 1 || e.x > vx1 + 1 || e.y < vy0 - 1 || e.y > vy1 + 1 || !vis[(e.y | 0) * W + (e.x | 0)]) continue;
      const gx = sx(e.x), gy = sy(e.y), r = ts * Math.min(0.34, 0.12 + age * 1.6);
      ctx.globalAlpha = Math.min(1, (5 - age) / 2) * 0.5;
      ctx.fillStyle = '#3b3026'; ctx.beginPath(); ctx.ellipse(gx, gy, r, r * 0.45, 0, 0, 6.3); ctx.fill();
      ctx.fillStyle = '#6b5a44'; ctx.beginPath(); ctx.ellipse(gx - r * 0.2, gy - r * 0.08, r * 0.55, r * 0.22, 0, 0, 6.3); ctx.fill();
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
      this.blitUnit(unitStrip(e.utype, e.color ?? '#888888', e.rank ?? 0, 'death', '', false, e.civ ?? ''), e.utype, df, x, y, k, left);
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
      if (b.x + b.w < vx0 - 1 || b.x > vx1 + 1 || b.y + b.h < vy0 - 2 || b.y > vy1 + 4) continue;
      if (b.owner !== 0 && !(b.seen & 1)) continue;
      // a gate in a north-south wall goes over the wall segment below it, whose stakes reach up into the gate's tile
      const cfgB = BUILDINGS[b.type];
      list.push({ y: cfgB.walkable ? -1 : b.y + b.h - 0.01 + (cfgB.gate && this.wallVariant(g, b) === 'v' ? 1.02 : 0), b });
    }
    for (const u of s.units) {
      if (u.inside || u.dead || u.x < vx0 - 1 || u.x > vx1 + 1 || u.y < vy0 - 1 || u.y > vy1 + 2) continue;
      if (u.owner !== 0 && !vis[(u.y | 0) * W + (u.x | 0)]) continue;
      list.push({ y: u.py + (u.y - u.py) * alpha, u });
    }
    list.sort((a, b) => a.y - b.y);
    this.drawn = list.length;
    // ruins of fallen buildings lie on the ground for a while, until something is built over them
    for (let i = this.ruins.length - 1; i >= 0; i--) {
      const r = this.ruins[i], c = BUILDINGS[r.type], age = s.time - r.t;
      let built = false;
      for (let dy = 0; dy < c.h && !built; dy++) for (let dx = 0; dx < c.w; dx++) if (g.tileB[(r.y + dy) * W + r.x + dx]) { built = true; break; }
      if (age > RUIN_LIFE || built) { this.ruins.splice(i, 1); continue; }
      if (r.x + c.w < vx0 - 1 || r.x > vx1 + 1 || r.y + c.h < vy0 - 2 || r.y > vy1 + 4 || !exp[r.y * W + r.x]) continue;
      // a ruin is news: it appears only once the player has had eyes on the spot
      if (!r.seen) { for (let dy = 0; dy < c.h && !r.seen; dy++) for (let dx = 0; dx < c.w; dx++) if (vis[(r.y + dy) * W + r.x + dx]) { r.seen = true; break; } if (!r.seen) continue; }
      const bt = btop(r.type);
      ctx.globalAlpha = Math.min(1, (RUIN_LIFE - age) / 20);
      ctx.drawImage(ruinSprite(r.type, r.civ, r.age, r.variant), sx(r.x), sy(r.y) - bt * k, c.w * ts, (c.h * TILE + bt) * k);
      ctx.globalAlpha = 1;
    }
    // cast shadows go down first, so a building's shadow lies on the ground and never on its neighbour
    if (gfx.shadows && ts >= 13) {
      ctx.globalAlpha = 0.3;
      for (const e of list) {
        const b = e.b;
        if (!b || b.progress < 1) continue;
        const cfg = BUILDINGS[b.type];
        if (cfg.wall || cfg.walkable) continue;
        const bt = btop(b.type);
        ctx.drawImage(buildingShadow(b.type, s.players[b.owner].civ, b.type === 'house' ? this.houseVariant(g, b.x, b.y) : '', s.players[b.owner].age), sx(b.x), sy(b.y) - bt * k, (b.w * TILE + shadowPad(b.type)) * k, (b.h * TILE + bt) * k);
      }
      ctx.globalAlpha = 1;
    }
    this.hidden.length = 0; this.occImg.clear();
    let li = 0;
    const flush = (limit: number) => { while (li < list.length && list[li].y < limit) { const e = list[li++]; if (e.b) this.drawBuilding(g, e.b, o, sx, sy, ts, anim, colors); else this.drawUnit(g, e.u!, e.y, o, sx, sy, ts, alpha, anim, colors); } };
    if (!farLod) {
      const tx0 = Math.max(0, vx0 - 2), tx1 = Math.min(W - 1, vx1 + 1), ty1 = Math.min(H - 1, vy1 + 3);
      const sway = gfx.envAnim, dmap = this.forestDepth(g);
      for (let ty = Math.max(0, vy0 - 1); ty <= ty1; ty++) {
        flush(ty + 0.8);
        const row = ty * W;
        for (let tx = tx0; tx <= tx1; tx++) {
          const i = row + tx;
          if (s.treeKind[i] !== 1 || !exp[i]) continue;
          const L = treeLook(tx, ty, dmap[i]);
          const sw = sway ? [-1, 0, 1, 0][Math.floor(anim * 1.15 + tx * 0.37 + ty * 0.23) & 3] : 0;
          ctx.drawImage(treeSprite(L.v, sw, gfx.shadows, L.deep), sx(tx + 0.5) + (L.ox - TREE_FOOT.x * L.s) * k, sy(ty + 0.8) + (L.oy - TREE_FOOT.y * L.s) * k, TREE_W * L.s * k, TREE_H * L.s * k);
          // undergrowth along the margin of the wood, in front of the trunk
          if (L.shrub >= 0) ctx.drawImage(shrubSprite(L.shrub, gfx.shadows), sx(tx) + (2 + L.ox * 0.6) * k, sy(ty) + 10 * k, ts, ts);
        }
      }
    }
    flush(1e9);
    if (this.hidden.length) this.seeThrough(g, sx, sy, k, anim);

    // projectiles. Each is followed from where it was first seen, so its flight is a true arc
    // (high in the middle); one that was in flight last frame and is gone now has landed.
    const gen = ++this.flyGen;
    for (const p of s.projectiles) {
      const f = this.flying.get(p), a = Math.atan2(p.ty - p.y, p.tx - p.x);
      if (f) { f.gen = gen; f.x = p.tx; f.y = p.ty; f.a = a; }
      else this.flying.set(p, { gen, x: p.tx, y: p.ty, a, x0: p.px, y0: p.py, j: p.fromBuilding ? ((this.flyN++ * 5) % 7) / 3 - 1 : 0 });
    }
    for (const [p, f] of this.flying) {
      if (f.gen === gen) continue;
      this.flying.delete(p);
      if (!gfx.particles || p.kind === 'rock') continue;
      // it lands at the target's feet: scatter it a little so the shafts do not hide under him
      const j = (p.srcId * 7 + Math.round(f.x * 13)) % 11;
      if (this.fx.length < 380) this.fx.push({ kind: 'stuck', x: f.x + (j - 5) * 0.05 - Math.cos(f.a) * 0.25, y: f.y + 0.18 + (j % 3) * 0.06, t: now, a: f.a, rank: p.kind === 'bolt' ? 1 : 0 });
    }
    if (s.projectiles.length) this.drawProjectiles(g, alpha, sx, sy, ts, vx0, vy0, vx1, vy1, now);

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
      if (e.kind === 'death' || e.kind === 'stuck' || e.kind === 'crater') continue;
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
    if (s.settings.fog && !s.settings.dev.revealed) {
      this.updateFog(g); ctx.drawImage(this.fog, ox, oy, W * ts, H * ts);
      // the scaled fog fades out over the map's last pixel: cover the rim so no strip of ground shows through
      ctx.fillStyle = '#07090e';
      const ex = ox + W * ts, ey = oy + H * ts;
      if (ex < cw + 2) ctx.fillRect(ex - 1.5, 0, cw - ex + 2, chh); if (ey < chh + 2) ctx.fillRect(0, ey - 1.5, cw, chh - ey + 2);
      if (ox > -2) ctx.fillRect(0, 0, ox + 1.5, chh); if (oy > -2) ctx.fillRect(0, 0, cw, oy + 1.5);
    }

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
      const bt = btop(gh.type);
      ctx.drawImage(buildingSprite(gh.type, s.players[0].civ, colors[0], 0, '', s.players[0].age), sx(gh.x), sy(gh.y) - bt * k, cfg.w * ts, (cfg.h * TILE + bt) * k);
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
  /** Which of the four crops a field at (x, y) grows: hashed from its position, then turned to differ from the fields to its left and above. */
  private farmVariant(g: Game, x: number, y: number, depth: number): number {
    let v = Math.floor(hash2(x, y, 57) * 4) & 3;
    if (depth > 6) return v;
    const taken: number[] = [];
    for (const [tx, ty] of [[x - 1, y + 1], [x + 1, y - 1], [x - 1, y - 1]]) {
      if (tx < 0 || ty < 0 || tx >= W || ty >= H) continue;
      const id = g.tileB[ty * W + tx], nb = id ? g.buildings.get(id) : undefined;
      if (nb && nb.type === 'farm' && (nb.x < x || nb.y < y)) taken.push(this.farmVariant(g, nb.x, nb.y, depth + 1));
    }
    for (let i = 0; i < 3 && taken.includes(v); i++) v = (v + 1) & 3;
    return v;
  }
  /** Which of the four house plans (and whether mirrored) stands at (x, y): hashed from the position, then turned to differ from the house to its left and the one above. */
  private houseVariant(g: Game, x: number, y: number, depth = 0): string {
    let v = Math.floor(hash2(x, y, 73) * 4) & 3;
    const m = hash2(x, y, 74) > 0.5 ? 'm' : '';
    if (depth > 6) return 'p' + v + m;
    const taken: number[] = [];
    for (const [tx, ty] of [[x - 1, y], [x, y - 1], [x - 1, y + 1]]) {
      if (tx < 0 || ty < 0 || tx >= W || ty >= H) continue;
      const id = g.tileB[ty * W + tx], nb = id ? g.buildings.get(id) : undefined;
      if (nb && nb.type === 'house' && (nb.x < x || nb.y < y)) taken.push(+this.houseVariant(g, nb.x, nb.y, depth + 1)[1]);
    }
    for (let i = 0; i < 3 && taken.includes(v); i++) v = (v + 1) & 3;
    return 'p' + v + m;
  }
  private drawBuilding(g: Game, b: Building, o: DrawOpts, sx: (x: number) => number, sy: (y: number) => number, ts: number, now: number, colors: string[]) {
    const ctx = this.ctx, gfx = this.gfx, k = ts / TILE;
    const cfg = BUILDINGS[b.type], civ = g.s.players[b.owner].civ, color = colors[b.owner], age = g.s.players[b.owner].age;
    const BTOP = btop(b.type), dx = sx(b.x), dy = sy(b.y) - BTOP * k, dw = b.w * ts, dh = (b.h * TILE + BTOP) * k;
    const small = ts < 13;
    if (b.progress < 1) {
      // the building goes up in visible stages
      const stage = b.progress < 0.25 ? 0 : b.progress < 0.62 ? 1 : 2;
      const img = constructionSprite(b.type, civ, color, stage, age, b.type === 'house' ? this.houseVariant(g, b.x, b.y) : '');
      ctx.drawImage(img, dx, dy, dw, dh);
      if (this.hidden.length) this.occImg.set(b.id, img);
      bar(ctx, dx + dw * 0.1, sy(b.y + b.h) - 6, dw * 0.8, 4, b.progress, '#e8c04a');
    } else {
      const f = b.hp / buildingMaxHp(g, b);
      const dmg = cfg.wall ? (f < 0.4 ? 1 : 0) : f < 0.33 ? 2 : f < 0.66 ? 1 : 0;
      // farms: one of four fields chosen from a hash of the position, never the same as the field
      // beside or above it; stubble once worked out
      const variant = cfg.wall ? this.wallVariant(g, b) : b.type === 'farm' ? 'f' + this.farmVariant(g, b.x, b.y, 0) + (b.food <= 0 ? 'e' : '') : b.type === 'house' ? this.houseVariant(g, b.x, b.y) : '';
      const img = buildingSprite(b.type, civ, color, dmg, variant, age);
      ctx.drawImage(img, dx, dy, dw, dh);
      if (this.hidden.length) this.occImg.set(b.id, img); // a unit behind it is waiting to be shown through it
      if (!small && !cfg.wall && !cfg.walkable) {
        const meta = buildingMeta(b.type, civ, age, variant);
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
        // damage: fires burning on the roofs and wall tops of the drawing itself, smoke drifting downwind
        if (dmg > 0 && gfx.particles) {
          const spots = meta.fire ?? [];
          const nf = Math.min(spots.length, dmg === 2 ? 3 : 1);
          for (let q = 0; q < nf; q++) {
            const [mx, my] = spots[(q * 2 + (b.id % 2)) % spots.length], fx = dx + mx * k, fy = dy + my * k, big = dmg === 2 ? 1.15 : 0.85;
            for (let i = 0; i < 5; i++) {
              const p = (now * 0.3 + i / 5 + q * 0.17 + (b.id % 5) * 0.07) % 1, fade = Math.min(1, p * 8) * (1 - p);
              ctx.fillStyle = `rgba(38,34,32,${(fade * 0.5).toFixed(3)})`;
              ctx.beginPath(); ctx.arc(fx + p * ts * 1.2 + Math.sin(p * 5 + i + q) * ts * 0.07, fy - ts * 0.35 - p * ts * 1.7, ts * (0.1 + p * 0.36), 0, 6.3); ctx.fill();
            }
            ctx.fillStyle = 'rgba(255,140,40,0.2)'; ctx.beginPath(); ctx.ellipse(fx, fy - ts * 0.08, ts * 0.3 * big, ts * 0.16 * big, 0, 0, 6.3); ctx.fill();
            for (let i = 0; i < 3; i++) {
              const ph = now * (9 + i * 3.3) + i * 2.1 + b.id + q * 1.7, fh = ts * (0.3 + 0.08 * Math.sin(ph)) * big * (i === 1 ? 1.2 : 0.85), wx = (i - 1) * ts * 0.09 * big + Math.sin(ph * 0.7) * ts * 0.02;
              ctx.fillStyle = '#ff7a1a'; ctx.beginPath(); ctx.ellipse(fx + wx, fy - fh * 0.45, ts * 0.075 * big, fh * 0.5, Math.sin(ph) * 0.12, 0, 6.3); ctx.fill();
              ctx.fillStyle = '#ffd34a'; ctx.beginPath(); ctx.ellipse(fx + wx, fy - fh * 0.3, ts * 0.035 * big, fh * 0.28, 0, 0, 6.3); ctx.fill();
            }
          }
        }
      }
      if (b.bell && !small) {
        // the bell is ringing: rings of sound spreading from the tower
        const bm = buildingMeta(b.type, civ, age).bell, cx = bm ? dx + bm[0] * k : dx + dw * 0.8, cy = bm ? dy + bm[1] * k : dy + BTOP * k * 0.75;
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
  /**
   * Is this unit standing behind a building that will be drawn over it? Only the few tiles just
   * south of him are looked at (the tallest building, the castle, rises about three and a half
   * tiles above its footprint), so the test costs a handful of array reads per unit.
   */
  private behind(g: Game, u: Unit, yy: number, x: number, y: number, k: number, color: string, strip: string, tool: string, frame: number, face: number) {
    const tb = g.tileB, tx = u.x | 0, ty = u.y | 0;
    let bs: number[] | null = null;
    for (let dy = 0; dy <= 4; dy++) {
      const yv = ty + dy;
      if (yv >= H) break;
      for (let dx = -1; dx <= 1; dx++) {
        const xv = tx + dx;
        if (xv < 0 || xv >= W) continue;
        const id = tb[yv * W + xv];
        if (!id || (bs && bs.includes(id))) continue;
        const b = g.buildings.get(id);
        if (!b) continue;
        const cfg = BUILDINGS[b.type];
        if (cfg.walkable || b.y + b.h - 0.01 <= yy) continue; // flat, or drawn before him
        // does the picture reach up over him? (his head is about 1.4 tiles above his feet)
        const top = b.y - btop(b.type) / TILE;
        if (yy < top || yy - 1.45 > b.y + b.h || u.x + 0.6 < b.x || u.x - 0.6 > b.x + b.w) continue;
        (bs ??= []).push(id);
      }
    }
    // trees: a crown stands about two and a half tiles tall above its foot (row + 0.8)
    const tk = g.s.treeKind, exp = g.s.explored;
    for (let dy = 0; dy <= 2; dy++) {
      const yv = ty + dy;
      if (yv >= H || yv + 0.8 <= yy) continue;
      for (let dx = -1; dx <= 1; dx++) {
        const xv = tx + dx, i = yv * W + xv;
        if (xv < 0 || xv >= W || tk[i] !== 1 || !exp[i] || Math.abs(xv + 0.5 - u.x) > 1.1) continue;
        (bs ??= []).push(-1 - i);
      }
    }
    if (!bs) return;
    const left = face < 0;
    this.hidden.push({ img: unitStrip(u.type, color, u.rank, strip, tool, false, u.owner >= 0 ? g.s.players[u.owner].civ : ''), type: u.type, frame, x, y, left, color, bs });
  }

  /**
   * The parts of units that buildings hide, drawn over the buildings as a soft silhouette in the
   * owner's colour: the unit's frame is filled with the colour and cut to the building's own
   * opaque pixels, so only what is really hidden shows. Hidden units are those just north
   * of a building or at the edge of a wood.
   */
  private seeThrough(g: Game, sx: (x: number) => number, sy: (y: number) => number, k: number, anim: number) {
    const ctx = this.ctx, d = this.dpr, dmap = this.forestDepth(g);
    const sc = this.scratch ??= document.createElement('canvas'), mk = this.scratchM ??= document.createElement('canvas');
    // Everyone is done in one go on a shared sheet, one cell each: reading back a canvas that was
    // just drawn to is the expensive part, and this way it happens twice a frame, not twice a unit.
    let cellW = 0, cellH = 0;
    for (const h of this.hidden) { const G = unitGeom(h.type); cellW = Math.max(cellW, Math.ceil(G.w * k * d)); cellH = Math.max(cellH, Math.ceil(G.h * k * d)); }
    cellW += 2; cellH += 2; // a gap, so smoothing never bleeds between neighbours
    const cols = Math.max(1, Math.min(this.hidden.length, Math.floor(2048 / cellW))), rows = Math.ceil(this.hidden.length / cols);
    for (const c of [sc, mk]) if (c.width < cols * cellW || c.height < rows * cellH) { c.width = Math.max(c.width, cols * cellW); c.height = Math.max(c.height, rows * cellH); }
    const x = sc.getContext('2d')!, m = mk.getContext('2d')!, usedW = cols * cellW, usedH = rows * cellH;
    m.setTransform(1, 0, 0, 1, 0, 0); m.clearRect(0, 0, usedW, usedH);
    x.setTransform(1, 0, 0, 1, 0, 0); x.globalCompositeOperation = 'source-over'; x.clearRect(0, 0, usedW, usedH);
    const at: number[][] = [];
    const byColor = new Map<string, number[]>();
    this.hidden.forEach((h, n) => {
      const G = unitGeom(h.type), cw = Math.ceil(G.w * k * d), ch = Math.ceil(G.h * k * d), ox = (n % cols) * cellW, oy = ((n / cols) | 0) * cellH;
      const cx = h.x - (h.left ? G.w - G.fx : G.fx) * k, cy = h.y - G.fy * k;
      // the mask: the part of every occluder's picture that falls in his cell (a building, or a tree: negative id = -1 - tile)
      let any = false;
      for (const id of h.bs) {
        let img: HTMLCanvasElement | undefined, ix: number, iy: number, iw: number, ih: number;
        if (id < 0) {
          const i = -1 - id, tx = i % W, ty = (i / W) | 0, L = treeLook(tx, ty, dmap[i]);
          const sw = this.gfx.envAnim ? [-1, 0, 1, 0][Math.floor(anim * 1.15 + tx * 0.37 + ty * 0.23) & 3] : 0;
          img = treeSprite(L.v, sw, this.gfx.shadows, L.deep);
          ix = sx(tx + 0.5) + (L.ox - TREE_FOOT.x * L.s) * k; iy = sy(ty + 0.8) + (L.oy - TREE_FOOT.y * L.s) * k; iw = TREE_W * L.s * k; ih = TREE_H * L.s * k;
        } else {
          img = this.occImg.get(id); const b = g.buildings.get(id);
          if (!img || !b) continue;
          const bt = btop(b.type);
          ix = sx(b.x); iy = sy(b.y) - bt * k; iw = b.w * TILE * k; ih = (b.h * TILE + bt) * k;
        }
        const px = (ix - cx) * d, py = (iy - cy) * d, pw = iw * d, ph = ih * d;
        const x0 = Math.max(0, px), y0 = Math.max(0, py), x1 = Math.min(cw, px + pw), y1 = Math.min(ch, py + ph);
        if (x1 - x0 < 1 || y1 - y0 < 1) continue;
        const fx = img.width / pw, fy = img.height / ph;
        m.drawImage(img, (x0 - px) * fx, (y0 - py) * fy, (x1 - x0) * fx, (y1 - y0) * fy, ox + x0, oy + y0, x1 - x0, y1 - y0);
        any = true;
      }
      if (!any) return;
      if (h.left) x.setTransform(-1, 0, 0, 1, ox + cw, oy); else x.setTransform(1, 0, 0, 1, ox, oy);
      x.drawImage(h.img, h.frame * G.w * SS, 0, G.w * SS, G.h * SS, 0, 0, cw, ch);
      at.push([ox, oy, cw, ch, cx, cy]);
      let l = byColor.get(h.color); if (!l) byColor.set(h.color, l = []); l.push(ox, oy);
    });
    if (!at.length) return;
    // tint each cell with its owner's colour (only where there is a figure), then cut the sheet to the mask
    x.setTransform(1, 0, 0, 1, 0, 0);
    x.globalCompositeOperation = 'source-atop';
    for (const [col, l] of byColor) { x.fillStyle = shade(col, 0.25); for (let i = 0; i < l.length; i += 2) x.fillRect(l[i], l[i + 1], cellW, cellH); }
    x.globalCompositeOperation = 'destination-in'; x.drawImage(mk, 0, 0, usedW, usedH, 0, 0, usedW, usedH);
    x.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 0.55;
    for (const [ox, oy, cw, ch, cx, cy] of at) ctx.drawImage(sc, ox, oy, cw, ch, cx, cy, cw / d, ch / d);
    ctx.globalAlpha = 1;
  }

  /**
   * Arrows, bolts and stones in flight, batched into a few paths. Arrows fly a shallow arc with a
   * faint streak behind; a wall's volley fans out a little mid-flight and closes on the target.
   * Stones climb higher, tumble, look bigger near the top of the arc, and their shadow tracks the
   * ground beneath them.
   */
  private drawProjectiles(g: Game, alpha: number, sx: (x: number) => number, sy: (y: number) => number, ts: number, vx0: number, vy0: number, vx1: number, vy1: number, now: number) {
    const ctx = this.ctx, vis = g.visible, shadows = this.gfx.shadows;
    const lw = Math.max(1, ts * 0.045);
    // where a projectile is drawn at a point of its flight: ground position plus height and fan-out
    const at = (x: number, y: number, ux: number, uy: number, h: number, off: number, out: number[]) => { out[0] = sx(x - uy * off); out[1] = sy(y + ux * off - h); };
    const A = [0, 0], B = [0, 0], C = [0, 0];
    const streak = new Path2D(), shaft = new Path2D(), bolt = new Path2D(), head = new Path2D(), fl = new Path2D(), gnd = new Path2D();
    let rocks = 0;
    for (const p of g.s.projectiles) {
      const x = p.px + (p.x - p.px) * alpha, y = p.py + (p.y - p.py) * alpha;
      if (x < vx0 - 1 || x > vx1 + 1 || y < vy0 - 1 || y > vy1 + 2 || !vis[(y | 0) * W + (x | 0)]) continue;
      if (p.kind === 'rock') { rocks++; continue; }
      const f = this.flying.get(p);
      const x0 = f ? f.x0 : x, y0 = f ? f.y0 : y, j = f ? f.j : 0;
      const tot = Math.max(0.5, Math.hypot(p.tx - x0, p.ty - y0)), rem = Math.hypot(p.tx - x, p.ty - y);
      const ux = rem > 1e-3 ? (p.tx - x) / rem : 1, uy = rem > 1e-3 ? (p.ty - y) / rem : 0;
      const H = p.kind === 'bolt' ? Math.min(0.5, tot * 0.045) : Math.min(1.3, tot * 0.1);
      const hAt = (q: number) => 4 * H * q * (1 - q), oAt = (q: number) => j * 0.42 * Math.sin(Math.PI * q);
      const q = Math.max(0, Math.min(1, 1 - rem / tot));
      at(x, y, ux, uy, hAt(q), oAt(q), A);
      // a little way back along the flight gives the shaft's angle; further back, the streak's tail
      const d1 = Math.min(0.25, q * tot), q1 = q - d1 / tot;
      at(x - ux * d1, y - uy * d1, ux, uy, hAt(q1), oAt(q1), B);
      const d2 = Math.min(0.9, q * tot), q2 = q - d2 / tot;
      at(x - ux * d2, y - uy * d2, ux, uy, hAt(q2), oAt(q2), C);
      let dx = A[0] - B[0], dy = A[1] - B[1];
      const dl = Math.hypot(dx, dy);
      if (dl < 1e-3) { dx = ux; dy = uy * 0.8; } else { dx /= dl; dy /= dl; }
      const len = ts * (p.kind === 'bolt' ? 0.26 : 0.38), tx = A[0] - dx * len, ty = A[1] - dy * len;
      if (d2 > 0.05) { streak.moveTo(C[0], C[1]); streak.lineTo(tx, ty); }
      const sp = p.kind === 'bolt' ? bolt : shaft;
      sp.moveTo(tx, ty); sp.lineTo(A[0], A[1]);
      const hw = ts * 0.045;
      head.moveTo(A[0] + dx * ts * 0.09, A[1] + dy * ts * 0.09); head.lineTo(A[0] - dy * hw, A[1] + dx * hw); head.lineTo(A[0] + dy * hw, A[1] - dx * hw); head.closePath();
      fl.moveTo(tx, ty); fl.lineTo(tx + dx * len * 0.28, ty + dy * len * 0.28);
      if (shadows) { const gx = sx(x - uy * oAt(q)), gy = sy(y + ux * oAt(q)); gnd.moveTo(gx + ts * 0.1, gy); gnd.ellipse(gx, gy, ts * 0.1, ts * 0.035, 0, 0, 6.3); }
    }
    if (shadows) { ctx.fillStyle = 'rgba(0,0,0,0.2)'; ctx.fill(gnd); }
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(255,248,230,0.32)'; ctx.lineWidth = Math.max(1, ts * 0.05); ctx.stroke(streak);
    ctx.lineCap = 'butt';
    ctx.strokeStyle = '#2a1f14'; ctx.lineWidth = lw + 1; ctx.stroke(shaft); ctx.stroke(bolt); // a dark edge keeps shafts visible on light ground
    ctx.strokeStyle = '#e2d3ae'; ctx.lineWidth = lw; ctx.stroke(shaft);
    ctx.strokeStyle = '#6a5034'; ctx.stroke(bolt);
    ctx.fillStyle = '#d4d9de'; ctx.fill(head);
    ctx.strokeStyle = '#fbf6ea'; ctx.lineWidth = Math.max(1.2, ts * 0.07); ctx.stroke(fl);
    if (!rocks) return;
    for (const p of g.s.projectiles) {
      if (p.kind !== 'rock') continue;
      const x = p.px + (p.x - p.px) * alpha, y = p.py + (p.y - p.py) * alpha;
      if (x < vx0 - 1 || x > vx1 + 1 || y < vy0 - 1 || y > vy1 + 4 || !vis[(y | 0) * W + (x | 0)]) continue;
      const f = this.flying.get(p), x0 = f ? f.x0 : x, y0 = f ? f.y0 : y;
      const tot = Math.max(0.5, Math.hypot(p.tx - x0, p.ty - y0)), q = Math.max(0, Math.min(1, 1 - Math.hypot(p.tx - x, p.ty - y) / tot));
      const H = Math.min(3.2, 0.8 + tot * 0.3), h = 4 * H * q * (1 - q);
      if (shadows) { const r = ts * 0.17 * (1 - (h / (H + 1)) * 0.45); ctx.fillStyle = `rgba(0,0,0,${(0.32 - h * 0.05).toFixed(3)})`; ctx.beginPath(); ctx.ellipse(sx(x), sy(y), r, r * 0.42, 0, 0, 6.3); ctx.fill(); }
      const px = sx(x), py = sy(y - h), r = ts * (0.14 + h * 0.012), rot = now * 9 + p.srcId;
      ctx.fillStyle = '#2b2825'; ctx.beginPath(); ctx.arc(px, py, r + 1, 0, 6.3); ctx.fill();
      ctx.fillStyle = '#5d5853'; ctx.beginPath(); ctx.arc(px, py, r, 0, 6.3); ctx.fill();
      ctx.fillStyle = '#86807a'; ctx.beginPath(); ctx.arc(px + Math.cos(rot) * r * 0.35, py + Math.sin(rot) * r * 0.35, r * 0.42, 0, 6.3); ctx.fill(); // a lighter facet turning as it tumbles
      ctx.fillStyle = 'rgba(255,255,255,0.22)'; ctx.beginPath(); ctx.arc(px - r * 0.35, py - r * 0.35, r * 0.3, 0, 6.3); ctx.fill();
    }
  }

  /** One unit frame from its strip; units facing left use the strip's cached mirror image. */
  private blitUnit(img: HTMLCanvasElement, type: string, frame: number, x: number, y: number, k: number, left: boolean) {
    const ctx = this.ctx, G = unitGeom(type), cw = G.w * SS, ch = G.h * SS;
    if (!left) { ctx.drawImage(img, frame * cw, 0, cw, ch, x - G.fx * k, y - G.fy * k, G.w * k, G.h * k); return; }
    // the mirrored strip (cached) has the unit at w - fx in each cell
    ctx.drawImage(unitStripLeft(img, type), frame * cw, 0, cw, ch, x - (G.w - G.fx) * k, y - G.fy * k, G.w * k, G.h * k);
  }

  private drawUnit(g: Game, u: Unit, yy: number, o: DrawOpts, sx: (x: number) => number, sy: (y: number) => number, ts: number, alpha: number, now: number, colors: string[]) {
    const ctx = this.ctx, gfx = this.gfx, k = ts / TILE;
    const cfg = UNITS[u.type];
    const wx = u.px + (u.x - u.px) * alpha, y = sy(yy);
    let x = sx(wx), face = u.face;
    const color = u.owner >= 0 ? colors[u.owner] : '#888888', civ = u.owner >= 0 ? g.s.players[u.owner].civ : '';
    const sel = o.selected.has(u.id);
    const r = unitRadius(u.type) * ts;
    const small = ts < 13;
    const carrying = u.carry >= 1 && !!u.carryKind && u.order?.t === 'gather' && u.order.phase === 2;
    // the shadow usually comes baked into the strip; drawn apart when something must go between them
    const bake = gfx.shadows && !small && !sel && o.hover !== u.id;
    if (gfx.shadows && !small && !bake) ctx.drawImage(shadowBlob(), x - r * 1.35, y - r * 0.66, r * 3.6, r * 1.5);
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
        if (ord.t === 'gather' && ord.phase === 2) tool = carrying ? 'c:' + (u.carryKind === 'food' ? 'food' : u.carryKind) : '';
        if (ord.t === 'gather' && ord.phase === 3) tool = 'hatchet'; // cutting a way out of regrown forest
      }
      const full = gfx.unitAnim > 0;
      // struck: a short recoil away from the way he faces, and a spark where the blow lands
      let hs = this.hurt.get(u);
      if (!hs) this.hurt.set(u, hs = { hp: u.hp, t: -9 });
      else if (u.hp < hs.hp - 0.01) { hs.t = now; if (o.animate && gfx.particles && this.parts.length < 360) this.burst(wx, yy - (cfg.cls === 'cavalry' ? 0.75 : 0.5), 3, ['#fff3c4', '#ffffff', '#c23a2a'], 1.3, 0.22); }
      hs.hp = u.hp;
      if (full && now - hs.t < 0.16) x -= face * k * 1.8 * (1 - (now - hs.t) / 0.16);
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
      } else if (full && cfg.cls !== 'animal' && cfg.cls !== 'siege') {
        // standing easy: a slow breath, and now and then, out of step with his neighbours, he
        // shifts his weight, looks over his shoulder or leans on his weapon
        const act = ord ? 0 : idleAct(u.id, now);
        if (act === 1 || act === 3) { strip = 'idle'; frame = act === 1 ? 0 : 1; }
        else { if (act === 2) face = -face; if (Math.floor(now * 1.3 + u.id * 0.37) & 1) frame = 1; }
      }
      const baked = bake ? unitStripShadowed(u.type, color, u.rank, strip, tool, gfx.vetFx, face < 0, civ) : null;
      if (baked) { const G = unitGeom(u.type), cw = G.w * SS; if (stripStandIn) frame = 0; ctx.drawImage(baked, frame * cw, 0, cw, G.h * SS, x - (face < 0 ? G.w - G.fx : G.fx) * k, y - G.fy * k, G.w * k, G.h * k); }
      else {
        if (bake) ctx.drawImage(shadowBlob(), x - r * 1.35, y - r * 0.66, r * 3.6, r * 1.5); // no room in the cell for it
        this.blitUnit(unitStrip(u.type, color, u.rank, strip, tool, gfx.vetFx, civ), u.type, frame, x, y, k, face < 0);
      }
      this.behind(g, u, yy, x, y, k, color, strip, tool, frame, face);
      // dust kicked up by cavalry at speed
      if (full && o.animate && gfx.particles && cfg.cls === 'cavalry' && u.moving && ((this.frame + u.id) % 8 === 0) && this.parts.length < 300) {
        const wx = u.px + (u.x - u.px) * alpha - u.face * 0.32, wy = yy - 0.02;
        this.parts.push({ x: wx, y: wy, z: 0.05, vx: -u.face * (0.3 + Math.random() * 0.4), vy: (Math.random() - 0.5) * 0.3, vz: 0.5 + Math.random() * 0.6, life: 0, max: 0.45 + Math.random() * 0.3, color: Math.random() < 0.5 ? 'rgba(184,168,136,0.45)' : 'rgba(150,132,104,0.4)', size: 0.06 + Math.random() * 0.05, grav: 1.5, puff: true });
      }
      // monks at work
      if (cfg.cls === 'monk' && ord?.t === 'heal' && u.anim > 0 && gfx.particles) { ctx.strokeStyle = 'rgba(160,255,150,0.6)'; ctx.lineWidth = 1.5; const p = (now * 1.4 + u.id) % 1; ctx.beginPath(); ctx.ellipse(x, y, ts * (0.3 + p * 0.5), ts * (0.15 + p * 0.25), 0, 0, 6.3); ctx.stroke(); }
    }
    // rank insignia. Up close the soldier's own kit carries his rank (metal, cape, crest, plume,
    // the gold halo), so chevrons are kept for the unit under the cursor or selected; zoomed out,
    // where kit no longer reads, every veteran wears small ones.
    // Zoomed out the marks are single chevrons, their metal telling the rank, Gold's a size larger.
    const focus = sel || o.hover === u.id;
    if (u.rank > 0 && (focus || ts < CHEV_ZOOM)) {
      const kk = focus ? Math.max(3.6, ts * 0.13) : Math.max(2.4, ts * 0.09) * (u.rank === 3 ? 1.3 : 1), top = y - (small ? ts * 0.75 : ts * (cfg.cls === 'cavalry' ? 1.38 : 1.1)) - kk;
      const ch = this.chevrons(u.rank, kk, focus ? u.rank : 1), d = this.dpr;
      // one cached picture per rank and size, placed on whole device pixels (sharp, and no per-unit paths)
      ctx.drawImage(ch.c, Math.round((x - ch.ox) * d) / d, Math.round((top - ch.oy) * d) / d, ch.c.width / d, ch.c.height / d);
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

  /** n rank chevrons in one rank's metal at one size, drawn at device resolution; (ox, oy) is where (x, top) falls in it. */
  private chev = new Map<number, { c: HTMLCanvasElement; ox: number; oy: number }>();
  private chevDpr = 0;
  private chevrons(rank: number, kk0: number, n = rank) {
    if (this.chevDpr !== this.dpr) { this.chev.clear(); this.chevDpr = this.dpr; }
    const q = Math.round(kk0 * 20), key = (q * 4 + rank) * 4 + n;
    let e = this.chev.get(key);
    if (e) return e;
    if (this.chev.size > 96) this.chev.clear(); // zooming walks through sizes; keep the set small
    const kk = q / 20, d = this.dpr, lw = Math.max(2.4, kk * 0.7), pad = lw / 2 + 1;
    const ox = kk + pad, oy = kk * 0.5 + pad;
    const c = document.createElement('canvas');
    c.width = Math.ceil((2 * kk + 2 * pad) * d); c.height = Math.ceil((kk * 0.5 + (n - 1) * kk * 0.55 + 2 * pad) * d);
    const x = c.getContext('2d')!;
    x.setTransform(d, 0, 0, d, 0, 0); x.lineCap = 'butt'; x.lineJoin = 'miter';
    x.strokeStyle = '#1a1a1a'; x.lineWidth = lw;
    for (let pass = 0; pass < 2; pass++) {
      for (let k = 0; k < n; k++) { x.beginPath(); x.moveTo(ox - kk, oy + k * kk * 0.55); x.lineTo(ox, oy - kk * 0.5 + k * kk * 0.55); x.lineTo(ox + kk, oy + k * kk * 0.55); x.stroke(); }
      x.strokeStyle = RANK_COLORS[rank]; x.lineWidth = Math.max(1.2, kk * 0.34);
    }
    e = { c, ox, oy };
    this.chev.set(key, e);
    return e;
  }

  // ------------------------------------------------------------------ minimap
  drawMinimap(g: Game, cam: Camera, now: number) {
    const m = this.mini, x = m.getContext('2d')!;
    const s = g.s;
    if (now - this.miniBaseAt > 3) {
      this.miniBaseAt = now;
      const bx = this.miniBase.getContext('2d')!;
      const img = this.miniImg ??= bx.createImageData(W, H), px = new Uint32Array(img.data.buffer), t = g.map.terrain;
      const rgb = (r: number, gg: number, b: number) => 0xff000000 | (b << 16) | (gg << 8) | r; // RGBA bytes, little-endian
      const pal = [rgb(96, 152, 68), rgb(156, 130, 90), rgb(50, 108, 172), rgb(104, 164, 184), rgb(108, 104, 100), rgb(138, 98, 56), rgb(206, 190, 140)];
      const TREE = rgb(44, 100, 48), GOLD = rgb(242, 197, 49), STONE = rgb(190, 190, 195), tk = s.treeKind, tn = g.tileNode;
      for (let i = 0; i < N; i++) {
        let c = pal[t[i]];
        if (tk[i] === 1) c = TREE;
        else if (tn[i]) { const n = g.nodes.get(tn[i]); c = n?.type === 'gold' ? GOLD : n?.type === 'stone' ? STONE : c; }
        px[i] = c;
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
