// How every building is drawn. Buildings are solid blocks in an oblique view (see `blk` and the
// volume kit below): a front wall, a receding right-hand side wall in shade, and roofs whose
// planes are lit or hidden by the way they face. Everything is composed from a few pieces:
// `house` (a walled block with a gable, hip, pyramid or lean-to roof), `stoneBlock` (towers,
// keeps, curtains with battlements), `roundTower`, `chimney`, `box`, and the props. What the
// walls and roofs are made of comes from `look()`: the owner's civilization and age.
//
// A building is painted on two layers. `g` is the ground layer (yards, paving, fields):
// it lies flat and casts no shadow. `x` is the structure; its silhouette is what
// sprites.ts turns into the building's cast shadow.
import type { CivCfg } from '../config/civilizations';
import {
  type Ctx, shade, mix, line, circ, ell, rrect, poly, path, hash, PAL,
  masonry, cylinder, footing, merlons, slit, cobbles, planks, beam, roofing, door, windowAt, lancet, crate, barrel, sack, fence, banner,
} from './materials';

/** Extra pixels above the footprint for roofs, towers and keeps (the default; see `btop`). */
export const BTOP = 56;
/** Headroom of the buildings that rise higher than the rest: the castle dominates, the fortress is a clear second, the Town Center is the heart of the town. */
const TOPS: Record<string, number> = { castle: 104, fortress: 80, townCenter: 76 };
/** Headroom above the footprint of this building type's sprite (logical pixels). */
export function btop(type: string): number { return TOPS[type] ?? BTOP; }
/**
 * One mass of a building as it was drawn: a block (its front-left foot, width, depth, wall height,
 * and the roof on it), a round tower (`round` = radius, foot centre at x + w/2), or a north-south
 * curtain seen from above (`v`, running back from y to y - d). Construction sites and fires read these.
 */
export interface PlanPart { x: number; y: number; w: number; d: number; h: number; kind: 'wood' | 'stone'; roof?: RoofShape; r?: number; round?: number; v?: boolean; up?: boolean }
export interface BuildingMeta { flags: [number, number, number][]; smoke: [number, number][]; mill: [number, number, number] | null; bell?: [number, number]; plan?: PlanPart[]; /** where fires take hold on a damaged building: on its roofs and wall tops, largest masses first */ fire?: [number, number][] }
export interface Painter { x: Ctx; g: Ctx; civ: CivCfg; color: string; meta: BuildingMeta; W: number; H: number; base: number; age: number; top: number; /** set while drawing a mass that stands on another (turrets, an upper stage) */ up?: boolean }


// ------------------------------------------------------------------------------------ volume
// Buildings are solid blocks in an oblique view. A point at plan position u (across, to the
// right), d (depth, away from the viewer) and height z appears at (u + KX·d, -KY·d - z): the
// right-hand side of every block and the tops of roofs and walls are visible. Roof planes
// are lit from their facing (light from the upper left and above) and hidden when they face
// away, so the same few pieces give gables, hips, lean-tos and pyramids of any proportion.
export const KX = 0.5, KY = 0.72;
type V3 = [number, number, number];
/** A block on the ground: screen position of its front-left foot (x, y), width w, depth d, wall height h. */
export interface Blk { x: number; y: number; w: number; d: number; h: number }
/** Place a block at plan position (u, d) relative to an origin on the ground (ox, oy). */
export function blk(ox: number, oy: number, u: number, d: number, w: number, dd: number, h: number): Blk { return { x: ox + u + KX * d, y: oy - KY * d, w, d: dd, h }; }
const pr = (b: Blk, u: number, d: number, z: number): [number, number] => [b.x + u + KX * d, b.y - KY * d - z];
function pts3(b: Blk, vs: V3[]): number[] { const o: number[] = []; for (const v of vs) { const q = pr(b, v[0], v[1], v[2]); o.push(q[0], q[1]); } return o; }
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** Towards the viewer. A face whose outward normal points this way is visible. */
const VIEW: V3 = [KX, -1, KY];
/** Towards the light: from the west (screen left), the north (screen up) and above. */
const LIGHT: V3 = (() => { const v: V3 = [-0.55, 0.5, 0.8]; const l = Math.hypot(v[0], v[1], v[2]); return [v[0] / l, v[1] / l, v[2] / l] as V3; })();
/** Draw in the plane of a block's right-hand face: local x runs back along the depth, local y down from height z. */
function onSide(x: Ctx, b: Blk, z = b.h, u = b.w) { x.transform(KX, -KY, 0, 1, b.x + u, b.y - z); }

// ------------------------------------------------------------------------------------ looks by age
type WallKind = 'wattle' | 'logs' | 'frame' | 'stone';
type RoofKind = 'thatch' | 'tile' | 'turf' | 'shingle';
/** How a civilization builds in its owner's age: the parameters every structural piece reads. */
export interface Look { age: number; wall: WallKind; col: string; trim: string; plinth: number; roof: RoofKind; roofCol: string; pitch: number; glazed: boolean; carved: boolean; stone: string; shutters: string; turf: boolean; stepped: boolean }
/**
 * Dark Age: wattle and daub, rough posts and thatch (the Norse: turf). Feudal: timber framing on
 * stone footings, thatch on lesser buildings and tile on the greater. Castle Age: each
 * civilization's mature style. `major` marks the buildings that get the better roof first.
 */
export function look(p: Painter, major = false): Look {
  const st = p.civ.style, a = p.age, rs = st.roofShape;
  const stone = rs === 'turf' ? '#9a9388' : rs === 'pointed' ? '#b4ad9d' : PAL.stone;
  // French slate and German tile roofs are steep; English tile is moderate, Norse turf low
  const pitch = rs === 'steep' ? 1.6 : rs === 'pointed' ? 1.5 : rs === 'turf' ? 0.85 : 1;
  // the German lands: stepped gables on the greater buildings from the Feudal Age, on every one in the Castle Age
  const stepped = rs === 'steep' && (a === 2 || (a === 1 && major));
  const base = { age: a, stone, pitch, carved: rs === 'turf', turf: rs === 'turf', glazed: a > 0, shutters: '', stepped };
  if (rs === 'turf') {
    if (a === 0) return { ...base, wall: 'wattle', col: '#a48c66', trim: '#4f3b26', plinth: 0, roof: 'turf', roofCol: '#76884a' };
    if (a === 1) return { ...base, wall: 'logs', col: '#8a6a44', trim: '#4a3722', plinth: 0.12, roof: 'turf', roofCol: st.roof };
    return { ...base, wall: 'logs', col: st.wall, trim: st.trim, plinth: 0.22, roof: major ? 'shingle' : 'turf', roofCol: major ? '#6a4d32' : st.roof, pitch: major ? 1.05 : pitch };
  }
  const thatchPitch = Math.max(pitch, 1.15) + 0.1;
  // Dark Age: limewashed daub on a low stone footing (French), dark oak and steep thatch (German), ochre daub (English)
  if (a === 0) return { ...base, wall: 'wattle', col: rs === 'pointed' ? '#cdc4ac' : rs === 'steep' ? '#ad9a78' : '#bba67f', trim: rs === 'steep' ? '#3a2a1a' : '#4e3a26', plinth: rs === 'pointed' ? 0.18 : 0, roof: 'thatch', roofCol: rs === 'steep' ? '#b39a52' : PAL.thatch, pitch: thatchPitch };
  if (a === 1) {
    const tile = rs === 'pointed' ? '#5b6a80' : rs === 'steep' ? '#7a4e36' : '#a45a36';
    return { ...base, wall: 'frame', col: mix(st.wall, '#c8b48e', 0.35), trim: st.trim, plinth: rs === 'pointed' ? 0.45 : 0.3, roof: major ? 'tile' : 'thatch', roofCol: major ? tile : PAL.thatch, pitch: major ? pitch : thatchPitch, shutters: '#6d4c2c' };
  }
  if (rs === 'pointed') return { ...base, wall: 'stone', col: st.wall, trim: st.trim, plinth: 0, roof: 'tile', roofCol: st.roof };
  return { ...base, wall: 'frame', col: st.wall, trim: st.trim, plinth: rs === 'steep' ? 0.42 : 0.12, roof: 'tile', roofCol: st.roof, shutters: p.color };
}

// ------------------------------------------------------------------------------------ wall surfaces
/**
 * A wall surface in local coordinates (0, 0)-(w, h). sx is how much the surface is squeezed
 * across on screen (KX on a side face), so posts and blocks keep a sensible screen size.
 * upper: a gable triangle (no plinth, no sill).
 */
function wallTex(x: Ctx, L: Look, w: number, h: number, seed: number, sx = 1, upper = false) {
  const ph = upper || L.wall === 'stone' ? 0 : Math.round(h * L.plinth), fh = h - ph, k = 1 / sx;
  if (L.wall === 'stone') {
    masonry(x, 0, 0, w, h, L.col, seed, 4, k);
    if (!upper) for (let i = 0; i * 4 < h; i++) { x.fillStyle = shade(L.col, i % 2 ? 0.2 : 0.1); x.fillRect(0, i * 4, (i % 2 ? 4.4 : 2.8) * k, 3.6); }
  } else if (L.wall === 'logs') {
    planks(x, 0, 0, w, fh, L.col, seed, false, 3.3);
    for (let r = 0; r * 3.3 < fh; r++) { x.fillStyle = 'rgba(0,0,0,0.22)'; x.fillRect(0, r * 3.3 + 2.4, w, 0.9); if (hash(seed + r, 4) > 0.55) { x.fillStyle = 'rgba(40,26,12,0.4)'; x.fillRect(hash(r, seed) * w, r * 3.3 + 1, 1.2 * k, 1.2); } }
    // corner posts, notched
    if (!upper) for (const px of [0, w - 2.2 * k]) { x.fillStyle = shade(L.trim, 0.05); x.fillRect(px, 0, 2.2 * k, fh); x.fillStyle = 'rgba(255,255,255,0.12)'; x.fillRect(px, 0, 0.6 * k, fh); }
  } else if (L.wall === 'wattle') {
    // daub over woven hazel, patched and weathered; rough-hewn posts
    x.fillStyle = L.col; x.fillRect(0, 0, w, fh);
    for (let i = 0; i < (w * fh) / 14; i++) { const t = hash(seed + i, 3); x.fillStyle = t > 0.5 ? 'rgba(90,70,40,0.1)' : 'rgba(255,245,220,0.12)'; x.beginPath(); x.ellipse(hash(i, seed) * w, hash(seed, i + 9) * fh, (1.5 + t * 3) * k, 1 + t * 2, 0, 0, 6.3); x.fill(); }
    for (let i = 0; i < Math.max(1, (w * sx) / 22); i++) if (hash(seed + i, 41) > 0.35) {
      const px = hash(seed, i + 40) * (w - 7 * k), py = 2 + hash(i, seed + 40) * Math.max(1, fh - 9), pw = (4 + hash(i, 43) * 4) * k, phh = 3 + hash(i, 44) * 3;
      x.fillStyle = '#6e5534'; x.beginPath(); x.ellipse(px + pw / 2, py + phh / 2, pw / 2, phh / 2, 0, 0, 6.3); x.fill();
      x.strokeStyle = '#a58a5c'; x.lineWidth = 0.6; for (let r = 0; r < phh; r += 1.3) { x.beginPath(); x.moveTo(px + pw * 0.15, py + r + 0.3); x.lineTo(px + pw * 0.85, py + r + 0.3); x.stroke(); }
    }
    const posts = Math.max(1, Math.round((w * sx) / 15));
    for (let i = 0; i <= posts; i++) {
      const px = Math.min(w - 2.2 * k, Math.max(0, (w * i) / posts - 1.1 * k)), j = (hash(seed + i, 7) - 0.5) * 0.8 * k;
      poly(x, [px, 0, px + 2.4 * k, 0, px + 2.2 * k + j, fh, px + j, fh], shade(L.trim, (hash(i, seed) - 0.5) * 0.2));
      x.fillStyle = 'rgba(255,255,255,0.1)'; x.fillRect(px, 0, 0.6 * k, fh);
    }
    if (!upper) { x.fillStyle = shade(L.trim, -0.1); x.fillRect(0, fh - 2, w, 2); }
    x.fillStyle = L.trim; x.fillRect(0, 0, w, 1.4);
  } else {
    // plaster panels in a timber frame: posts, plates, a mid rail and braces
    x.fillStyle = L.col; x.fillRect(0, 0, w, fh);
    for (let i = 0; i < w * fh * 0.05; i++) { x.fillStyle = hash(seed + i, 3) > 0.5 ? 'rgba(0,0,0,0.05)' : 'rgba(255,255,255,0.08)'; x.fillRect(hash(i, seed) * w, hash(seed, i + 9) * fh, 1.4 * k, 1); }
    const col = L.trim, bw = 1.5 * k, posts = Math.max(2, Math.round((w * sx) / 9.5)), bay = w / posts;
    for (let i = 0; i <= posts; i++) { const px = Math.min(w - bw, Math.max(0, bay * i - bw / 2)); x.fillStyle = col; x.fillRect(px, 0, bw, fh); x.fillStyle = 'rgba(255,255,255,0.12)'; x.fillRect(px, 0, bw * 0.3, fh); }
    x.fillStyle = col; x.fillRect(0, 0, w, 1.6); if (!upper) x.fillRect(0, fh - 1.6, w, 1.6);
    if (fh > 13) x.fillRect(0, fh * 0.48 - 0.6, w, 1.2);
    if (!upper && fh > 9) {
      const b2 = (ax: number, ay: number, bx2: number, by2: number) => { x.strokeStyle = col; x.lineWidth = 1.1; x.beginPath(); x.moveTo(ax, ay); x.lineTo(bx2, by2); x.stroke(); };
      b2(bw, fh * 0.48, bay - bw * 0.5, 1.4); b2(w - bw, fh * 0.48, w - bay + bw * 0.5, 1.4);
      if (L.plinth > 0.3 || L.age === 2) for (let i = 1; i < posts - 1; i++) b2(bay * i + bw, fh - 1.6, bay * (i + 1) - bw, fh * 0.5);
    }
    if (upper) for (let i = 1; i < posts; i++) { x.strokeStyle = col; x.lineWidth = 1; x.beginPath(); x.moveTo(bay * i, h); x.lineTo(w / 2, h * 0.2); x.stroke(); }
  }
  if (ph) {
    masonry(x, 0, fh, w, ph, L.wall === 'logs' ? '#8f897f' : '#a9a49a', seed + 4, 4, k);
    x.fillStyle = 'rgba(0,0,0,0.3)'; x.fillRect(0, fh, w, 1);
    if (L.wall === 'frame') { x.fillStyle = L.trim; x.fillRect(0, fh - 1.8, w, 1.8); }
  }
}
/** Light on a wall: the right-hand face in shade, the shadow under the eaves, damp at the foot. */
function faceLight(x: Ctx, w: number, h: number, side: boolean, eave = 3.2, up = 0) {
  if (side) {
    x.fillStyle = 'rgba(18,16,34,0.36)'; x.fillRect(0, -up, w, h + up);
    const g = x.createLinearGradient(0, 0, w, 0); g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(10,8,20,0.14)'); x.fillStyle = g; x.fillRect(0, 0, w, h);
  } else {
    x.fillStyle = 'rgba(255,255,255,0.08)'; x.fillRect(0, 0, 1.4, h);
    const g = x.createLinearGradient(0, 0, w, 0); g.addColorStop(0.6, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,0.1)'); x.fillStyle = g; x.fillRect(0, 0, w, h);
  }
  if (eave > 0) { const g = x.createLinearGradient(0, 0, 0, eave + 2); g.addColorStop(0, 'rgba(10,8,6,0.45)'); g.addColorStop(1, 'rgba(10,8,6,0)'); x.fillStyle = g; x.fillRect(0, 0, w, eave + 2); }
  const f = x.createLinearGradient(0, h - 6, 0, h); f.addColorStop(0, 'rgba(0,0,0,0)'); f.addColorStop(1, 'rgba(20,16,10,0.32)'); x.fillStyle = f; x.fillRect(0, h - 6, w, 6);
}
/** A window in the fashion of the age: an unglazed hole with a plank shutter, then glazed and shuttered. */
function win(x: Ctx, L: Look, px: number, py: number, w = 5, h = 6) {
  if (!L.glazed) {
    rrect(x, px - 0.7, py - 0.7, w + 1.4, h + 1.4, 0.5, L.trim);
    x.fillStyle = '#1c1611'; x.fillRect(px, py, w, h);
    x.fillStyle = 'rgba(240,190,90,0.35)'; x.fillRect(px + 0.6, py + h * 0.5, w - 1.2, h * 0.4);
    planks(x, px - w * 0.55 - 0.8, py - 0.4, w * 0.55, h + 0.8, '#6b4e30', Math.round(px * 7), true, 1.6);
    return;
  }
  windowAt(x, px, py, w, h, true, L.wall === 'stone' ? '' : L.shutters);
}
function doorFor(x: Ctx, L: Look, cx: number, by: number, w: number, h: number) {
  door(x, cx, by, w, h, L.age > 0, L.wall === 'stone' || (L.age === 2 && L.plinth > 0.3));
}

// ------------------------------------------------------------------------------------ roofs
export type RoofShape = 'gx' | 'gd' | 'hip' | 'shed' | 'pyr';
/** The planes of a roof over block b: each is [eave start, eave end, ...points up the slope]. */
function roofPlanes(b: Blk, shape: RoofShape, r: number, ov: number): V3[][] {
  const { w, d, h } = b, E = h - 0.5, T = h + r;
  if (shape === 'gx') return [
    [[-ov, -ov, E], [w + ov, -ov, E], [w + ov, d / 2, T], [-ov, d / 2, T]],
    [[w + ov, d + ov, E], [-ov, d + ov, E], [-ov, d / 2, T], [w + ov, d / 2, T]],
  ];
  if (shape === 'gd') return [
    [[-ov, d + ov, E], [-ov, -ov, E], [w / 2, -ov, T], [w / 2, d + ov, T]],
    [[w + ov, -ov, E], [w + ov, d + ov, E], [w / 2, d + ov, T], [w / 2, -ov, T]],
  ];
  if (shape === 'shed') return [[[-ov, -ov, E], [w + ov, -ov, E], [w + ov, d, T], [-ov, d, T]]];
  const hr = shape === 'pyr' ? w / 2 : Math.min(w / 2, d / 2) * 0.9;
  const rd = shape === 'pyr' ? d / 2 : d / 2;
  const A: V3 = [hr, rd, T], B: V3 = [w - hr, rd, T];
  return [
    [[w + ov, d + ov, E], [-ov, d + ov, E], A, B],
    [[-ov, d + ov, E], [-ov, -ov, E], A],
    [[w + ov, -ov, E], [w + ov, d + ov, E], B],
    [[-ov, -ov, E], [w + ov, -ov, E], B, A],
  ];
}
function roofZ(b: Blk, shape: RoofShape, r: number, u: number, d: number) {
  const fd = 1 - Math.min(1, Math.abs(d - b.d / 2) / (b.d / 2)), fu = 1 - Math.min(1, Math.abs(u - b.w / 2) / (b.w / 2));
  return b.h + r * (shape === 'gx' ? fd : shape === 'gd' ? fu : shape === 'shed' ? Math.max(0, Math.min(1, d / b.d)) : Math.min(fd, shape === 'pyr' ? fu : Math.min(1, fu * 2)));
}
/** One roof plane, covered in the given material, lit by how it faces; false if it faces away. */
function roofPlane(x: Ctx, b: Blk, f: V3[], col: string, kind: RoofKind, seed: number): boolean {
  let n = cross(sub(f[1], f[0]), sub(f[f.length - 1], f[0]));
  if (n[2] < 0) n = [-n[0], -n[1], -n[2]];
  if (dot(n, VIEW) <= 0.02) return false;
  const lit = dot(n, LIGHT) / Math.hypot(n[0], n[1], n[2]);
  const P0 = pr(b, f[0][0], f[0][1], f[0][2]), P1 = pr(b, f[1][0], f[1][1], f[1][2]);
  const ex = P1[0] - P0[0], ey = P1[1] - P0[1], Le = Math.hypot(ex, ey) || 1;
  let s3 = cross(n, sub(f[1], f[0])); if (s3[2] < 0) s3 = [-s3[0], -s3[1], -s3[2]];
  const zTop = Math.max(...f.map((v) => v[2])), t = (zTop - f[0][2]) / Math.max(1e-3, s3[2]);
  const Q = pr(b, f[0][0] + s3[0] * t, f[0][1] + s3[1] * t, zTop), sx = Q[0] - P0[0], sy = Q[1] - P0[1], Ls = Math.hypot(sx, sy) || 1;
  x.save(); path(x, pts3(b, f)); x.clip();
  x.transform(ex / Le, ey / Le, -sx / Ls, -sy / Ls, P0[0], P0[1]);
  const big = () => { x.beginPath(); x.rect(-60, -Ls - 60, Le + 120, Ls + 120); };
  const k = kind === 'turf' ? 'turf' : kind === 'thatch' ? 'thatch' : 'tile';
  const tone = (lit - 0.45) * 0.55 - Math.max(0, n[0] / Math.hypot(n[0], n[1], n[2])) * 0.12;
  roofing(x, big, -4, -Ls - 4, Le + 8, Ls + 8, col, seed, k, 0, tone); // the plane lies within [0, Le] x [-Ls, 0] in these coordinates
  if (kind === 'shingle') { x.strokeStyle = 'rgba(30,18,8,0.25)'; x.lineWidth = 0.5; for (let i = -10; i < Le + 30; i += 2.6) { x.beginPath(); x.moveTo(i, 6); x.lineTo(i, -Ls - 6); x.stroke(); } }
  if (tone < -0.05) { x.fillStyle = `rgba(14,12,30,${Math.min(0.4, -tone * 0.8)})`; x.fillRect(-60, -Ls - 60, Le + 120, Ls + 120); }
  x.restore();
  return true;
}
interface RoofOpts { shape: RoofShape; r: number; ov?: number; L: Look; seed: number; col?: string; kind?: RoofKind }
/** A whole roof: visible planes, eave boards, ridge and hip caps, and the shade under a gable's overhang. */
function roof(p: Painter, b: Blk, o: RoofOpts) {
  const { x } = p, ov = o.ov ?? 3, kind = o.kind ?? o.L.roof, col = o.col ?? o.L.roofCol;
  const planes = roofPlanes(b, o.shape, o.r, ov);
  const shown = planes.map((f, i) => roofPlane(x, b, f, col, kind, o.seed + i * 7));
  const thick = kind === 'thatch' ? 2.2 : kind === 'turf' ? 1.8 : 1.3;
  planes.forEach((f, i) => {
    if (!shown[i]) return;
    // eave board along the bottom edge, ridge and hip caps along the others
    const e = pts3(b, [f[0], f[1]]);
    line(x, e[0], e[1] + 0.4, e[2], e[3] + 0.4, shade(col, kind === 'thatch' ? -0.35 : -0.5), thick);
    if (kind === 'thatch') line(x, e[0], e[1] - 0.5, e[2], e[3] - 0.5, shade(col, 0.15), 0.7);
    for (let j = 1; j < f.length; j++) {
      const a = f[j], c = f[(j + 1) % f.length];
      if (a[2] === c[2] && a[2] < b.h) continue; // eave level
      const q = pts3(b, [a, c]);
      line(x, q[0], q[1], q[2], q[3], shade(col, kind === 'thatch' ? -0.25 : -0.4), thick * 0.9);
      line(x, q[0] - 0.3, q[1] - 0.4, q[2] - 0.3, q[3] - 0.4, shade(col, 0.25), 0.5);
    }
  });
  if (o.shape === 'gx' || o.shape === 'gd') {
    // the far slope's underside shows below the verge when that slope faces away
    if (o.shape === 'gx' && !shown[1]) poly(x, pts3(b, [[b.w, b.d / 2, b.h + o.r], [b.w + ov, b.d / 2, b.h + o.r], [b.w + ov, b.d + ov, b.h - 0.5], [b.w, b.d + ov, b.h - 0.5]]), shade(col, -0.62));
    const vb = o.L.turf || o.L.age === 0 ? o.L.trim : shade(col, -0.45);
    const v: V3[] = o.shape === 'gx' ? [[b.w + ov, -ov, b.h - 0.5], [b.w + ov, b.d / 2, b.h + o.r], [b.w + ov, b.d + ov, b.h - 0.5]] : [[-ov, -ov, b.h - 0.5], [b.w / 2, -ov, b.h + o.r], [b.w + ov, -ov, b.h - 0.5]];
    const q = pts3(b, v);
    x.strokeStyle = vb; x.lineWidth = 1.7; x.beginPath(); x.moveTo(q[0], q[1] + 0.8); x.lineTo(q[2], q[3] + 0.8); x.lineTo(q[4], q[5] + 0.8); x.stroke();
    if (o.L.carved) {
      // crossed gable boards with carved heads
      const [ax, ay] = [q[2], q[3]];
      const dx = o.shape === 'gx' ? KX * 4 : 4, dy = o.shape === 'gx' ? -KY * 4 : 0;
      beam(x, ax - dx - 2.2, ay - dy + 3, ax + dx + 1.4, ay + dy - 5.6, o.L.trim, 1.4); beam(x, ax + dx + 2.2, ay + dy + 3, ax - dx - 1.4, ay - dy - 5.6, o.L.trim, 1.4);
      circ(x, ax + dx + 1.6, ay + dy - 6, 1, o.L.trim); circ(x, ax - dx - 1.6, ay - dy - 6, 1, o.L.trim);
    }
  }
}
/** A stone or brick chimney rising through a roof at plan position (u, d). */
function chimney(p: Painter, b: Blk, shape: RoofShape, r: number, u: number, d: number, above = 7, col = '#8f8881') {
  const cw = 5, cd = 4;
  const z0 = Math.min(roofZ(b, shape, r, u, d), roofZ(b, shape, r, u + cw, d), roofZ(b, shape, r, u, d + cd), roofZ(b, shape, r, u + cw, d + cd)) - 1;
  const top = Math.max(roofZ(b, shape, r, u, d), roofZ(b, shape, r, u + cw, d + cd), roofZ(b, shape, r, u + cw, d)) + above;
  box(p, b, u, d, z0, cw, cd, top - z0, col, true, Math.round(u * 3 + d));
  const c = pr(b, u + cw / 2, d + cd / 2, top);
  ell(p.x, c[0], c[1], 1.6, 0.9, '#221e1b');
  p.meta.smoke.push([c[0], c[1] - 1]);
}
/** A plain box (merlons, chimneys, steps, crates of masonry): front, right-hand side and top. */
function box(p: Painter, b: Blk, u: number, d: number, z: number, w: number, dd: number, h: number, col: string, tex = false, seed = 1) {
  const x = p.x, [fx, fy] = pr(b, u, d, z + h);
  // side
  x.save(); path(x, pts3(b, [[u + w, d, z], [u + w, d + dd, z], [u + w, d + dd, z + h], [u + w, d, z + h]])); x.clip();
  if (tex && h > 4) { const sb: Blk = { x: b.x + u + KX * d, y: b.y - KY * d - z, w, d: dd, h }; x.save(); onSide(x, sb); masonry(x, 0, 0, dd, h, col, seed + 3, 3.4, 2); x.restore(); x.fillStyle = 'rgba(18,16,34,0.4)'; x.fillRect(fx + w - 1, fy - dd - 2, dd + 4, h + dd + 4); }
  else { x.fillStyle = mix(col, '#1a1828', 0.42); x.fillRect(fx + w - 1, fy - dd - 2, dd + 4, h + dd + 4); }
  x.restore();
  // top
  poly(x, pts3(b, [[u, d, z + h], [u + w, d, z + h], [u + w, d + dd, z + h], [u, d + dd, z + h]]), shade(col, 0.2));
  // front
  if (tex && h > 4) masonry(x, fx, fy, w, h, col, seed, 3.4); else { x.fillStyle = col; x.fillRect(fx, fy, w, h); }
  x.fillStyle = 'rgba(255,255,255,0.14)'; x.fillRect(fx, fy, w, 0.6);
}

/**
 * A stepped (crow-stepped) gable: the gable wall carried up above the roof in steps with coping
 * stones. Local coordinates: the wall top runs from (0, 0) to (w, 0) and the ridge is at (w/2, -r).
 * side: on a right-hand face, in shade.
 */
function steppedGable(x: Ctx, w: number, r: number, col: string, seed: number, side: boolean, sx = 1) {
  const n = Math.max(3, Math.round((w * sx) / 8)), up = 3.2, pts: number[] = [-0.6, 1.2];
  for (let i = 0; i < n; i++) { const t0 = i / n, t1 = (i + 1) / n; pts.push((w / 2) * t0 - 0.6, -r * t1 - up, (w / 2) * t1, -r * t1 - up); }
  pts.push(w / 2 + 1.6 / sx, -r - up, w / 2 + 1.6 / sx, -r - up - 4, w / 2 - 1.6 / sx, -r - up - 4, w / 2 - 1.6 / sx, -r - up);
  for (let i = n - 1; i >= 0; i--) { const t0 = (i + 1) / n, t1 = i / n; pts.push(w - (w / 2) * t0, -r * t0 - up, w - (w / 2) * t1 + 0.6, -r * t0 - up); }
  pts.push(w + 0.6, 1.2);
  for (let i = 0; i <= 8; i++) { const t = i / 8, px = w - (w / 2) * t; pts.push(px, -r * t + 1.4); }
  for (let i = 8; i >= 0; i--) { const t = i / 8, px = (w / 2) * t; pts.push(px, -r * t + 1.4); }
  x.save(); path(x, pts); x.clip();
  masonry(x, -2, -r - up - 6, w + 4, r + up + 9, col, seed, 3.4, 1 / sx);
  if (side) { x.fillStyle = 'rgba(18,16,34,0.4)'; x.fillRect(-2, -r - up - 6, w + 4, r + up + 9); }
  x.restore();
  // coping on each tread, catching the light
  for (let i = 0; i < n; i++) { const t0 = i / n, t1 = (i + 1) / n; for (const [a, b] of [[(w / 2) * t0 - 0.6, (w / 2) * t1], [w - (w / 2) * t1, w - (w / 2) * t0 + 0.6]]) { x.fillStyle = side ? shade(col, -0.25) : shade(col, 0.22); x.fillRect(a, -r * t1 - up - 0.8, b - a, 1.2); } }
  x.fillStyle = side ? shade(col, -0.2) : shade(col, 0.25); x.fillRect(w / 2 - 1.6 / sx, -r - up - 4.8, 3.2 / sx, 1.2);
}

// ------------------------------------------------------------------------------------ the house kit
interface HouseOpts {
  roof: RoofShape; rise?: number; ov?: number; L?: Look; seed?: number;
  door?: number; doorAt?: number; doorH?: number; win?: number; sideWin?: number; sideDoor?: number;
  front?: (x: Ctx, b: Blk) => void; side?: (x: Ctx, b: Blk) => void;
  chimney?: [number, number]; roofCol?: string; roofKind?: RoofKind; noRoof?: boolean;
}
/** The rise a roof of this shape gets over block b in this look. */
function riseFor(b: Blk, shape: RoofShape, L: Look, kind: RoofKind) {
  const span = shape === 'gd' || shape === 'pyr' ? b.w / 2 : shape === 'shed' ? b.d : Math.min(b.d / 2, shape === 'hip' ? b.w / 2 : 1e9);
  return span * (shape === 'shed' ? 0.42 : 0.78) * L.pitch * (kind === 'thatch' && L.pitch < 1.2 ? 1.12 : 1);
}
/**
 * A building of one block: right-hand side wall (with its gable if the ridge runs across), front
 * wall with door and windows, foot, then the roof. Returns the rise so callers can place things on it.
 */
function house(p: Painter, b: Blk, o: HouseOpts): number {
  const { x } = p, L = o.L ?? look(p), seed = o.seed ?? Math.round(b.x * 3 + b.w * 7 + b.y);
  const kind = o.roofKind ?? L.roof, r = o.rise ?? riseFor(b, o.roof, L, kind);
  p.meta.plan?.push({ x: b.x, y: b.y, w: b.w, d: b.d, h: b.h, kind: L.wall === 'stone' ? 'stone' : 'wood', roof: o.noRoof ? undefined : o.roof, r, up: p.up });
  // side wall, and the gable above it when the ridge runs across the view
  x.save(); onSide(x, b);
  const tri = o.roof === 'gx' ? [0, 0, b.d / 2, -r, b.d, 0] : o.roof === 'shed' ? [0, 0, b.d, -r, b.d, 0] : null;
  path(x, tri ? [0, b.h, 0, 0, ...tri, b.d, b.h] : [0, 0, b.d, 0, b.d, b.h, 0, b.h]); x.clip();
  if (tri) { x.save(); x.translate(0, -r); wallTex(x, L, b.d, r, seed + 11, KX, true); x.restore(); }
  wallTex(x, L, b.d, b.h, seed + 5, KX);
  const sw = o.sideWin ?? (b.d > 24 && b.h > 13 ? Math.max(1, Math.floor((b.d * KX) / 13)) : 0);
  for (let i = 0; i < sw; i++) { const cx = (b.d * (i + 0.5)) / sw; win(x, L, cx - 4, b.h * 0.3, 8, Math.min(6.4, b.h * 0.36)); }
  if (o.sideDoor) doorFor(x, L, b.d * 0.5, b.h, o.sideDoor * 2, Math.min(b.h - 2, 11));
  o.side?.(x, b);
  faceLight(x, b.d, b.h, true, o.roof === 'gx' ? 1 : 3.4, tri ? r + 1 : 0);
  x.restore();
  // front wall, with its gable when the ridge runs back from the viewer
  x.save(); x.translate(b.x, b.y - b.h);
  if (o.roof === 'gd') { x.save(); path(x, [0, 0.4, b.w, 0.4, b.w / 2, -r]); x.clip(); x.translate(0, -r); wallTex(x, L, b.w, r + 0.4, seed + 13, 1, true); x.restore(); }
  wallTex(x, L, b.w, b.h, seed);
  x.restore();
  const n = o.win ?? Math.max(0, Math.floor(b.w / 15) - 1), dw = o.door ?? 7.5, dcx = b.x + b.w * (o.doorAt ?? 0.5);
  if (dw > 0) {
    doorFor(x, L, dcx, b.y, dw, o.doorH ?? Math.min(b.h - 2.5, dw > 10 ? 14 : 11.5));
    // a worn step before the door
    box(p, b, dcx - b.x - dw / 2 - 1.5, -3, 0, dw + 3, 3, 1.2, '#958f84');
  }
  const wh2 = Math.min(6.4, b.h * 0.38);
  for (let i = 0; i < n; i++) {
    const wx = b.x + ((i + 0.5) * b.w) / n - 2.5;
    if (dw > 0 && Math.abs(wx + 2.5 - dcx) < dw / 2 + 5) continue;
    win(x, L, wx, b.y - b.h + Math.max(3.4, b.h * 0.24), 5, wh2);
  }
  if (o.roof === 'gd' && r > 10) win(x, L, b.x + b.w / 2 - 2.2, b.y - b.h - r * 0.45, 4.4, Math.min(5.4, r * 0.3));
  o.front?.(x, b);
  x.save(); x.translate(b.x, b.y - b.h); faceLight(x, b.w, b.h, false, o.roof === 'gd' ? 1 : 3.4); x.restore();
  if (!o.noRoof) {
    roof(p, b, { shape: o.roof, r, ov: o.ov, L, seed: seed + 2, col: o.roofCol, kind });
    if (L.stepped && (o.roof === 'gd' || o.roof === 'gx') && r > 8) {
      const gc = L.wall === 'stone' ? L.col : mix(L.stone, '#b08870', 0.3);
      if (o.roof === 'gd') { x.save(); x.translate(b.x, b.y - b.h); steppedGable(x, b.w, r, gc, seed + 17, false); x.restore(); }
      else { x.save(); onSide(x, b); steppedGable(x, b.d, r, gc, seed + 19, true, KX); x.restore(); }
    }
    if (o.chimney) chimney(p, b, o.roof, r, o.chimney[0], o.chimney[1]);
  }
  return r;
}

// ------------------------------------------------------------------------------------ stone kit
/** Battlements along the top of block b at height z: a ring of merlons around a wall-walk. */
function crenel(p: Painter, b: Blk, col: string, o: { z?: number; walk?: boolean; sides?: string; mh?: number } = {}) {
  const z = o.z ?? b.h, mh = o.mh ?? 4.2, t = 2.2, sides = o.sides ?? 'fblr', step = 6.2, mw = 3.4;
  if (o.walk !== false) {
    poly(p.x, pts3(b, [[0, 0, z], [b.w, 0, z], [b.w, b.d, z], [0, b.d, z]]), shade(col, 0.12));
    poly(p.x, pts3(b, [[t, t, z], [b.w - t, t, z], [b.w - t, b.d - t, z], [t, b.d - t, z]]), mix(col, '#2a2622', 0.32));
    // flagstones of the walk
    p.x.strokeStyle = 'rgba(0,0,0,0.18)'; p.x.lineWidth = 0.4;
    for (let d = 4; d < b.d - t; d += 4) { const q = pts3(b, [[t, d, z], [b.w - t, d, z]]); p.x.beginPath(); p.x.moveTo(q[0], q[1]); p.x.lineTo(q[2], q[3]); p.x.stroke(); }
  }
  const run = (u0: number, d0: number, u1: number, d1: number) => {
    const len = Math.hypot(u1 - u0, d1 - d0), n = Math.max(1, Math.round(len / step)), along = u1 !== u0;
    for (let i = 0; i < n; i++) {
      const f = (i + 0.5) / n, cu = u0 + (u1 - u0) * f, cd = d0 + (d1 - d0) * f;
      if (along) box(p, b, cu - mw / 2, cd, z, mw, t, mh, col); else box(p, b, cu, cd - mw / 2, z, t, mw, mh, col);
    }
  };
  if (sides.includes('b')) run(0, b.d - t, b.w, b.d - t);
  if (sides.includes('l')) run(0, b.d - t - 3, 0, t + 3);
  if (sides.includes('r')) run(b.w - t, b.d - t - 3, b.w - t, t + 3);
  if (sides.includes('f')) run(0, 0, b.w, 0);
}
interface TowerKitOpts { roof?: 'cren' | 'pyr' | 'hip' | 'gx' | 'none'; slits?: number; sideSlits?: number; flag?: number; seed?: number; hoard?: boolean; rise?: number; col2?: string; ivy?: number }
/** A square stone block (tower, keep, gatehouse, curtain): coursed faces, arrow loops, and a crenellated or roofed top. */
function stoneBlock(p: Painter, b: Blk, col: string, o: TowerKitOpts = {}) {
  const { x } = p, seed = o.seed ?? Math.round(b.x * 3 + b.w + b.y);
  x.save(); onSide(x, b); masonry(x, 0, 0, b.d, b.h, mix(col, '#26231f', 0.12), seed + 5, 4.4, 2);
  for (let i = 0; i < (o.sideSlits ?? (b.d > 14 ? 1 : 0)); i++) { const cx = (b.d * (i + 0.5)) / (o.sideSlits ?? 1); x.fillStyle = '#17191d'; x.fillRect(cx - 1.4, b.h * 0.3, 2.8, 6.5); }
  faceLight(x, b.d, b.h, true, o.roof === 'cren' || !o.roof ? 0 : 3); x.restore();
  masonry(x, b.x, b.y - b.h, b.w, b.h, col, seed);
  x.save(); x.translate(b.x, b.y - b.h); faceLight(x, b.w, b.h, false, o.roof === 'cren' || !o.roof ? 0 : 3); x.restore();
  for (let i = 0; i < (o.slits ?? 0); i++) slit(x, b.x + b.w / 2, b.y - b.h + b.h * 0.3 + i * 13, 6.5, true);
  if (o.ivy) ivy(x, b.x + 1, b.y, Math.min(b.h * 0.7, o.ivy), seed);
  const roofTop = o.roof ?? 'cren';
  { const L = look(p, true); p.meta.plan?.push({ x: b.x, y: b.y, w: b.w, d: b.d, h: b.h + (roofTop === 'cren' ? 4 : 0), kind: 'stone', roof: roofTop === 'cren' || roofTop === 'none' || o.hoard ? undefined : roofTop === 'gx' ? 'gx' : roofTop === 'hip' ? 'hip' : 'pyr', r: o.rise ?? (roofTop === 'gx' ? b.d * 0.5 : b.w * 0.75) * Math.max(1, L.pitch) * (roofTop === 'pyr' ? 1.25 : 1), up: p.up }); }
  if (roofTop === 'none') return;
  if (roofTop === 'cren') {
    // a corbel course, then the battlements
    poly(x, pts3(b, [[-0.6, -0.6, b.h - 2.6], [b.w + 0.6, -0.6, b.h - 2.6], [b.w + 0.6, -0.6, b.h], [-0.6, -0.6, b.h]]), shade(col, -0.12));
    for (let i = 0; i < b.w / 3.6; i++) { const q = pr(b, 0.8 + i * 3.6, -0.6, b.h - 2.6); x.fillStyle = 'rgba(0,0,0,0.3)'; x.fillRect(q[0], q[1], 1.5, 1.6); }
    crenel(p, b, shade(col, 0.04));
    if (o.flag) { const q = pr(b, b.w / 2, b.d / 2, b.h); p.meta.flags.push([q[0], q[1], o.flag]); }
  } else {
    const L = look(p, true);
    const r = o.rise ?? (roofTop === 'gx' ? b.d * 0.5 : b.w * 0.75) * Math.max(1, L.pitch) * (roofTop === 'pyr' ? 1.25 : 1);
    if (o.hoard) {
      // a timber fighting gallery under the roof
      const hb: Blk = { x: b.x - 2.5 - KX * 2.5, y: b.y + KY * 2.5 - (b.h - 9), w: b.w + 5, d: b.d + 5, h: 9 };
      const hl: Look = { ...L, wall: 'logs', col: PAL.wood, plinth: 0 };
      x.save(); onSide(x, hb); planks(x, 0, 0, hb.d, 9, PAL.wood, seed + 9, true, 2.8); faceLight(x, hb.d, 9, true, 0); x.restore();
      planks(x, hb.x, hb.y - 9, hb.w, 9, PAL.wood, seed + 31, true, 2.8);
      for (let i = 0; i < 3; i++) { x.fillStyle = '#1b1612'; x.fillRect(hb.x + (hb.w * (i + 0.5)) / 3 - 1.5, hb.y - 6.4, 3, 3.2); }
      x.fillStyle = 'rgba(0,0,0,0.3)'; x.fillRect(hb.x, hb.y - 0.8, hb.w, 0.8);
      for (let i = 0; i <= 3; i++) line(x, hb.x + 1 + (hb.w - 2) * i / 3, hb.y, hb.x + 2.5 + (b.w - 1) * i / 3, hb.y + 4.5, PAL.woodDark, 1.2);
      roof(p, hb, { shape: roofTop === 'gx' ? 'gx' : roofTop === 'hip' ? 'hip' : 'pyr', r, ov: 2.5, L: hl, seed: seed + 7 });
      if (o.flag) { const q = pr(hb, hb.w / 2, hb.d / 2, hb.h + r); p.meta.flags.push([q[0], q[1], o.flag]); }
    } else {
      roof(p, b, { shape: roofTop === 'gx' ? 'gx' : roofTop === 'hip' ? 'hip' : 'pyr', r, ov: 2.2, L, seed: seed + 7, kind: L.roof === 'thatch' ? 'tile' : L.roof, col: L.roof === 'thatch' ? p.civ.style.roof : L.roofCol });
      if (roofTop === 'pyr') { const q = pr(b, b.w / 2, b.d / 2, b.h + r); circ(x, q[0], q[1], 1.1, '#d8b24e'); if (o.flag) p.meta.flags.push([q[0], q[1], o.flag]); }
      else if (o.flag) { const q = pr(b, b.w * 0.3, b.d / 2, b.h + r); p.meta.flags.push([q[0], q[1], o.flag]); }
    }
  }
}
/** Ivy climbing a wall from its foot. */
function ivy(x: Ctx, px: number, by: number, h: number, seed: number) {
  for (let i = 0; i < h * 1.6; i++) {
    const t = hash(seed + i, 61), yy = by - Math.pow(t, 0.7) * h, xx = px + hash(i, seed + 62) * (7 - t * 4) + Math.sin(t * 9 + seed) * 2;
    circ(x, xx, yy, 1 + hash(i, 63) * 0.9, hash(i, 64) > 0.4 ? '#3f6a2c' : '#557f36');
  }
  for (let i = 0; i < h * 0.4; i++) { const t = hash(seed + i, 65); circ(x, px + hash(i, 66) * 5, by - t * h * 0.8, 0.6, 'rgba(170,210,110,0.7)'); }
}
/** A cart with a load (logs, sacks, hay). */
function cart(x: Ctx, cx: number, by: number, load: 'logs' | 'sacks' | 'hay' | 'ore' = 'sacks') {
  ell(x, cx + 3, by + 0.6, 11, 2.2, 'rgba(0,0,0,0.2)');
  line(x, cx - 14, by - 4.4, cx - 6, by - 5.4, PAL.wood, 1.2);
  planks(x, cx - 7, by - 9, 16, 4.4, '#7a5732', Math.round(cx), false, 2.2);
  if (load === 'logs') for (let i = 0; i < 3; i++) { rrect(x, cx - 6.5, by - 11.8 - i * 2.2 + (i ? 0 : 0), 15, 2.4, 1, i % 2 ? '#8a6238' : '#75512c'); circ(x, cx - 6.5, by - 10.6 - i * 2.2, 1.2, '#d6b27c'); }
  else if (load === 'hay') { ell(x, cx + 1, by - 11, 9, 4, '#c9a84e'); ell(x, cx, by - 12, 7, 3, '#dcbe62'); }
  else if (load === 'ore') { for (const [ox, oy, r, c] of [[-3, -10.5, 2.4, '#8f9094'], [1, -11.4, 2.8, '#a5a6aa'], [5, -10.6, 2.2, '#e0b93b']] as [number, number, number, string][]) circ(x, cx + ox, by + oy, r, c); }
  else { sack(x, cx - 2, by - 8.6, '#d5c9a8'); sack(x, cx + 4, by - 8.8, '#cbbd98'); }
  circ(x, cx + 5, by - 2.4, 3.4, PAL.woodDark); circ(x, cx + 5, by - 2.4, 2.4, PAL.wood); circ(x, cx + 5, by - 2.4, 0.8, PAL.iron);
  for (let i = 0; i < 3; i++) line(x, cx + 5 - Math.cos(i * 1.05) * 2.4, by - 2.4 - Math.sin(i * 1.05) * 2.4, cx + 5 + Math.cos(i * 1.05) * 2.4, by - 2.4 + Math.sin(i * 1.05) * 2.4, PAL.woodDark, 0.5);
}
/** A washing line between two posts. */
function washing(x: Ctx, x0: number, x1: number, by: number, seed: number) {
  line(x, x0, by, x0, by - 12, PAL.wood, 1.1); line(x, x1, by - 2, x1, by - 14, PAL.wood, 1.1);
  x.strokeStyle = '#d8cfb8'; x.lineWidth = 0.4; x.beginPath(); x.moveTo(x0, by - 11.5); x.quadraticCurveTo((x0 + x1) / 2, by - 10, x1, by - 13.5); x.stroke();
  const n = Math.max(2, Math.floor((x1 - x0) / 5));
  for (let i = 0; i < n; i++) { const t = (i + 0.6) / (n + 0.4), cx = x0 + (x1 - x0) * t, cy = by - 11.5 - 2 * t + Math.sin(t * Math.PI) * 1.2; rrect(x, cx - 1.6, cy, 3.4, 3.4 + hash(seed, i) * 2, 0.4, ['#e8e2d0', '#b9c4cc', '#c9a27a', '#e0d6b4'][(seed + i) % 4]); }
}
/** A stack of split logs under a little lean-to of boards. */
function woodpile(x: Ctx, px: number, by: number, w: number) {
  for (let r = 0; r < 3; r++) for (let i = 0; i < w / 2.6; i++) { const cx = px + 1.3 + i * 2.6 + (r % 2) * 1.3, cy = by - 1.4 - r * 2.4; if (cx > px + w - 1) continue; circ(x, cx, cy, 1.3, PAL.woodDark); circ(x, cx, cy, 0.85, '#cfa872'); }
  poly(x, [px - 1, by - 8.2, px + w + 1, by - 8.6, px + w + 1.6, by - 7, px - 0.4, by - 6.6], '#6a4c2e');
}

// ------------------------------------------------------------------------------------ towers
interface TowerOpts { roof?: boolean; flag?: number; slits?: number; hoard?: boolean; sd?: number; seed?: number; cross?: boolean; batter?: number; cone?: number }
/** A round stone tower: battlements, or a conical tiled roof. */
function roundTower(p: Painter, cx: number, yb: number, r: number, h: number, col: string, o: TowerOpts = {}) {
  const { x } = p, seed = o.seed ?? Math.round(cx * 3 + r + yb);
  const px = cx - r, yt = yb - h, ry = r * 0.26;
  p.meta.plan?.push({ x: px, y: yb, w: r * 2, d: 0, h, kind: 'stone', round: r, up: p.up });
  x.save();
  x.beginPath(); x.moveTo(px, yt); x.lineTo(px, yb - ry); x.ellipse(cx, yb - ry, r, ry, 0, Math.PI, 0, true); x.lineTo(px + r * 2, yt); x.closePath(); x.clip();
  masonry(x, px, yt, r * 2, h, col, seed);
  cylinder(x, px, yt, r * 2, h);
  footing(x, px, yb, r * 2, seed);
  x.restore();
  for (let i = 0; i < (o.slits ?? 1); i++) slit(x, cx - r * 0.25, yt + h * 0.32 + i * 14, 6.5, o.cross);
  if (o.roof) {
    const R = r + 2.8, ey = yt + 1.2, ch = (15 + r * 0.9) * (o.cone ?? 1), ay = ey - ch;
    x.fillStyle = 'rgba(0,0,0,0.3)'; x.beginPath(); x.ellipse(cx, ey + 1.6, r, ry + 1, 0, 0, Math.PI); x.fill();
    const cone = () => { x.beginPath(); x.moveTo(cx - R, ey); x.lineTo(cx, ay); x.lineTo(cx + R, ey); x.ellipse(cx, ey, R, R * 0.26, 0, 0, Math.PI); x.closePath(); };
    roofing(x, cone, cx - R, ay, R * 2, ch + R * 0.3, p.civ.style.roof, seed + 7, 'tile');
    x.save(); cone(); x.clip(); cylinder(x, cx - R, ay, R * 2, ch + R * 0.3 + 2, 1.15); x.restore();
    circ(x, cx, ay, 1.1, '#d8b24e');
    if (o.flag) p.meta.flags.push([cx, ay, o.flag]);
  } else {
    const R = r + 1.5, ry2 = R * 0.27, py = yt - 0.5;
    // corbel band
    x.save(); x.beginPath(); x.moveTo(cx - R, py); x.lineTo(cx - R, py + 3.6); x.ellipse(cx, py + 3.6, R, ry2, 0, Math.PI, 0, true); x.lineTo(cx + R, py); x.closePath(); x.clip();
    x.fillStyle = shade(col, -0.16); x.fillRect(cx - R, py - 1, R * 2, 9 + ry2); cylinder(x, cx - R, py - 1, R * 2, 9 + ry2);
    x.restore();
    x.strokeStyle = 'rgba(0,0,0,0.3)'; x.lineWidth = 1; x.beginPath(); x.ellipse(cx, py + 4.4, r, ry + 0.6, 0, 0.15, Math.PI - 0.15); x.stroke();
    const mer = (a0: number, a1: number, n: number, back: boolean) => {
      for (let i = 0; i < n; i++) {
        const a = a0 + ((a1 - a0) * (i + 0.5)) / n, mx = cx + Math.cos(a) * R, my = py + Math.sin(a) * ry2;
        const lit = back ? -0.26 : 0.12 - (Math.cos(a) + 1) * 0.16;
        x.fillStyle = lit >= 0 ? shade(col, lit) : mix(col, '#1c1a18', -lit);
        x.fillRect(mx - 1.8, my - 4.8, 3.6, 5.2);
        x.fillStyle = 'rgba(0,0,0,0.3)'; x.fillRect(mx + 1.1, my - 4.8, 0.7, 5.2);
        if (!back) { x.fillStyle = 'rgba(255,255,255,0.26)'; x.fillRect(mx - 1.8, my - 4.8, 3.6, 0.8); x.fillStyle = 'rgba(0,0,0,0.28)'; x.fillRect(mx - 1.8, my + 0.4, 3.6, 0.7); }
      }
    };
    const n = Math.max(4, Math.round(r / 2.1));
    mer(Math.PI, Math.PI * 2, n, true);
    ell(x, cx, py, R, ry2, shade(col, 0.16));
    ell(x, cx + R * 0.2, py + 0.4, R * 0.7, ry2 * 0.7, 'rgba(0,0,0,0.1)');
    mer(0, Math.PI, n, false);
    if (o.flag) p.meta.flags.push([cx, py - 3, o.flag]);
  }
}

/** A gate passage: dressed arch, deep shadow and an iron-bound portcullis or doors. */
function gateway(x: Ctx, cx: number, by: number, w: number, h: number, bars = true) {
  const arch = (ww: number, hh: number) => { x.beginPath(); x.moveTo(cx - ww / 2, by); x.lineTo(cx - ww / 2, by - hh + ww / 2); x.arc(cx, by - hh + ww / 2, ww / 2, Math.PI, 0); x.lineTo(cx + ww / 2, by); x.closePath(); };
  x.fillStyle = PAL.stoneLight; arch(w + 4, h + 2); x.fill();
  // voussoirs
  x.strokeStyle = 'rgba(0,0,0,0.28)'; x.lineWidth = 0.5;
  for (let i = 0; i <= 8; i++) { const a = Math.PI + (i * Math.PI) / 8, c = Math.cos(a), s = Math.sin(a), cy = by - h + w / 2; x.beginPath(); x.moveTo(cx + c * (w / 2), cy + s * (w / 2)); x.lineTo(cx + c * (w / 2 + 2), cy + s * (w / 2 + 2)); x.stroke(); }
  x.fillStyle = '#15110d'; arch(w, h); x.fill();
  x.save(); arch(w, h); x.clip();
  if (bars) {
    x.strokeStyle = '#4b4f55'; x.lineWidth = 1;
    for (let i = 1; i < w / 3.2; i++) { x.beginPath(); x.moveTo(cx - w / 2 + i * 3.2, by - h); x.lineTo(cx - w / 2 + i * 3.2, by - 2.5); x.stroke(); }
    for (let yy = by - h + 4; yy < by - 3; yy += 4.2) { x.beginPath(); x.moveTo(cx - w / 2, yy); x.lineTo(cx + w / 2, yy); x.stroke(); }
    x.fillStyle = '#4b4f55'; for (let i = 1; i < w / 3.2; i++) { x.beginPath(); x.moveTo(cx - w / 2 + i * 3.2 - 1, by - 2.6); x.lineTo(cx - w / 2 + i * 3.2 + 1, by - 2.6); x.lineTo(cx - w / 2 + i * 3.2, by - 0.4); x.fill(); }
  } else {
    planks(x, cx - w / 2, by - h, w, h, '#5f4023', Math.round(cx + w), true, w / 6);
    x.fillStyle = PAL.iron; x.fillRect(cx - w / 2, by - h * 0.7, w, 1.1); x.fillRect(cx - w / 2, by - h * 0.3, w, 1.1); x.fillRect(cx - 0.4, by - h, 0.8, h);
  }
  x.fillStyle = 'rgba(0,0,0,0.4)'; x.fillRect(cx - w / 2, by - h, w, 3);
  x.restore();
}

function logPile(x: Ctx, lx: number, by: number, rows = 3) {
  for (let r = 0; r < rows; r++) for (let i = 0; i < rows - r; i++) { const cx = lx + i * 6.2 + r * 3.1, cy = by - 2.8 - r * 5.2; circ(x, cx, cy, 3.1, PAL.woodDark); circ(x, cx, cy, 2.4, '#d6b27c'); circ(x, cx, cy, 1.3, '#b98f58'); circ(x, cx - 0.5, cy - 0.5, 0.5, '#8a6238'); }
}
/**
 * A trodden yard. The terrain already wears the ground bare round every building (the renderer's
 * worn-ground map), so the yard adds no fill of its own, only what lies on the earth: soft
 * darker patches that fade to nothing well inside the sprite, wheel ruts, straw, chips and
 * pebbles. `col` is kept for the strength of the patches.
 */
function yard(p: Painter, px: number, py: number, w: number, h: number, col = 'rgba(128,100,64,0.6)') {
  const g = p.g, seed = Math.round(px * 7 + py * 3 + w), a = Math.min(0.6, +(/([\d.]+)\)$/.exec(col)?.[1] ?? 0.6));
  // damp, packed patches: radial fades, so there is never an edge
  const n = Math.max(3, Math.round((w * h) / 260));
  for (let i = 0; i < n; i++) {
    const cx = px + w * (0.2 + hash(seed + i, 3) * 0.6), cy = py + h * (0.25 + hash(seed + i, 4) * 0.6), r = Math.min(w, h) * (0.18 + hash(seed + i, 5) * 0.16);
    const gr = g.createRadialGradient(cx, cy, 0, cx, cy, r);
    gr.addColorStop(0, `rgba(84,62,38,${(0.22 * a).toFixed(3)})`); gr.addColorStop(1, 'rgba(84,62,38,0)');
    g.save(); g.translate(cx, cy); g.scale(1.6, 1); g.translate(-cx, -cy); g.fillStyle = gr; g.fillRect(cx - r, cy - r, r * 2, r * 2); g.restore();
  }
  // a pair of ruts curving towards the door
  const ry = py + h * 0.8, rx = px + w * (0.3 + hash(seed, 9) * 0.3);
  g.strokeStyle = `rgba(60,44,26,${(0.28 * a).toFixed(3)})`; g.lineWidth = 0.9;
  for (const o of [0, 4]) { g.beginPath(); g.moveTo(rx + o - 8, ry + 6); g.quadraticCurveTo(rx + o, ry, rx + o + 10, ry - 3); g.stroke(); }
  // straw, chips and pebbles, sparser towards the edge
  for (let i = 0; i < (w * h) / 30; i++) {
    const t = hash(i, seed + 51), u = hash(i, 7) - 0.5, v = hash(7, i + seed) - 0.5, d = Math.max(Math.abs(u), Math.abs(v)) * 2;
    if (hash(i, 52) < d * d) continue;
    const ex = px + w / 2 + u * (w - 6), ey = py + h / 2 + v * (h - 6);
    g.fillStyle = t > 0.8 ? 'rgba(210,186,120,0.5)' : t > 0.5 ? 'rgba(160,150,132,0.55)' : t > 0.25 ? 'rgba(70,52,30,0.35)' : 'rgba(196,174,128,0.3)';
    if (t > 0.8) g.fillRect(ex, ey, 2.2, 0.6); else g.fillRect(ex, ey, 1.2 + t, 0.9);
  }
}
/** Paving on the ground layer whose edge breaks up into loose setts and earth instead of a straight line. */
function paving(g: Ctx, px: number, py: number, w: number, h: number, seed: number, col: string) {
  g.save();
  const n = 11, pts: number[] = [], j = Math.max(3.5, Math.min(w, h) * 0.1);
  for (let i = 0; i < n; i++) pts.push(px + (w * i) / n, py + hash(seed, i) * j);
  for (let i = 0; i < n; i++) pts.push(px + w - hash(seed + 1, i) * j, py + (h * i) / n);
  for (let i = 0; i < n; i++) pts.push(px + w - (w * i) / n, py + h - hash(seed + 2, i) * j);
  for (let i = 0; i < n; i++) pts.push(px + hash(seed + 3, i) * j, py + h - (h * i) / n);
  path(g, pts); g.clip();
  cobbles(g, px - 2, py - 2, w + 4, h + 4, seed, col);
  g.restore();
  // stray setts beyond the edge
  for (let i = 0; i < 18; i++) { const t = hash(seed + i, 7), side = i % 4, ex = side === 0 || side === 2 ? px + t * w : side === 1 ? px + w + 1 + hash(i, seed) * 3 : px - 4 + hash(i, seed) * 3, ey = side === 1 || side === 3 ? py + t * h : side === 0 ? py - 4 + hash(i, seed) * 3 : py + h + 1 + hash(i, seed) * 2; g.fillStyle = shade(col, (hash(i, 9) - 0.5) * 0.3); g.beginPath(); g.roundRect(ex, ey, 3.2, 2.4, 1); g.fill(); }
}
const STONE = PAL.stone;

// ------------------------------------------------------------------------------------ strongholds
/**
 * A curtain wall running north-south. Like a north-south wall segment, it is seen from above:
 * its wall-walk between two parapets, and its near end. (The oblique view would shift it to the
 * right as it runs back, and the castle would no longer fill its footprint.)
 */
function vCurtain(p: Painter, x0: number, w: number, yTop: number, yBot: number, h: number, col: string, seed: number) {
  const { x } = p, t0 = yTop - h, t1 = yBot - h;
  p.meta.plan?.push({ x: x0, y: yBot, w, d: yBot - yTop, h, kind: 'stone', v: true });
  masonry(x, x0, t1, w, h, col, seed);
  x.fillStyle = 'rgba(255,255,255,0.08)'; x.fillRect(x0, t1, 1.2, h); x.fillStyle = 'rgba(0,0,0,0.16)'; x.fillRect(x0 + w - 3, t1, 3, h);
  footing(x, x0, yBot, w, seed);
  // the walk: flagstones in the shade of its parapets
  const walk = mix(col, '#6f6a60', 0.35);
  x.fillStyle = walk; x.fillRect(x0, t0, w, t1 - t0);
  for (let yy = t0, r = 0; yy < t1; yy += 3.2, r++) for (let xx = x0 + 3.2 + (r % 2) * 2, c = 0; xx < x0 + w - 3.2; xx += 4.4, c++) { x.fillStyle = shade(walk, (hash(seed + r, c) - 0.5) * 0.18); x.fillRect(xx + 0.3, yy + 0.3, Math.min(3.8, x0 + w - 3.5 - xx), 2.6); }
  x.fillStyle = 'rgba(0,0,0,0.25)'; x.fillRect(x0 + 3.2, t0, 1.3, t1 - t0);
  x.fillStyle = shade(col, 0.1); x.fillRect(x0, t0, 3.2, t1 - t0); x.fillStyle = mix(col, '#1c1a18', 0.12); x.fillRect(x0 + w - 3.2, t0, 3.2, t1 - t0);
  for (let my = t0 + 1; my < t1 - 4; my += 7.4) {
    x.fillStyle = shade(col, 0.12); x.fillRect(x0, my, 3.2, 4.8); x.fillStyle = 'rgba(255,255,255,0.24)'; x.fillRect(x0, my, 3.2, 0.8); x.fillStyle = 'rgba(0,0,0,0.26)'; x.fillRect(x0, my + 4.8, 3.2, 1.2);
    x.fillStyle = mix(col, '#1c1a18', 0.16); x.fillRect(x0 + w - 3.2, my, 3.2, 4.8); x.fillStyle = 'rgba(0,0,0,0.3)'; x.fillRect(x0 + w - 3.2, my + 4.8, 3.2, 1.2);
  }
  x.fillStyle = 'rgba(0,0,0,0.24)'; x.fillRect(x0, t1 - 0.2, w, 1.2);
  merlons(x, x0, t1, w, shade(col, 0.08), 2, 4.2);
}
/** A well with a little roof. */
function well(x: Ctx, wx: number, wy2: number, roofCol: string) {
  ell(x, wx, wy2, 5.4, 3, '#8f8b82'); ell(x, wx, wy2 - 0.4, 3.8, 2, '#2f4a66'); masonry(x, wx - 5.4, wy2 - 0.2, 10.8, 3, '#9a968c', 2, 3);
  line(x, wx - 5, wy2, wx - 5, wy2 - 10, PAL.wood, 1.3); line(x, wx + 5, wy2, wx + 5, wy2 - 10, PAL.wood, 1.3);
  poly(x, [wx - 7, wy2 - 9.4, wx + 7, wy2 - 9.4, wx + 4.4, wy2 - 13, wx - 4.4, wy2 - 13], roofCol); line(x, wx, wy2 - 9.4, wx, wy2 - 4, '#d8cba6', 0.5);
}
interface Hold {
  /** margin; front and rear tower radius; front and rear tower height; curtain height; side curtain width; how far back the rear curtain stands */
  m: number; fr: number; rr: number; th: number; rth: number; wallH: number; sw: number; back: number;
  keep: [number, number, number]; gate: [number, number, number]; round: boolean; seed: number; turrets?: boolean;
}
/**
 * A stronghold that fills its footprint: a rear curtain between two towers, side curtains running
 * forward, a tall keep standing in an open court, then the front curtain with its gatehouse
 * between the two great front towers.
 */
function stronghold(p: Painter, o: Hold) {
  const { x, g, W, base, color } = p, rs = p.civ.style.roofShape;
  const wall = rs === 'turf' ? '#9a9388' : rs === 'pointed' ? '#b4ad9d' : STONE, dark = mix(wall, '#1c1a18', 0.1), keepCol = mix(wall, '#d9d3c3', 0.3);
  const L = look(p, true), seed = o.seed;
  // each civilization crowns its towers its own way: English battlements, French pepper-pot
  // slate cones and a steep roof on the keep, German timber hoards under tall roofs, and Norse
  // hoards with shingled roofs and a hall roof on the keep
  const civ = rs === 'pointed' ? 'fr' : rs === 'steep' ? 'de' : rs === 'turf' ? 'no' : 'en';
  const round = o.round && (civ === 'en' || civ === 'fr'), hoard = civ === 'no';
  o = { ...o, round };
  const ov = o.round ? 3 : 2.5, lx = o.m + o.fr + 1.5, rx = W - lx, lrx = o.m + o.rr + ov, rrx = W - lrx, backY = base - o.back;
  const tower = (cx: number, yb: number, r: number, h: number, col: string, rear: boolean, sd: number) => {
    if (o.round) { roundTower(p, cx, yb, r, h, col, { roof: civ === 'fr' || (rear && !o.turrets), cone: civ === 'fr' ? 1.45 : 1, seed: sd, slits: rear ? 1 : 2, cross: !rear, flag: 1 }); return; }
    const rr = hoard ? r - 5 : civ === 'de' ? r - 1.5 : r, dd = rr * 0.8, b: Blk = { x: cx - rr, y: yb, w: 2 * rr - KX * dd, d: dd, h: hoard ? h - 8 : h };
    stoneBlock(p, b, col, { roof: civ === 'en' && !rear ? 'cren' : 'pyr', hoard, rise: hoard ? r * 1.5 : civ === 'de' ? rr * 2.6 : undefined, seed: sd, slits: rear ? 1 : 2, sideSlits: 0, flag: 1 });
  };
  // the court: paving with trodden earth showing through, and a soft edge
  { g.save(); g.beginPath(); g.rect(lx - o.sw / 2, backY - 6, rx - lx + o.sw, base - backY + 6); g.clip(); cobbles(g, lx - o.sw / 2, backY - 6, rx - lx + o.sw, base - backY + 6, seed, '#a09886'); g.restore();
    for (let i = 0; i < 18; i++) { const cx = lx + hash(seed + i, 3) * (rx - lx), cy = backY + hash(i, seed + 4) * (base - backY); g.fillStyle = 'rgba(120,96,62,0.35)'; g.beginPath(); g.ellipse(cx, cy, 4 + hash(i, 5) * 7, 2 + hash(i, 6) * 3, 0, 0, 6.3); g.fill(); } }
  // the rear curtain and its towers
  stoneBlock(p, { x: lrx, y: backY, w: rrx - lrx - KX * 7, d: 7, h: o.wallH + 3 }, dark, { seed: seed + 1, sideSlits: 0 });
  tower(lrx, backY + 3, o.rr, o.rth, dark, true, seed + 2);
  tower(rrx, backY + 3, o.rr, o.rth, dark, true, seed + 3);
  // the side curtains
  vCurtain(p, lx - o.sw / 2, o.sw, backY + 6, base - 4, o.wallH, wall, seed + 5);
  vCurtain(p, rx - o.sw / 2, o.sw, backY + 6, base - 4, o.wallH, mix(wall, '#1c1a18', 0.05), seed + 6);
  // the keep
  const [kw, kd, kh] = o.keep, kb: Blk = { x: Math.round(W * 0.46 - (kw + KX * kd) / 2), y: backY + 12 + KY * kd, w: kw, d: kd, h: kh };
  const turrets = o.turrets && (civ === 'en' || civ === 'fr');
  const turret = (u: number, d: number) => { const [cx, cy] = pr(kb, u, d, kb.h); p.up = true; roundTower(p, cx, cy + 3, Math.max(4.5, kw * 0.1), 15 + kw * 0.12, mix(keepCol, '#ffffff', 0.06), { roof: civ === 'fr', cone: 1.5, seed: seed + u + d, slits: 1 }); p.up = false; };
  if (turrets && civ === 'fr') { turret(3, kd - 3); turret(kw - 3, kd - 3); }
  const keepRoof = civ === 'en' ? (o.turrets ? 'cren' : 'cren') : civ === 'fr' ? 'hip' : civ === 'no' ? 'gx' : o.turrets ? 'hip' : 'pyr';
  stoneBlock(p, { ...kb, h: hoard ? kb.h - 8 : kb.h }, keepCol, { seed: seed + 7, slits: 0, sideSlits: 2, flag: 2, roof: keepRoof, hoard, rise: civ === 'fr' ? kw * 0.62 : civ === 'de' ? kw * (o.turrets ? 0.6 : 1.1) : civ === 'no' ? kd * 0.75 : undefined });
  if (turrets && civ === 'en') { turret(3, kd - 3); turret(kw - 3, kd - 3); }
  const nl = kw > 40 ? 3 : 2;
  for (let i = 0; i < nl; i++) { const f = (i + 0.5) / nl; lancet(x, kb.x + kb.w * f, kb.y - kh * 0.36, 4, 10.5, '#27313b'); lancet(x, kb.x + kb.w * f, kb.y - kh * 0.66, 3.4, 8, '#27313b'); }
  slit(x, kb.x + kb.w / 2, kb.y - kh * 0.16, 6, true);
  banner(x, kb.x + 6.5, kb.y - kh + 6, 6.5, 13, color); banner(x, kb.x + kb.w - 6.5, kb.y - kh + 6, 6.5, 13, color);
  if (turrets) { turret(3, 3); turret(kw - 3, 3); }
  // the court before the keep: a well, a cart and stores
  well(x, lx + o.sw / 2 + 8, kb.y + 2, L.roof === 'thatch' ? PAL.thatch : L.roofCol);
  barrel(x, rx - o.sw / 2 - 6, kb.y + 1, 2.4, 5.4); barrel(x, rx - o.sw / 2 - 11, kb.y + 3, 2.4, 5.4); sack(x, kb.x + kb.w + KX * kd - 2, kb.y - 6);
  // the front curtain, its gatehouse and the great front towers
  const fcw = rx - lx - KX * 6;
  stoneBlock(p, { x: lx, y: base - 1, w: fcw, d: 6, h: o.wallH }, wall, { seed: seed + 8, sideSlits: 0 });
  for (const f of [0.17, 0.83]) { slit(x, lx + fcw * f, base - o.wallH * 0.55, 6, true); banner(x, lx + fcw * (f < 0.5 ? 0.3 : 0.7), base - o.wallH + 3, 5.2, 9, color); }
  const [gw, gd, gh] = o.gate, gb: Blk = { x: (W - gw - KX * gd) / 2, y: base + 1, w: gw, d: gd, h: gh };
  stoneBlock(p, gb, mix(wall, '#d9d3c3', 0.14), { seed: seed + 9, sideSlits: 1 });
  gateway(x, gb.x + gb.w / 2, gb.y, gw * 0.44, gh * 0.58);
  slit(x, gb.x + 5.5, gb.y - gh * 0.78, 5.5, true); slit(x, gb.x + gb.w - 5.5, gb.y - gh * 0.78, 5.5, true);
  banner(x, gb.x + gb.w / 2, gb.y - gh + 3, 7, 10, color);
  tower(lx, base - 1, o.fr, o.th, wall, false, seed + 10);
  tower(rx, base - 1, o.fr, o.th, wall, false, seed + 11);
  if (o.round) ivy(x, lx - o.fr + 1, base - 2, 18, seed);
}

// ------------------------------------------------------------------------------------ the buildings
/** variant: for walls, 'h' (running east-west), 'v' (north-south) or 'x' (corner or junction). */
export function drawBuilding(p: Painter, type: string, variant = 'h') {
  const { x, g, civ, color, W, H, base, meta } = p;
  const st = civ.style;
  const top = p.top;
  const turf = st.roofShape === 'turf';
  const stoneCol = turf ? '#9a9388' : st.roofShape === 'pointed' ? '#b4ad9d' : STONE;
  switch (type) {
    case 'farm': {
      // A field worked by hand: tilled earth that fades into the trodden headland, furrows that
      // follow the lie of the land, crops that grow unevenly with gaps, and only a stretch of
      // fence. variant 'f0'..'f3' (chosen from the farm's position) picks the crop and layout;
      // a trailing 'e' is a harvested-out field of stubble. Everything flat is on the ground layer.
      const vm = /^f(\d)(e?)$/.exec(variant), V = vm ? +vm[1] % 4 : 0, spent = !!(vm && vm[2]);
      const seed = 31 + V * 97;
      const h = (a: number, b: number) => hash(seed + a, b);
      const fx0 = 4, fy0 = top + 4, fw = W - 8, fh = H - 8;
      // the outline wanders a little, so the field is not a box
      const edge = (inset: number) => {
        const pts: number[] = [];
        const n = 7;
        const side = (ax: number, ay: number, bx: number, by: number, k: number) => { for (let i = 0; i < n; i++) { const t = i / n, j = (h(k, i) - 0.5) * 3.2; pts.push(ax + (bx - ax) * t + (ay === by ? 0 : j), ay + (by - ay) * t + (ay === by ? j : 0)); } };
        side(fx0 + inset, fy0 + inset, fx0 + fw - inset, fy0 + inset, 1); side(fx0 + fw - inset, fy0 + inset, fx0 + fw - inset, fy0 + fh - inset, 2);
        side(fx0 + fw - inset, fy0 + fh - inset, fx0 + inset, fy0 + fh - inset, 3); side(fx0 + inset, fy0 + fh - inset, fx0 + inset, fy0 + inset, 4);
        return pts;
      };
      // trodden headland, then soil in two steps so the edge is soft
      poly(g, edge(-3.5), 'rgba(112,92,60,0.18)'); poly(g, edge(-1.5), 'rgba(106,84,54,0.32)');
      const soil = spent ? '#7c6446' : ['#6f5536', '#735838', '#6c5235', '#76593a'][V];
      poly(g, edge(0.5), soil);
      // soil tone drifts across the field
      for (let i = 0; i < 26; i++) { const r = 6 + h(10, i) * 12; g.fillStyle = h(11, i) > 0.5 ? 'rgba(150,120,80,0.10)' : 'rgba(50,36,22,0.10)'; g.beginPath(); g.ellipse(fx0 + 6 + h(12, i) * (fw - 12), fy0 + 6 + h(13, i) * (fh - 12), r, r * 0.7, h(14, i) * 3, 0, 6.3); g.fill(); }
      g.save(); path(g, edge(1)); g.clip();
      // furrows: across the view or along it, gently bowed
      const across = V % 2 === 0, rows = across ? 12 + (V >> 1) * 2 : 13, bow = (h(20, 0) - 0.5) * 5;
      const span = across ? fh : fw, gap = span / rows;
      const at = (i: number, t: number) => { const off = i * gap + gap * 0.5 + Math.sin(t * Math.PI) * bow; return across ? [fx0 + t * fw, fy0 + off] : [fx0 + off, fy0 + t * fh]; };
      for (let i = 0; i < rows; i++) {
        // ridge lit on its upper-left side, furrow shaded below it
        for (const [d, col, wdt] of [[gap * 0.32, 'rgba(40,28,16,0.38)', gap * 0.34], [-gap * 0.12, 'rgba(170,138,96,0.22)', gap * 0.2]] as [number, string, number][]) {
          g.strokeStyle = col; g.lineWidth = wdt; g.beginPath();
          for (let s = 0; s <= 8; s++) { const [px, py] = at(i, s / 8); if (s) g.lineTo(px + (across ? 0 : d), py + (across ? d : 0)); else g.moveTo(px + (across ? 0 : d), py + (across ? d : 0)); }
          g.stroke();
        }
      }
      // clods and stones turned up by the plough
      for (let i = 0; i < 70; i++) { g.fillStyle = h(30, i) > 0.82 ? 'rgba(160,150,132,0.7)' : h(30, i) > 0.4 ? 'rgba(48,34,20,0.35)' : 'rgba(150,118,80,0.35)'; g.fillRect(fx0 + h(31, i) * fw, fy0 + h(32, i) * fh, 1 + h(33, i) * 0.8, 0.8); }
      // crops: plants along each ridge, in patches of better and worse growth, with gaps
      const crop = spent ? null : [
        { a: '#b39a52', b: '#9c8644', hi: '#d2bd72', tall: 5.5, step: 2.1 }, // wheat, nearly ripe
        { a: '#7f9a4c', b: '#6c8742', hi: '#a2b866', tall: 4.2, step: 2.3 }, // young barley
        { a: '#a3974e', b: '#87884a', hi: '#c4b468', tall: 5, step: 2.2 },   // oats, turning
        { a: '#5f7f3e', b: '#4f6e36', hi: '#86a456', tall: 2.6, step: 4.2 }, // beans / turnips in clumps
      ][V];
      for (let i = 0; i < rows; i++) {
        const len = across ? fw : fh, n = Math.floor(len / (crop ? crop.step : 3.2));
        for (let c = 0; c < n; c++) {
          const t = (c + 0.5 + (h(40 + i, c) - 0.5) * 0.6) / n;
          const [px, py] = at(i, t);
          // growth: a broad patchiness, then single gaps
          const patch = hash(seed + Math.floor(px / 22) * 7, Math.floor(py / 20) * 13 + 5), g1 = h(50 + i, c);
          if (spent) {
            // stubble: short pale stalks, many missing
            if (g1 < 0.45) continue;
            g.fillStyle = g1 > 0.8 ? '#c9b27a' : '#a8925e'; g.fillRect(px, py - 1.6, 0.7, 1.6);
            continue;
          }
          const cp = crop!;
          if (g1 < 0.12 + (1 - patch) * 0.22) continue;
          const tall = cp.tall * (0.55 + patch * 0.45) * (0.8 + h(60 + i, c) * 0.4);
          const col = h(70 + i, c) > 0.5 ? cp.a : cp.b;
          if (V === 3) {
            // low leafy clumps
            ell(g, px + 0.6, py + 0.6, 1.9, 1.1, 'rgba(30,24,12,0.35)');
            ell(g, px, py - 0.4, 1.8 * (0.7 + patch * 0.4), 1.3, col); ell(g, px - 0.5, py - 0.9, 0.9, 0.6, cp.hi);
            continue;
          }
          // a tuft of stalks leaning a little with the wind, shadow side to the right
          g.lineWidth = 0.75;
          for (let k = 0; k < 3; k++) {
            const ox = (k - 1) * 0.8, lean = 0.6 + (h(80 + k, c + i * 40) - 0.5) * 1.2;
            g.strokeStyle = k === 2 ? cp.b : col; g.beginPath(); g.moveTo(px + ox, py); g.lineTo(px + ox + lean, py - tall * (0.8 + k * 0.1)); g.stroke();
          }
          if (V !== 1 && h(90 + i, c) > 0.35) { g.fillStyle = cp.hi; g.fillRect(px + 0.3, py - tall - 0.4, 1.1, 1.4); }
        }
      }
      // a few weeds and poppies at the margins
      for (let i = 0; i < 14; i++) { const ex = h(100, i) > 0.5, px = ex ? fx0 + 2 + h(101, i) * (fw - 4) : fx0 + (h(102, i) > 0.5 ? fw - 3 : 2), py = ex ? fy0 + (h(103, i) > 0.5 ? fh - 2 : 3) : fy0 + 3 + h(104, i) * (fh - 6); g.fillStyle = 'rgba(86,120,56,0.8)'; g.fillRect(px, py - 2, 0.8, 2.2); if (h(105, i) > 0.75 && !spent) circ(g, px + 0.4, py - 2.3, 0.8, '#b8463a'); }
      g.restore();
      // the farmer's things: sheaves when ripe or harvested, a basket, a scarecrow in the owner's colour
      const stooks = spent ? [[16, top + 30], [24, top + 62], [70, top + 44]] : V === 0 || V === 2 ? [[14 + V * 18, top + H - 12], [21 + V * 18, top + H - 10]] : [];
      for (const [hx, hy] of stooks) { ell(x, hx + 1.4, hy + 0.6, 4, 1.3, 'rgba(0,0,0,0.2)'); poly(x, [hx - 3.4, hy, hx - 1, hy - 8, hx + 1, hy - 8, hx + 3.4, hy], spent ? '#bfa45e' : '#c4a752'); line(x, hx - 2.2, hy - 4.4, hx + 2.2, hy - 4.4, '#7d6230', 0.9); x.fillStyle = 'rgba(0,0,0,0.18)'; x.fillRect(hx + 0.6, hy - 7.5, 1.6, 7); }
      const scx = [W - 18, 22, W - 26, 30][V], scy = top + [H - 14, 34, 40, H - 20][V];
      ell(x, scx + 3, scy + 0.5, 4.5, 1.2, 'rgba(0,0,0,0.2)');
      line(x, scx, scy, scx, scy - 17, PAL.wood, 1.6); line(x, scx - 6.5, scy - 11.5 + (V - 1.5) * 0.4, scx + 6.5, scy - 11.5 - (V - 1.5) * 0.4, PAL.wood, 1.4);
      rrect(x, scx - 3.6, scy - 12.6, 7.2, 8.4, 1.5, color); x.fillStyle = 'rgba(0,0,0,0.22)'; x.fillRect(scx + 0.8, scy - 12.6, 2.8, 8.4);
      circ(x, scx, scy - 16, 2.7, '#d0b676'); x.fillStyle = '#5e4128'; x.beginPath(); x.ellipse(scx, scy - 18, 4.4, 1.3, 0, 0, 6.3); x.fill(); rrect(x, scx - 2.2, scy - 21, 4.4, 3, 1.2, '#6e4c2c');
      // a stretch of wattle fence along one or two sides, with a leaning post or two where it stops
      const runs: [number, number, number, number][] = [
        [[3, top + 5, W * 0.62, top + 5], [3, top + 5, 3, top + H * 0.55]],
        [[W * 0.3, top + 5, W - 3, top + 5]],
        [[3, top + 5, 3, top + H - 3], [3, top + H - 3, W * 0.4, top + H - 3]],
        [[W - 3, top + 8, W - 3, top + H * 0.7], [W * 0.15, top + 5, W * 0.45, top + 5]],
      ][V] as [number, number, number, number][];
      for (const [ax, ay, bx, by] of runs) fence(x, ax, ay, bx, by);
      for (let i = 0; i < 2; i++) { const px = [W - 6, 8, W - 8, 10][(V + i) % 4], py = top + [H - 4, H - 6, 9, H - 5][(V + i * 2) % 4], lean = (h(110, i) - 0.5) * 3; line(x, px, py, px + lean, py - 6, PAL.wood, 1.5); }
      break;
    }
    case 'palisade': {
      const stake = (sx: number, ty: number, by: number, w: number, i: number) => {
        const c = hash(i, 5) > 0.5 ? PAL.wood : '#84603a';
        x.fillStyle = c; x.beginPath(); x.moveTo(sx, by); x.lineTo(sx, ty); x.lineTo(sx + w / 2, ty - w * 0.95); x.lineTo(sx + w, ty); x.lineTo(sx + w, by); x.fill();
        x.fillStyle = 'rgba(255,255,255,0.16)'; x.fillRect(sx + 0.5, ty, 1, by - ty); x.fillStyle = 'rgba(0,0,0,0.26)'; x.fillRect(sx + w - 1.3, ty - 1, 1.3, by - ty + 1);
        x.fillStyle = 'rgba(40,24,10,0.3)'; x.fillRect(sx + w * 0.4, ty + 3 + hash(i, 9) * 8, 0.7, 4);
      };
      x.fillStyle = 'rgba(0,0,0,0.22)';
      if (variant === 'v') {
        x.fillRect(19.5, top - 8, 5, H + 6);
        planks(x, 12.4, top - 14, 7.2, H + 12, PAL.wood, 3, true, 3.6);
        x.fillStyle = 'rgba(0,0,0,0.25)'; x.fillRect(17.6, top - 14, 2, H + 12);
        for (let i = 0; i < 6; i++) { const cy = top - 13.4 + i * 5.4; ell(x, 16, cy + 0.9, 3.9, 2.5, 'rgba(0,0,0,0.3)'); ell(x, 16, cy, 3.9, 2.5, i % 2 ? '#8f6a40' : '#7d5a34'); ell(x, 15.4, cy - 0.3, 2.2, 1.3, '#c9a46c'); circ(x, 15.4, cy - 0.3, 0.5, '#8a6238'); }
      } else {
        x.fillRect(1, top + H - 5, W + 3, 4.5);
        for (let i = 0; i < 5; i++) stake(-0.4 + i * 6.5, top + 5 + (i % 2) * 2, top + H - 2, 6.4, i);
        x.fillStyle = PAL.woodDark; x.fillRect(0, top + 13, W, 2.4); x.fillRect(0, top + 23, W, 2); x.fillStyle = 'rgba(255,255,255,0.14)'; x.fillRect(0, top + 13, W, 0.6);
      }
      break;
    }
    case 'stoneWall': {
      const col = '#a9a69c', hgt = 18;
      if (variant === 'v') {
        // running north-south: we look down on the wall-walk, battlements along both edges
        const x0 = 7, x1 = 25;
        x.fillStyle = 'rgba(0,0,0,0.24)'; x.fillRect(x1, top - hgt + 8, 6, H + 4);
        masonry(x, x0, top + H - hgt, x1 - x0, hgt - 1, col, 3);
        footing(x, x0, top + H - 1, x1 - x0, 3, false);
        x.fillStyle = shade(col, 0.2); x.fillRect(x0, top - hgt, x1 - x0, H);
        masonry(x, x0 + 3.4, top - hgt, x1 - x0 - 6.8, H, mix(col, '#c9c4b6', 0.5), 7, 5);
        for (let i = 0; i < 4; i++) { const my = top - hgt + 1 + i * 8; x.fillStyle = shade(col, 0.1); x.fillRect(x0, my, 3.4, 5); x.fillStyle = 'rgba(255,255,255,0.22)'; x.fillRect(x0, my, 3.4, 0.8); x.fillStyle = 'rgba(0,0,0,0.25)'; x.fillRect(x0, my + 5, 3.4, 1.2); x.fillStyle = mix(col, '#1c1a18', 0.16); x.fillRect(x1 - 3.4, my, 3.4, 5); x.fillStyle = 'rgba(0,0,0,0.28)'; x.fillRect(x1 - 3.4, my + 5, 3.4, 1.2); }
      } else if (variant === 'x') {
        // a corner or junction: a square bastion as deep as the tile
        x.fillStyle = 'rgba(0,0,0,0.24)'; x.fillRect(2, top + H - 3, W + 3, 4);
        masonry(x, 0, top + H - hgt, W, hgt - 1, col, 5);
        footing(x, 0, top + H - 1, W, 5, false);
        x.fillStyle = shade(col, 0.2); x.fillRect(0, top - hgt, W, H);
        masonry(x, 3.4, top - hgt + 3.4, W - 6.8, H - 6.8, mix(col, '#c9c4b6', 0.5), 9, 5);
        merlons(x, 0, top - hgt + 0.2, W, mix(col, '#1c1a18', 0.18), 3, 4.2);
        for (let i = 0; i < 4; i++) { const my = top - hgt + 2 + i * 7.6; x.fillStyle = shade(col, 0.1); x.fillRect(0, my, 3.2, 4.6); x.fillStyle = mix(col, '#1c1a18', 0.16); x.fillRect(W - 3.2, my, 3.2, 4.6); }
        x.fillStyle = 'rgba(0,0,0,0.2)'; x.fillRect(0, top + H - hgt - 0.2, W, 1.2);
        merlons(x, 0, top + H - hgt, W, shade(col, 0.1), 3, 4.8);
      } else {
        // running east-west: front face, wall-walk on top, battlements front and back
        const yb = top + 26, yt = yb - hgt;
        x.fillStyle = 'rgba(0,0,0,0.24)'; x.fillRect(0, yb - 1, W + 3, 5);
        merlons(x, 0, yt - hgt + 0.4, W, mix(col, '#1c1a18', 0.2), 3, 4.2);
        x.fillStyle = shade(col, 0.2); x.fillRect(0, yt - hgt, W, hgt);
        masonry(x, 0, yt - hgt + 3.2, W, hgt - 6.4, mix(col, '#c9c4b6', 0.5), 9, 5);
        masonry(x, 0, yt, W, hgt, col, 4);
        x.fillStyle = 'rgba(0,0,0,0.22)'; x.fillRect(0, yt - 0.2, W, 1.2);
        footing(x, 0, yb, W, 4);
        merlons(x, 0, yt, W, shade(col, 0.1), 3, 4.8);
      }
      break;
    }
    case 'gate': {
      // variant 'v': the gate stands in a wall running north-south, so its passage opens to the side
      const vert = variant === 'v', ox = 0, oy = top + H - 3;
      if (p.age < 2) {
        // a timber gate: log towers either side of plank doors, a fighting platform above
        const Lw: Look = { ...look(p), wall: 'logs', col: p.age === 0 ? '#7d5c38' : '#86643e', plinth: 0, glazed: false };
        if (vert) {
          const b = blk(ox, oy, 7, 0, 14, 26, 30);
          house(p, b, { roof: 'pyr', L: Lw, door: 0, win: 0, sideWin: 0, seed: 61, ov: 2.5, side: (x2, b2) => { x2.fillStyle = '#1a140e'; x2.fillRect(b2.d * 0.14, b2.h - 22, b2.d * 0.72, 22); planks(x2, b2.d * 0.16, b2.h - 21, b2.d * 0.68, 21, '#b08850', 63, true, 4); x2.fillStyle = '#e8d8b0'; x2.fillRect(b2.d * 0.16, b2.h - 21, b2.d * 0.68, 1); x2.fillStyle = PAL.iron; x2.fillRect(b2.d * 0.22, b2.h - 15, b2.d * 0.56, 1.2); x2.fillRect(b2.d * 0.22, b2.h - 6, b2.d * 0.56, 1.2); } });
          banner(x, b.x + b.w / 2, b.y - b.h + 4, 5, 7.5, color);
        } else {
          const tb = (u: number) => blk(ox, oy, u, 2, 8, 12, 34);
          x.fillStyle = '#1a140e'; x.fillRect(8, oy - 24, 16, 24);
          planks(x, 8.5, oy - 22, 15, 22, '#6a4a28', 64, true, 3.75); x.fillStyle = PAL.iron; x.fillRect(8.5, oy - 17, 15, 1.2); x.fillRect(8.5, oy - 6, 15, 1.2); x.fillRect(15.8, oy - 22, 0.6, 22);
          house(p, tb(0), { roof: 'pyr', L: Lw, door: 0, win: 0, sideWin: 0, seed: 65, ov: 2 });
          // platform and its rail between the towers
          planks(x, 6, oy - 27, 20, 3.4, PAL.woodDark, 66, false, 1.7); for (let i = 0; i < 4; i++) line(x, 8 + i * 5.3, oy - 27, 8 + i * 5.3, oy - 32, PAL.wood, 1.1); line(x, 7, oy - 31.5, 25, oy - 31.5, PAL.woodLight, 1);
          house(p, tb(23), { roof: 'pyr', L: Lw, door: 0, win: 0, sideWin: 0, seed: 67, ov: 2 });
          banner(x, 16, oy - 25, 5, 7, color);
        }
        break;
      }
      const col = '#9c988e';
      if (vert) {
        const b = blk(ox, oy, 4, 0, 17, 22, 30);
        stoneBlock(p, b, col, { seed: 71, sideSlits: 0, roof: 'cren' });
        x.save(); onSide(x, b);
        const aw = b.d * 0.5, ah = 20, ac = b.d * 0.5, ab = b.h;
        x.fillStyle = PAL.stoneLight; x.beginPath(); x.moveTo(ac - aw / 2 - 2, ab); x.lineTo(ac - aw / 2 - 2, ab - ah + aw / 2); x.arc(ac, ab - ah + aw / 2, aw / 2 + 2, Math.PI, 0); x.lineTo(ac + aw / 2 + 2, ab); x.fill();
        x.fillStyle = '#15110d'; x.beginPath(); x.moveTo(ac - aw / 2, ab); x.lineTo(ac - aw / 2, ab - ah + aw / 2); x.arc(ac, ab - ah + aw / 2, aw / 2, Math.PI, 0); x.lineTo(ac + aw / 2, ab); x.fill();
        planks(x, ac - aw / 2 + 0.4, ab - ah + aw / 2, aw - 0.8, ah - aw / 2, '#5f4023', 73, true, aw / 4);
        x.fillStyle = 'rgba(0,0,0,0.3)'; x.fillRect(ac - aw / 2, ab - ah + aw / 2, aw, ah - aw / 2);
        x.restore();
        slit(x, b.x + b.w / 2, b.y - 18, 6, true);
        banner(x, b.x + b.w / 2, b.y - b.h + 3, 5.5, 7.5, color);
        break;
      }
      const yb = top + H - 3, hgt = 34, yt = yb - hgt;
      x.fillStyle = 'rgba(0,0,0,0.24)'; x.fillRect(1, yb - 1, W + 3, 4);
      merlons(x, 1.5, yt - 5.6, W - 1.5, mix(col, '#1c1a18', 0.22), 3, 4);
      x.fillStyle = shade(col, 0.2); x.fillRect(0, yt - 5.6, W, 5.8);
      masonry(x, 0, yt, W, hgt, col, 6);
      x.fillStyle = 'rgba(255,255,255,0.1)'; x.fillRect(0, yt, 1.3, hgt); x.fillStyle = 'rgba(0,0,0,0.12)'; x.fillRect(W - 5, yt, 5, hgt);
      for (const bx of [0, W - 5.5]) { masonry(x, bx, yt - 1, 5.5, hgt + 1, mix(col, '#ffffff', 0.06), 11 + bx); x.fillStyle = 'rgba(0,0,0,0.2)'; x.fillRect(bx + 4.8, yt, 0.9, hgt); }
      gateway(x, W / 2, yb, 17, 23, false);
      x.fillStyle = 'rgba(0,0,0,0.22)'; x.fillRect(0, yt - 0.2, W, 1.2);
      merlons(x, 0, yt, W, shade(col, 0.08), 3, 4.8);
      banner(x, W / 2, yt + 2.6, 6, 7.5, color);
      footing(x, 0, yb, 6, 3); footing(x, W - 6, yb, 6, 5);
      break;
    }
    case 'watchtower': {
      // Castle Age: stone with a timber hoard and a tall roof. Feudal: a timber stage on a stone
      // base. Dark Age: all timber.
      const ox = 2, oy = base, L = look(p, true);
      const B = (u: number, d: number, w: number, dd: number, h: number) => blk(ox, oy, u, d, w, dd, h);
      yard(p, 4, base - 22, W - 8, 24);
      const tb = B(16, 8, 22, 20, p.age === 2 ? 62 : p.age === 1 ? 30 : 0);
      if (p.age === 2) {
        stoneBlock(p, tb, L.stone, { roof: 'pyr', hoard: true, flag: 1, slits: 2, sideSlits: 1, seed: 41, ivy: 14 });
        door(x, tb.x + tb.w / 2, base - KY * 8, 7, 11, true, true);
        banner(x, tb.x + tb.w / 2, tb.y - 36, 6.5, 9, color);
      } else {
        if (p.age === 1) { stoneBlock(p, tb, L.stone, { roof: 'none', slits: 1, sideSlits: 1, seed: 41 }); door(x, tb.x + tb.w / 2, tb.y, 7, 11, true, true); }
        const ub: Blk = { x: tb.x - 1.5 - KX * 1.5, y: tb.y - tb.h + KY * 1.5, w: tb.w + 3, d: tb.d + 3, h: p.age === 1 ? 30 : 56 };
        const Lt: Look = { ...L, wall: p.age === 1 && !L.turf ? 'frame' : 'logs', col: p.age === 1 && !L.turf ? L.col : '#80603c', plinth: 0, glazed: false };
        p.up = p.age === 1; house(p, ub, { roof: 'pyr', L: Lt, door: p.age === 0 ? 7 : 0, win: 0, sideWin: 1, seed: 43, ov: 3.5, front: (x2, b2) => { x2.fillStyle = '#1b1612'; for (let i = 0; i < 2; i++) x2.fillRect(b2.x + 6 + i * (b2.w - 15), b2.y - b2.h + 5, 3, 4); banner(x2, b2.x + b2.w / 2, b2.y - b2.h + 8, 6, 9, color); } });
        p.up = false;
        const q = pr(ub, ub.w / 2, ub.d / 2, ub.h + riseFor(ub, 'pyr', Lt, Lt.roof)); meta.flags.push([q[0], q[1], 1]);
      }
      // a ladder and firewood at the foot
      line(x, tb.x - 6, base + 0.5, tb.x - 2.6, base - 15, PAL.woodLight, 1); line(x, tb.x - 2.4, base + 0.5, tb.x + 1, base - 15, PAL.woodLight, 1); for (let i = 1; i < 5; i++) line(x, tb.x - 6 + i * 0.68, base + 0.5 - i * 3.1, tb.x - 2.4 + i * 0.68, base + 0.5 - i * 3.1, PAL.woodLight, 0.8);
      logPile(x, W - 16, base + 1, 2);
      break;
    }
    case 'fortress':
      // a square stronghold: square towers, a keep, and a gatehouse
      stronghold(p, { m: 1, fr: 9, rr: 8, th: 50, rth: 46, wallH: 22, sw: 12, back: 66, keep: [30, 20, 64], gate: [26, 12, 34], round: false, seed: 21 });
      break;
    case 'castle':
      // the greatest building: round towers at the four corners, the keep rising high over the court
      stronghold(p, { m: 1, fr: 13, rr: 11, th: 72, rth: 66, wallH: 30, sw: 15, back: 92, keep: [44, 26, 96], gate: [34, 16, 48], round: true, seed: 31, turrets: true });
      break;
    case 'townCenter': {
      // the heart of the town: a great hall across the back of the plot, a storehouse forward on
      // the left, the gabled entrance wing running from the hall to the square, and the bell
      // tower, the tallest thing in town after the castle (timber in the Dark Age)
      const L = look(p, true), Lm = look(p);
      yard(p, 2, base - 50, W - 4, 52);
      if (p.age > 0) paving(g, 22, base - 12, 64, 14, 13, '#a59c88');
      const hall: Blk = { x: 5, y: base - 56, w: 80, d: 30, h: 26 };
      const hr = house(p, hall, { roof: 'gx', L, win: 5, door: 0, sideWin: 2, seed: 3 });
      chimney(p, hall, 'gx', hr, 12, 20, 8); chimney(p, hall, 'gx', hr, 64, 20, 8);
      const store: Blk = { x: 2, y: base - 20, w: 24, d: 26, h: 15 };
      house(p, store, { roof: p.age === 0 ? 'hip' : 'gx', L: Lm, door: 6, doorAt: 0.45, win: 0, seed: 9 });
      // the bell tower
      const tb: Blk = { x: 96, y: base - 26, w: 19, d: 14, h: p.age === 0 ? 74 : p.age === 1 ? 92 : 100 };
      if (p.age === 0) house(p, tb, { roof: 'pyr', L: { ...L, wall: L.turf ? 'logs' : 'frame', col: L.turf ? L.col : '#a08a66', plinth: 0.15 }, door: 6, win: 0, sideWin: 0, seed: 17 });
      else stoneBlock(p, tb, L.turf ? '#93806a' : L.stone, { roof: 'pyr', flag: 2, seed: 17, slits: 2, sideSlits: 2, ivy: p.age === 2 ? 26 : 0 });
      { const cx = tb.x + tb.w / 2, ty = tb.y - tb.h; x.fillStyle = '#1d1a17'; x.beginPath(); x.arc(cx, ty + 13, 4.4, Math.PI, 0); x.fill(); x.fillRect(cx - 4.4, ty + 13, 8.8, 6); circ(x, cx, ty + 13.5, 2.4, '#d9b45a'); x.fillStyle = '#b08a34'; x.fillRect(cx - 2.8, ty + 15.2, 5.6, 1.1);
        meta.bell = [cx, ty + 14];
        if (p.age > 0) { banner(x, cx, ty + 28, 7.5, 13, color); door(x, cx, tb.y, 7, 11.5, true, true); } else { const q = pr(tb, tb.w / 2, tb.d / 2, tb.h + riseFor(tb, 'pyr', L, L.roof)); meta.flags.push([q[0], q[1], 2]); } }
      // the entrance wing, gable to the front, with steps and banners
      const wing: Blk = { x: 30, y: base - 1, w: 36, d: 62, h: 25 };
      house(p, wing, { roof: 'gd', L, door: 11, doorH: 15, win: 2, sideWin: 3, seed: 23 });
      banner(x, wing.x + 5, wing.y - wing.h + 4, 4.6, 8.5, color); banner(x, wing.x + wing.w - 5, wing.y - wing.h + 4, 4.6, 8.5, color);
      box(p, wing, wing.w / 2 - 9, -5, 0, 18, 4, 2.2, '#9a958a'); box(p, wing, wing.w / 2 - 7.5, -2.6, 0, 15, 2, 3.2, '#a39e93');
      // a well, a cart and goods in the yard
      well(x, 84, base - 4, L.roof === 'thatch' ? PAL.thatch : L.roofCol);
      cart(x, 15, base + 1, p.age === 0 ? 'hay' : 'sacks');
      crate(x, W - 24, base + 2, 5); barrel(x, W - 14, base + 2); sack(x, W - 7, base + 2); barrel(x, 74, base + 1.2, 2.4, 5.4);
      break;
    }
    case 'house': {
      // Four plans chosen from a hash of the position (variant 'p0'..'p3', 'm' mirrored: the plan
      // is laid out the other way round, never the picture flipped, so the light stays right):
      // 0 a cottage with its gable to the lane and a lean-to, 1 a wide front with the door in the
      // middle and a garden, 2 an L of a hall and a gabled wing, 3 a tall house of two storeys
      // with a jettied upper floor. Roof tone, garden, fence and props also follow the hash.
      const vm = /^p(\d)(m?)$/.exec(variant), V = vm ? +vm[1] % 4 : 0, M = !!(vm && vm[2]), hs = 7 + V * 31 + (M ? 13 : 0);
      const ox = 2, oy = base, L0 = look(p), low = L0.age === 0 ? 0.88 : 1;
      const tone = (hash(hs, 1) - 0.5) * 0.16;
      const L: Look = { ...L0, roofCol: shade(L0.roofCol, tone), col: shade(L0.col, (hash(hs, 2) - 0.5) * 0.08) };
      const B = (u: number, d: number, w: number, dd: number, h: number) => blk(ox, oy, u, d, w, dd, Math.round(h * low));
      const chimCol = L.age === 0 ? '#8a7b66' : '#8f8881';
      const garden = (gx: number, gy: number, gw: number, rows: number) => {
        // vegetable beds on the ground layer, a low fence on the structure
        for (let r = 0; r < rows; r++) { g.fillStyle = '#5e4429'; g.fillRect(gx, gy - r * 3.4, gw, 2.4); for (let c = 0; c < gw / 2.6; c++) if (hash(hs + r, c) > 0.2) { g.fillStyle = ['#6f9440', '#86a646', '#5d8a3c'][(r + c) % 3]; g.beginPath(); g.ellipse(gx + 1.3 + c * 2.6, gy - r * 3.4 + 0.6, 1.1, 0.9, 0, 0, 6.3); g.fill(); } }
      };
      const flowers = (fx: number, fy: number, n: number) => { g.fillStyle = 'rgba(70,104,48,0.75)'; g.fillRect(fx, fy, n * 4, 2.4); for (let i = 0; i < n; i++) circ(x, fx + 2 + i * 4, fy + 0.6, 1.1, ['#e8705a', '#f0d04a', '#f4f1e4', '#c98ad8'][(hs + i) % 4]); };
      yard(p, 2, base - 40, W - 4, 42, 'rgba(128,100,64,0.42)');
      if (V === 0) {
        // the gable to the lane, the long side running back, a lean-to store beside it
        const main = B(M ? 4 : 7, 8, 24, 40, 16);
        const r = house(p, main, { roof: 'gd', L, win: 0, door: 6.5, doorAt: M ? 0.38 : 0.62, sideWin: 2, seed: hs });
        chimney(p, main, 'gd', r, M ? main.w - 10 : 5, 26, 5, chimCol);
        house(p, B(M ? 29 : 1, 2, 12, 16, 9), { roof: 'shed', rise: 5, L, door: 0, win: 0, sideWin: 0, seed: hs + 3, front: (x2, b2) => { x2.fillStyle = '#211a13'; x2.fillRect(b2.x + 2.5, b2.y - 6.5, 6.5, 6.5); planks(x2, b2.x + 2.5, b2.y - 3.6, 6.5, 3.6, '#6b4e30', 3, true, 1.6); } });
        if (M) woodpile(x, 4, base - 8, 11); else woodpile(x, W - 16, base - 3, 11);
        barrel(x, M ? W - 9 : 8, base + 1.6, 2.4, 5.6);
      } else if (V === 1) {
        // a wide front with the door in the middle, a garden before it
        const main = B(M ? 2 : 0, 24, 30, 22, 15);
        const r = house(p, main, { roof: 'gx', L, win: 3, door: 7, doorAt: M ? 0.42 : 0.58, sideWin: 1, seed: hs });
        chimney(p, main, 'gx', r, M ? 4 : main.w - 9, 9, 6, chimCol);
        garden(M ? W - 30 : 5, base - 3, 24, 3);
        fence(x, M ? W - 32 : 3, base + 1.5, M ? W - 3 : 31, base + 1.5);
        if (L.age === 0) washing(x, M ? 6 : W - 22, M ? 22 : W - 5, base - 2, hs); else flowers(M ? 8 : W - 26, base - 1, 4);
      } else if (V === 2) {
        // an L: a hall across the back and a gabled wing coming forward on one side
        const back = B(M ? 0 : 3, 26, 27, 18, 14);
        const rb = house(p, back, { roof: 'gx', L, win: 2, door: M ? 6 : 0, doorAt: 0.25, sideWin: 0, seed: hs });
        chimney(p, back, 'gx', rb, M ? 5 : back.w - 9, 8, 5, chimCol);
        const wing = B(M ? 21 : 0, 2, 16, 30, 14);
        house(p, wing, { roof: 'gd', L, win: 0, door: 6, doorAt: 0.5, sideWin: 1, seed: hs + 5 });
        if (M) { garden(4, base - 2, 18, 2); barrel(x, 22, base + 1.4, 2.3, 5.2); } else { crate(x, W - 18, base + 1, 4.6); barrel(x, W - 10, base + 1.4, 2.3, 5.2); flowers(W - 26, base - 10, 3); }
      } else {
        // a tall house: stone or timber ground floor, a jettied upper storey under a steep roof
        const main = B(M ? 9 : 2, 16, 27, 22, 25);
        const r = house(p, main, { roof: 'gx', L, win: 0, door: 6.5, doorAt: M ? 0.66 : 0.34, sideWin: 1, seed: hs, front: (x2, b2) => {
          const jy = b2.y - b2.h * 0.5;
          x2.fillStyle = L.trim; x2.fillRect(b2.x - 0.5, jy - 1, b2.w + 1, 2.2); x2.fillStyle = 'rgba(0,0,0,0.3)'; x2.fillRect(b2.x, jy + 1.2, b2.w, 1.6);
          for (let i = 0; i < 3; i++) win(x2, L, b2.x + 3 + i * (b2.w - 11) / 2, b2.y - b2.h + 3.4, 5, 5.4);
          win(x2, L, b2.x + (M ? 3.5 : b2.w - 8.5), jy + 4, 5, 5);
        } });
        chimney(p, main, 'gx', r, M ? 3 : main.w - 8, 9, 6, chimCol);
        house(p, B(M ? 1 : 32, 2, 13, 13, 9), { roof: 'shed', rise: 5, L, door: 0, win: 0, sideWin: 0, seed: hs + 4, front: (x2, b2) => { woodpile(x2, b2.x + 1.5, b2.y, b2.w - 3); } });
        if (L.age === 0) washing(x, M ? W - 24 : 18, M ? W - 8 : 34, base - 1, hs); else garden(M ? W - 26 : 16, base - 1, 18, 2);
      }
      break;
    }
    case 'mill': {
      const ox = 2, oy = base, L = look(p);
      const B = (u: number, d: number, w: number, dd: number, h: number) => blk(ox, oy, u, d, w, dd, h);
      yard(p, 4, base - 22, W - 8, 24);
      // a granary beside the mill
      house(p, B(29, 14, 12, 16, 11), { roof: 'gx', L, door: 5.5, win: 0, sideWin: 0, seed: 15 });
      if (p.age === 0) {
        // a post mill: a boarded body on a trestle, turned to the wind by its tail pole
        const cx = 22, legY = base - 3;
        for (const [a, b2] of [[-11, -2], [11, 2], [-6, -1], [6, 1]]) line(x, cx + a, legY + 2, cx + b2, legY - 16, PAL.woodDark, 1.6);
        line(x, cx - 13, legY + 1.5, cx + 13, legY + 1.5, PAL.wood, 1.8);
        x.fillStyle = PAL.woodDark; x.fillRect(cx - 1.6, legY - 22, 3.2, 22);
        const mb: Blk = { x: cx - 10, y: legY - 18, w: 18, d: 16, h: 26 };
        p.up = true; house(p, mb, { roof: 'gx', L: { ...L, wall: 'logs', col: '#8a6a44', plinth: 0 }, door: 0, win: 0, sideWin: 1, seed: 12, roofKind: 'shingle', roofCol: '#6a4d32', front: (x2, b2) => { x2.fillStyle = '#1c1611'; x2.fillRect(b2.x + b2.w / 2 - 2.5, b2.y - 9, 5, 7); } });
        p.up = false;
        line(x, mb.x + mb.w + KX * 16 + 2, mb.y - KY * 16 - 2, W - 10, base + 1, PAL.wood, 1.4); // tail pole
        meta.mill = [mb.x + mb.w / 2, mb.y - mb.h + 6, Math.min(W, H) * 0.52];
      } else {
        // a stone tower mill with a cap
        const cx = W * 0.36, bw = W * 0.44, th = H * 0.8, by = base - 2;
        meta.plan?.push({ x: cx - bw / 2, y: by, w: bw, d: 0, h: th, kind: 'stone', round: bw / 2 });
        x.save(); path(x, [cx - bw / 2, by, cx - bw / 2 + 4.5, by - th, cx + bw / 2 - 4.5, by - th, cx + bw / 2, by]); x.clip();
        masonry(x, cx - bw / 2, by - th, bw, th, L.turf ? '#a5957c' : '#b9b3a5', 12); cylinder(x, cx - bw / 2, by - th, bw, th); footing(x, cx - bw / 2, by, bw, 12);
        x.restore();
        const R = bw / 2 - 1.5, ey = by - th + 1, ay = ey - 17;
        const cone = () => { x.beginPath(); x.moveTo(cx - R, ey); x.lineTo(cx, ay); x.lineTo(cx + R, ey); x.ellipse(cx, ey, R, R * 0.3, 0, 0, Math.PI); x.closePath(); };
        const rc = L.turf ? '#7a8c4a' : L.roof === 'thatch' ? PAL.thatch : L.roofCol;
        roofing(x, cone, cx - R, ay, R * 2, 17 + R * 0.3, rc, 14, L.turf ? 'turf' : L.roof === 'thatch' ? 'thatch' : 'tile');
        x.save(); cone(); x.clip(); cylinder(x, cx - R, ay, R * 2, 24, 1.1); x.restore();
        door(x, cx, by, 7, 11, true, true); windowAt(x, cx - 2.5, by - th * 0.62, 5, 5.5, false); windowAt(x, cx - 2, by - th * 0.88, 4, 3.6, false);
        banner(x, cx, by - th * 0.46, 6, 8, color);
        if (p.age === 2) ivy(x, cx - bw / 2 + 1, by, 14, 9);
        meta.mill = [cx, by - th + 4, Math.min(W, H) * 0.56];
      }
      sack(x, W - 15, base + 1.6); sack(x, W - 9, base + 2, '#cabd9b'); sack(x, W - 12, base - 2.6, '#ddd2b4');
      ell(x, 9, base, 4.4, 2.4, '#8f8b82'); ell(x, 9, base - 0.8, 4.4, 2.4, '#b0aca2'); circ(x, 9, base - 0.8, 0.9, '#5d5a54'); // a spare millstone
      break;
    }
    case 'lumberCamp': {
      // an open-fronted saw shed stacked with boards, a log pile and a loaded cart
      const ox = 2, oy = base, L = look(p);
      const B = (u: number, d: number, w: number, dd: number, h: number) => blk(ox, oy, u, d, w, dd, h);
      yard(p, 2, base - 24, W - 4, 26);
      house(p, B(4, 14, 32, 24, 14), { roof: 'gx', L, door: 0, win: 0, sideWin: 0, seed: 7, front: (x2, b2) => {
        x2.fillStyle = '#1d1610'; x2.fillRect(b2.x + 3, b2.y - b2.h + 3, b2.w - 6, b2.h - 3);
        for (let i = 0; i < 4; i++) rrect(x2, b2.x + 4, b2.y - 2.6 - i * 2.4, b2.w - 8, 2.2, 0.4, i % 2 ? '#c49a62' : '#b58a52');
        for (const px of [b2.x + 1, b2.x + b2.w / 2 - 1, b2.x + b2.w - 3]) { x2.fillStyle = L.trim; x2.fillRect(px, b2.y - b2.h, 2.2, b2.h); }
      } });
      logPile(x, W * 0.6, base + 1.2);
      ell(x, 10, base + 2, 3.8, 2, PAL.woodDark); ell(x, 10, base + 0.6, 3.8, 2, '#c9a46c'); line(x, 10, base, 13, base - 8.6, PAL.wood, 1.4); poly(x, [12.6, base - 10.6, 15.6, base - 10, 15, base - 6.6, 12.8, base - 7.4], '#a9afb6');
      cart(x, W - 18, base - 16, 'logs');
      break;
    }
    case 'miningCamp': {
      const ox = 2, oy = base, L = look(p);
      const B = (u: number, d: number, w: number, dd: number, h: number) => blk(ox, oy, u, d, w, dd, h);
      yard(p, 2, base - 24, W - 4, 26);
      house(p, B(4, 14, 28, 22, 14), { roof: 'gx', L, door: 8, win: 1, sideWin: 0, seed: 8 });
      // a timber head-frame over the shaft, an ore cart on rails, a spoil heap and picks
      const hx = W - 18, hy = base - 14;
      line(x, hx - 7, hy + 4, hx, hy - 16, PAL.woodDark, 1.6); line(x, hx + 7, hy + 4, hx, hy - 16, PAL.woodDark, 1.6); line(x, hx - 3.5, hy - 6, hx + 3.5, hy - 6, PAL.wood, 1.1); circ(x, hx, hy - 15, 2, PAL.wood); line(x, hx, hy - 14, hx, hy + 1, '#d8cba6', 0.4);
      ell(x, hx, hy + 3, 5, 2.4, '#1c1712');
      const cx = W * 0.46;
      line(x, cx - 3, base + 1.4, W - 2, base + 1.4, '#6b665f', 0.8); line(x, cx - 3, base + 3.2, W - 2, base + 3.2, '#6b665f', 0.8);
      planks(x, cx, base - 8, 14, 6.6, '#6a4c2a', 3, true, 2.4); x.strokeStyle = PAL.iron; x.lineWidth = 0.7; x.strokeRect(cx, base - 8, 14, 6.6);
      circ(x, cx + 3, base - 0.6, 2.5, '#2c2622'); circ(x, cx + 3, base - 0.6, 1, '#6b665f'); circ(x, cx + 11, base - 0.6, 2.5, '#2c2622'); circ(x, cx + 11, base - 0.6, 1, '#6b665f');
      for (const [ox2, oy2, r, c] of [[3.6, -9, 2.6, '#e0b93b'], [8.6, -9.8, 3, '#9b9b96'], [6.4, -11.2, 1.6, '#f6d24a'], [11, -8.6, 2, '#8f9094']] as [number, number, number, string][]) circ(x, cx + ox2, base + oy2, r, c);
      poly(x, [W - 14, base + 2, W - 9.5, base - 7, W - 5.5, base - 4.4, W - 1.5, base + 2], '#8f9094'); poly(x, [W - 9.5, base - 7, W - 5.5, base - 4.4, W - 8.4, base - 1.4], '#b9babd');
      break;
    }
    case 'barracks': {
      // a long hall with a gabled gatehouse wing, and a drill yard with racks and a dummy
      const ox = 3, oy = base, L = look(p, true);
      const B = (u: number, d: number, w: number, dd: number, h: number) => blk(ox, oy, u, d, w, dd, h);
      yard(p, 2, base - 40, W - 4, 42);
      const hall = B(2, 30, 52, 22, 18);
      const hr = house(p, hall, { roof: 'gx', L, win: 4, door: 0, sideWin: 1, seed: 9 });
      chimney(p, hall, 'gx', hr, 40, 13, 6);
      const wing = B(8, 4, 20, 28, 16);
      house(p, wing, { roof: 'gd', L, door: 9.5, win: 0, sideWin: 2, seed: 10 });
      banner(x, wing.x + 3.5, wing.y - wing.h + 4, 4.4, 8, color); banner(x, wing.x + wing.w - 3.5, wing.y - wing.h + 4, 4.4, 8, color);
      { const q = pr(hall, 4, hall.d / 2, hall.h + hr); meta.flags.push([q[0], q[1], 1]); }
      // weapon rack, shields and a training dummy
      const rx = W * 0.56; line(x, rx, base, rx, base - 12.5, PAL.wood, 1.5); line(x, rx + 15, base, rx + 15, base - 12.5, PAL.wood, 1.5); line(x, rx - 1, base - 10.5, rx + 16, base - 10.5, PAL.wood, 1.4);
      for (let i = 0; i < 3; i++) { const sx = rx + 3 + i * 4.4; line(x, sx, base - 1, sx, base - 17, i === 1 ? PAL.wood : '#cfd4da', 1.2); if (i === 1) poly(x, [sx, base - 20.6, sx - 1.5, base - 17, sx + 1.5, base - 17], '#cfd4da'); else line(x, sx - 1.6, base - 5.4, sx + 1.6, base - 5.4, '#8a6a2c', 1); }
      circ(x, rx + 19.5, base - 4, 3.6, '#e9e4d8'); circ(x, rx + 19.5, base - 4, 2.7, color); circ(x, rx + 19.5, base - 4, 0.9, '#cfd4da');
      const dx = W * 0.86, dy = base - 14; line(x, dx, dy + 15, dx, dy - 4, PAL.wood, 1.7); line(x, dx - 6.5, dy + 1, dx + 6.5, dy + 1, PAL.wood, 1.5); rrect(x, dx - 3.6, dy - 1, 7.2, 9.4, 2, '#c9a85c'); x.fillStyle = 'rgba(0,0,0,0.16)'; x.fillRect(dx + 0.6, dy - 1, 3, 9.4); circ(x, dx, dy - 4.8, 3.1, '#d8b96a'); line(x, dx - 2, dy + 2, dx + 2.6, dy + 6, '#8a6a2c', 0.8);
      barrel(x, wing.x + wing.w + 3, base + 1, 2.4, 5.4);
      break;
    }
    case 'archeryRange': {
      // a hall for the bowyers, an open shooting shed, and butts down the range
      const ox = 3, oy = base, L = look(p);
      const B = (u: number, d: number, w: number, dd: number, h: number) => blk(ox, oy, u, d, w, dd, h);
      yard(p, W * 0.4, base - 44, W * 0.58, 46);
      const hall = B(2, 22, 36, 30, 16);
      const hr = house(p, hall, { roof: 'gd', L, door: 0, win: 0, sideWin: 2, seed: 11 });
      { const q = pr(hall, hall.w / 2, 0, hall.h + hr); meta.flags.push([q[0], q[1], 1]); }
      house(p, B(2, 2, 30, 14, 12), { roof: 'shed', rise: 6, L, door: 0, win: 0, sideWin: 0, seed: 12, front: (x2, b2) => {
        x2.fillStyle = '#1e1711'; x2.fillRect(b2.x + 2, b2.y - b2.h + 3, b2.w - 4, b2.h - 3);
        for (const px of [b2.x, b2.x + b2.w / 2 - 1, b2.x + b2.w - 2]) { x2.fillStyle = L.trim; x2.fillRect(px, b2.y - b2.h, 2, b2.h); }
        // bows hung inside
        for (let i = 0; i < 3; i++) { x2.strokeStyle = '#9a7446'; x2.lineWidth = 1; x2.beginPath(); x2.arc(b2.x + 6 + i * 6.5, b2.y - 6, 4.6, -1.2, 1.2); x2.stroke(); line(x2, b2.x + 7.7 + i * 6.5, b2.y - 10.3, b2.x + 7.7 + i * 6.5, b2.y - 1.7, '#e8e2d2', 0.4); }
      } });
      for (const [tx, ty, r] of [[W * 0.66, base - 16, 6.6], [W * 0.88, base - 32, 5.8], [W * 0.84, base - 6, 6]] as [number, number, number][]) { line(x, tx - r * 0.7, ty + r + 4.4, tx, ty, PAL.wood, 1.5); line(x, tx + r * 0.7, ty + r + 4.4, tx, ty, PAL.wood, 1.5); ell(x, tx + 1.2, ty + 0.6, r, r, '#b99a52'); circ(x, tx, ty, r, '#dcc88c'); circ(x, tx, ty, r * 0.74, '#f4efe2'); circ(x, tx, ty, r * 0.5, color); circ(x, tx, ty, r * 0.27, '#f4efe2'); circ(x, tx, ty, r * 0.11, '#c8372d'); line(x, tx + 0.6, ty - 0.6, tx + 6.6, ty - 5.4, '#5a3f24', 0.7); line(x, tx + 5.4, ty - 5.4, tx + 7.4, ty - 5, '#e9e2cf', 0.9); }
      barrel(x, W * 0.47, base + 1.5, 2.4, 5.4);
      break;
    }
    case 'stable': {
      // a long stable with open stalls along its front, a hayloft door in the gable, and a paddock
      const ox = 3, oy = base, L = look(p);
      const B = (u: number, d: number, w: number, dd: number, h: number) => blk(ox, oy, u, d, w, dd, h);
      yard(p, W * 0.5, base - 44, W * 0.48, 46);
      const sb = B(2, 14, 50, 26, 17);
      house(p, sb, { roof: 'gx', L, door: 0, win: 0, sideWin: 0, seed: 13, side: (x2, b2) => { x2.fillStyle = '#211a13'; x2.fillRect(b2.d * 0.35, b2.h - 12, b2.d * 0.3, 12); }, front: (x2, b2) => {
        for (let i = 0; i < 3; i++) {
          const sx2 = b2.x + 3 + i * (b2.w - 4) / 3, sw = (b2.w - 4) / 3 - 3, sh = b2.h - 4, by = b2.y;
          x2.fillStyle = '#1d150e'; x2.fillRect(sx2, by - sh, sw, sh);
          planks(x2, sx2, by - sh * 0.46, sw, sh * 0.46, '#7a5530', 5 + i, true, 2.8); x2.strokeStyle = PAL.woodDark; x2.lineWidth = 0.8; x2.strokeRect(sx2 + 0.4, by - sh * 0.46 + 0.4, sw - 0.8, sh * 0.46 - 0.8);
          x2.strokeStyle = L.trim; x2.lineWidth = 1.2; x2.strokeRect(sx2 - 0.4, by - sh, sw + 0.8, sh);
          if (i !== 1) { const hx = sx2 + sw * (i ? 0.62 : 0.38), hy = by - sh * 0.46; poly(x2, [hx - 3, hy, hx - 2.4, hy - 5.6, hx + 0.4, hy - 6.6, hx + 3.2, hy - 4, hx + 2.6, hy - 2.4, hx + 1.4, hy], i ? '#3d2a1e' : '#6f4e35'); circ(x2, hx + 1.6, hy - 4.8, 0.5, '#120d0a'); line(x2, hx - 2.2, hy - 5.6, hx - 2.8, hy - 7, i ? '#3d2a1e' : '#6f4e35', 1.1); }
        }
      } });
      const fx0 = W * 0.6, fy0 = base - 34;
      fence(x, fx0, fy0, W - 3, fy0); fence(x, W - 3, fy0, W - 3, base - 2); fence(x, fx0 + 4, base + 1.5, W - 3, base + 1.5);
      ell(x, W * 0.78, base - 14, 7, 3.4, '#b89a48'); ell(x, W * 0.77, base - 15, 5.6, 2.6, '#d6b858'); // hay
      planks(x, W * 0.64, base - 5, 9, 3.8, '#6a4c2a', 9, true, 3); x.fillStyle = '#4f6f8f'; x.fillRect(W * 0.64 + 1, base - 4.6, 7, 1.4); // trough
      cart(x, 16, base + 2, 'hay');
      break;
    }
    case 'blacksmith': {
      // the smithy, with an open forge under a lean-to and a tall stone chimney
      const ox = 3, oy = base, L = look(p, true);
      const B = (u: number, d: number, w: number, dd: number, h: number) => blk(ox, oy, u, d, w, dd, h);
      yard(p, W * 0.4, base - 26, W * 0.58, 28);
      house(p, B(2, 16, 40, 28, 17), { roof: 'gx', L, door: 8, doorAt: 0.32, win: 1, sideWin: 1, seed: 15 });
      const fb = B(42, 4, 18, 20, 12);
      house(p, fb, { roof: 'shed', rise: 6, L, door: 0, win: 0, sideWin: 0, seed: 16, front: (x2, b2) => {
        x2.fillStyle = '#17110e'; x2.fillRect(b2.x + 2, b2.y - b2.h + 3, b2.w - 4, b2.h - 3);
        x2.fillStyle = L.trim; x2.fillRect(b2.x, b2.y - b2.h, 2, b2.h); x2.fillRect(b2.x + b2.w - 2, b2.y - b2.h, 2, b2.h);
        masonry(x2, b2.x + 4, b2.y - 6, 10, 6, '#8a837b', 19, 3);
        const gl = x2.createRadialGradient(b2.x + 9, b2.y - 6, 0, b2.x + 9, b2.y - 6, 7); gl.addColorStop(0, '#fff0a0'); gl.addColorStop(0.35, '#ffb02e'); gl.addColorStop(0.75, 'rgba(255,90,20,0.6)'); gl.addColorStop(1, 'rgba(255,90,20,0)'); x2.fillStyle = gl; x2.fillRect(b2.x + 2, b2.y - 13, 14, 12);
      } });
      box(p, fb, 10, 14, 0, 6, 5, 34, '#817a73', true, 17);
      { const c = pr(fb, 13, 16.5, 34); ell(x, c[0], c[1], 2, 1, '#221e1b'); meta.smoke.push([c[0], c[1] - 1]); }
      const ax = W * 0.8; rrect(x, ax, base - 7, 9.6, 3, 0.8, '#3d3d41'); poly(x, [ax + 9.4, base - 7, ax + 13, base - 6, ax + 9.4, base - 4.6], '#3d3d41'); x.fillStyle = '#3d3d41'; x.fillRect(ax + 3, base - 4.4, 3.6, 3.6); x.fillStyle = '#5a4023'; x.fillRect(ax + 1, base - 1, 7.6, 2.4); x.fillStyle = 'rgba(255,255,255,0.3)'; x.fillRect(ax + 0.6, base - 6.8, 8.4, 0.7);
      barrel(x, W * 0.5, base + 2, 2.6, 5.6); woodpile(x, 4, base + 1.4, 12);
      break;
    }
    case 'market': {
      // a market hall raised on posts at the back, stalls under striped awnings in front
      const ox = 3, oy = base, L = look(p, true);
      const B = (u: number, d: number, w: number, dd: number, h: number) => blk(ox, oy, u, d, w, dd, h);
      paving(g, 5, base - H * 0.68, W - 10, H * 0.7, 21, '#a79e8a');
      const mh = B(6, 34, 44, 20, 20);
      house(p, mh, { roof: 'hip', L, door: 0, win: 0, sideWin: 0, seed: 20, front: (x2, b2) => {
        x2.fillStyle = '#231b13'; x2.fillRect(b2.x + 2, b2.y - 9, b2.w - 4, 9);
        for (let i = 0; i <= 4; i++) { const px = b2.x + 1 + (b2.w - 4) * i / 4; x2.fillStyle = L.trim; x2.fillRect(px, b2.y - 9, 2, 9); }
        for (let i = 0; i < 4; i++) { sack(x2, b2.x + 6 + i * 9.5, b2.y - 0.2, i % 2 ? '#d5c9a8' : '#c7b48c'); }
        for (let i = 0; i < 3; i++) win(x2, L, b2.x + 7 + i * 13, b2.y - 17, 5, 5);
      } });
      for (const [sx2, sy2, sw, alt] of [[5, base - H * 0.24, W * 0.4, '#f2ede0'], [W * 0.5, base - H * 0.3, W * 0.43, '#e8c04a'], [W * 0.24, base, W * 0.5, '#f2ede0']] as [number, number, number, string][]) {
        line(x, sx2 + 1, sy2, sx2 + 1, sy2 - 18, PAL.wood, 1.5); line(x, sx2 + sw - 1, sy2, sx2 + sw - 1, sy2 - 18, PAL.wood, 1.5);
        planks(x, sx2, sy2 - 8.4, sw, 6, '#8a6238', Math.round(sx2), true, 3.2); x.fillStyle = 'rgba(0,0,0,0.25)'; x.fillRect(sx2, sy2 - 2.6, sw, 0.8);
        const n = 6;
        for (let i = 0; i < n; i++) poly(x, [sx2 - 2.4 + (i * (sw + 4.8)) / n, sy2 - 14.6, sx2 - 2.4 + ((i + 1) * (sw + 4.8)) / n, sy2 - 14.6, sx2 + 1 + KX * 8 + ((i + 1) * (sw - 2)) / n, sy2 - 22.6, sx2 + 1 + KX * 8 + (i * (sw - 2)) / n, sy2 - 22.6], i % 2 ? alt : color);
        for (let i = 0; i < n; i++) { x.fillStyle = i % 2 ? (alt === '#f2ede0' ? '#d8d2c2' : '#c9a23a') : shade(color, -0.25); x.beginPath(); x.arc(sx2 - 2.4 + ((i + 0.5) * (sw + 4.8)) / n, sy2 - 14.6, (sw + 4.8) / n / 2, 0, Math.PI); x.fill(); }
        x.fillStyle = 'rgba(255,255,255,0.16)'; x.fillRect(sx2 + 1 + KX * 8, sy2 - 22.6, sw - 2, 1);
        for (let i = 0; i < 5; i++) circ(x, sx2 + 3.6 + (i * (sw - 7.2)) / 4, sy2 - 9.6, 1.9, ['#c8372d', '#e0b93b', '#7fa84a', '#d98a3a', '#8e5aa8'][i]);
      }
      crate(x, W - 12, base + 2, 5.4); crate(x, W - 17.6, base + 2, 4.4); sack(x, 9, base + 1.6); barrel(x, 16.5, base + 2, 2.5, 5.6);
      break;
    }
    case 'monastery': {
      // a chapel with its gable to the front, a cloister range behind, and a bell tower
      const ox = 3, oy = base, L = look(p, true);
      const B = (u: number, d: number, w: number, dd: number, h: number) => blk(ox, oy, u, d, w, dd, h);
      yard(p, 4, base - 30, W - 8, 32);
      house(p, B(36, 36, 23, 18, 15), { roof: 'gx', L: { ...L, wall: L.turf ? L.wall : 'stone', col: L.turf ? L.col : '#cdc6b4' }, door: 0, win: 3, sideWin: 1, seed: 19 });
      const tb = B(54, 8, 16, 16, p.age === 0 ? 56 : 72);
      if (p.age === 0) house(p, tb, { roof: 'pyr', L: { ...L, wall: 'logs', col: '#85663f', plinth: 0 }, door: 0, win: 0, sideWin: 0, seed: 25 });
      else stoneBlock(p, tb, L.turf ? '#93806a' : '#c6c1b4', { roof: 'pyr', seed: 25, sideSlits: 1 });
      { const cx = tb.x + tb.w / 2, ty = tb.y - tb.h; x.fillStyle = '#1d1a17'; x.beginPath(); x.arc(cx, ty + 12, 3.6, Math.PI, 0); x.fill(); x.fillRect(cx - 3.6, ty + 12, 7.2, 5); circ(x, cx, ty + 12.6, 2, '#d9b45a');
        if (p.age > 0) lancet(x, cx, tb.y - tb.h * 0.4, 3.4, 9);
        const ap = pr(tb, tb.w / 2, tb.d / 2, tb.h + (p.age === 0 ? riseFor(tb, 'pyr', L, L.roof) : tb.w * 0.75 * Math.max(1, look(p, true).pitch) * 1.25));
        line(x, ap[0], ap[1] + 1, ap[0], ap[1] - 10, '#e3c565', 1.8); line(x, ap[0] - 3.6, ap[1] - 6, ap[0] + 3.6, ap[1] - 6, '#e3c565', 1.8);
        banner(x, cx, tb.y - tb.h * 0.28, 5.6, 9, color); }
      const ch = B(4, 4, 34, 48, p.age === 0 ? 18 : 24);
      const cr = house(p, ch, { roof: 'gd', L: { ...L, wall: L.turf || p.age === 0 ? L.wall : 'stone', col: L.turf || p.age === 0 ? L.col : '#d3ccba' }, door: 9.5, win: 0, sideWin: 0, seed: 29, side: (x2, b2) => { for (let i = 0; i < 3; i++) lancet(x2, b2.d * (i + 0.6) / 3.2, b2.h - 4, 5, b2.h * 0.6); } });
      for (const f of [0.2, 0.8]) lancet(x, ch.x + ch.w * f, ch.y - 3, 3.6, ch.h * 0.55);
      { const rx2 = ch.x + ch.w / 2, ry2 = ch.y - ch.h - cr * 0.32; circ(x, rx2, ry2, 4.6, PAL.stoneLight); circ(x, rx2, ry2, 3.5, '#3d5f86'); for (let i = 0; i < 4; i++) line(x, rx2 - Math.cos(i * 0.785) * 3.5, ry2 - Math.sin(i * 0.785) * 3.5, rx2 + Math.cos(i * 0.785) * 3.5, ry2 + Math.sin(i * 0.785) * 3.5, PAL.stoneLight, 0.5); circ(x, rx2, ry2, 1, '#e8c04a'); }
      for (let i = 0; i < 2; i++) { g.fillStyle = '#5a4026'; g.fillRect(W * 0.5 + i * 9, base - 3, 7.5, 5); g.fillStyle = i ? '#6f9440' : '#86a646'; for (let k = 0; k < 6; k++) g.fillRect(W * 0.5 + i * 9 + 0.8 + (k % 3) * 2.2, base - 2.2 + ((k / 3) | 0) * 2.2, 1.5, 1.5); }
      break;
    }
    case 'siegeWorkshop': {
      // a great barn with doors wide enough for a ram, and an engine being built in the yard
      const ox = 3, oy = base, L = look(p, true);
      const B = (u: number, d: number, w: number, dd: number, h: number) => blk(ox, oy, u, d, w, dd, h);
      yard(p, W * 0.4, base - 34, W * 0.58, 36);
      const bb = B(2, 6, 40, 42, 22);
      house(p, bb, { roof: 'gd', L, door: 0, win: 0, sideWin: 2, seed: 27, front: (x2, b2) => {
        const cx = b2.x + b2.w / 2, dw = b2.w * 0.55, dh = b2.h - 3; x2.fillStyle = L.trim; x2.fillRect(cx - dw / 2 - 1, b2.y - dh - 1, dw + 2, dh + 1); planks(x2, cx - dw / 2, b2.y - dh, dw, dh, '#6a4726', 33, true, 3); x2.fillStyle = PAL.iron; x2.fillRect(cx - dw / 2, b2.y - dh * 0.75, dw, 1); x2.fillRect(cx - dw / 2, b2.y - dh * 0.28, dw, 1); x2.fillRect(cx - 0.4, b2.y - dh, 0.8, dh); x2.fillStyle = 'rgba(0,0,0,0.28)'; x2.fillRect(cx - dw / 2, b2.y - dh, dw, 2.4);
        banner(x2, cx, b2.y - b2.h - 2, 6, 8, color);
      } });
      const fx = W * 0.6;
      planks(x, fx, base - 7.6, 25, 4.8, '#7d5935', 31, false, 2.4); line(x, fx + 5, base - 7.6, fx + 11.5, base - 23, PAL.woodDark, 2.1); line(x, fx + 18, base - 7.6, fx + 11.5, base - 23, PAL.woodDark, 2.1); line(x, fx + 7.6, base - 14, fx + 15.6, base - 14, PAL.woodDark, 1.3); line(x, fx + 11.5, base - 23, fx + 24, base - 15.4, PAL.woodLight, 2);
      for (const [wx, wy2, r] of [[fx + 4, base - 1.4, 3.8], [fx + 26, base + 0.6, 4.4]] as [number, number, number][]) { circ(x, wx, wy2, r, PAL.woodDark); circ(x, wx, wy2, r - 1.3, PAL.woodLight); for (let i = 0; i < 4; i++) line(x, wx - Math.cos(i * 0.785) * (r - 1), wy2 - Math.sin(i * 0.785) * (r - 1), wx + Math.cos(i * 0.785) * (r - 1), wy2 + Math.sin(i * 0.785) * (r - 1), PAL.woodDark, 0.6); circ(x, wx, wy2, 0.9, PAL.iron); }
      for (let i = 0; i < 3; i++) rrect(x, W * 0.62, base - 24 - i * 2.8, 16, 2.5, 0.5, i % 2 ? PAL.woodLight : '#8a6238');
      break;
    }
  }
}

// ------------------------------------------------------------------------------------ construction sites
const TIMBER = '#b08a56', TIMBER_D = '#7d5a34';
/** Screen point of plan position (u, d, z) on a plan part. */
const pp = (q: PlanPart, u: number, d: number, z: number): [number, number] => q.v ? [q.x + u, q.y - d - z] : [q.x + u + KX * d, q.y - KY * d - z];
/** The ground outline of a part. */
function groundOf(q: PlanPart): number[] {
  if (q.round) { const o: number[] = [], cx = q.x + q.w / 2, r = q.round; for (let i = 0; i < 16; i++) { const a = (i / 16) * 6.283; o.push(cx + Math.cos(a) * r, q.y - r * 0.26 + Math.sin(a) * r * 0.26); } return o; }
  return [...pp(q, 0, 0, 0), ...pp(q, q.w, 0, 0), ...pp(q, q.w, q.d, 0), ...pp(q, 0, q.d, 0)];
}
/** Trace the walls of a part up to height z (front face and right-hand side, and the gable when `gable`). */
export function wallsOf(x: Ctx, q: PlanPart, z: number, gable = false, withTop = false) {
  if (q.round) { x.rect(q.x, q.y - z, q.w, z + 1); return; }
  if (q.v) { x.rect(q.x, q.y - q.d - z, q.w, q.d + z); return; }
  const f = [...pp(q, 0, 0, 0), ...pp(q, q.w, 0, 0), ...pp(q, q.w, 0, z), ...pp(q, 0, 0, z)];
  const sd = [...pp(q, q.w, 0, 0), ...pp(q, q.w, q.d, 0), ...pp(q, q.w, q.d, z), ...pp(q, q.w, 0, z)];
  const top = [...pp(q, 0, 0, z), ...pp(q, q.w, 0, z), ...pp(q, q.w, q.d, z), ...pp(q, 0, q.d, z)];
  for (const pts of withTop ? [f, sd, top] : [f, sd]) { x.moveTo(pts[0], pts[1]); for (let i = 2; i < pts.length; i += 2) x.lineTo(pts[i], pts[i + 1]); x.closePath(); }
  if (gable && q.r && z >= q.h) {
    const r = q.r, g = q.roof === 'gx' ? [...pp(q, q.w, 0, q.h), ...pp(q, q.w, q.d / 2, q.h + r), ...pp(q, q.w, q.d, q.h)] : q.roof === 'gd' ? [...pp(q, 0, 0, q.h), ...pp(q, q.w / 2, 0, q.h + r), ...pp(q, q.w, 0, q.h)] : q.roof === 'shed' ? [...pp(q, q.w, 0, q.h), ...pp(q, q.w, q.d, q.h + r), ...pp(q, q.w, q.d, q.h)] : null;
    if (g) { x.moveTo(g[0], g[1]); x.lineTo(g[2], g[3]); x.lineTo(g[4], g[5]); x.closePath(); }
  }
}
/** The bare rafters of a part's roof, ridge and battens. */
function rafters(x: Ctx, q: PlanPart) {
  const r = q.r ?? 0, h = q.h, L = (a: [number, number], b: [number, number], c = TIMBER, w = 0.9) => line(x, a[0], a[1], b[0], b[1], c, w);
  if (!q.roof || q.round || q.v || r <= 0) return;
  const step = 4;
  if (q.roof === 'gx') {
    for (let u = 0; u <= q.w + 0.1; u += step) L(pp(q, u, q.d, h), pp(q, u, q.d / 2, h + r), TIMBER_D);
    for (let u = 0; u <= q.w + 0.1; u += step) L(pp(q, u, 0, h), pp(q, u, q.d / 2, h + r));
    for (const t of [0.35, 0.7]) L(pp(q, -1, (q.d / 2) * t, h + r * t), pp(q, q.w + 1, (q.d / 2) * t, h + r * t), '#c9a56a', 0.7);
    L(pp(q, -1, q.d / 2, h + r), pp(q, q.w + 1, q.d / 2, h + r), TIMBER_D, 1.4);
  } else if (q.roof === 'gd') {
    for (let d = q.d; d >= -0.1; d -= step) { L(pp(q, 0, d, h), pp(q, q.w / 2, d, h + r), TIMBER_D); L(pp(q, q.w, d, h), pp(q, q.w / 2, d, h + r)); }
    for (const t of [0.35, 0.7]) L(pp(q, q.w * (1 - t / 2), -1, h + r * t), pp(q, q.w * (1 - t / 2), q.d + 1, h + r * t), '#c9a56a', 0.7);
    L(pp(q, q.w / 2, -1, h + r), pp(q, q.w / 2, q.d + 1, h + r), TIMBER_D, 1.4);
  } else if (q.roof === 'shed') {
    for (let u = 0; u <= q.w + 0.1; u += step) L(pp(q, u, 0, h), pp(q, u, q.d, h + r));
  } else {
    const hr = q.roof === 'pyr' ? q.w / 2 : Math.min(q.w / 2, q.d / 2) * 0.9, A = pp(q, hr, q.d / 2, h + r), B = pp(q, q.w - hr, q.d / 2, h + r);
    L(pp(q, 0, q.d, h), A, TIMBER_D); L(pp(q, q.w, q.d, h), B, TIMBER_D);
    for (let u = step; u < q.w; u += step) L(pp(q, u, 0, h), pp(q, Math.min(Math.max(u, hr), q.w - hr), q.d / 2, h + r));
    for (let d = step; d < q.d; d += step) L(pp(q, q.w, d, h), B);
    L(pp(q, 0, 0, h), A, TIMBER_D, 1.3); L(pp(q, q.w, 0, h), B, TIMBER_D, 1.3); L(A, B, TIMBER_D, 1.4);
  }
}
/** Scaffolding along the front and right-hand side of a part, up to height z. */
function scaffold(x: Ctx, q: PlanPart, z: number, seed: number) {
  if (q.v) return;
  const poles: [number, number][] = [];
  if (q.round) { for (let i = 0; i <= 3; i++) poles.push([q.x - 1 + (q.w + 2) * (i / 3), q.y + 1.5 + Math.sin((i / 3) * Math.PI) * q.round * 0.26]); }
  else {
    const n = Math.max(1, Math.round(q.w / 12));
    for (let i = 0; i <= n; i++) { const [px, py] = pp(q, (q.w * i) / n, -2.2, 0); poles.push([px, py]); }
    const m = Math.max(1, Math.round(q.d / 14));
    for (let i = 1; i <= m; i++) { const [px, py] = pp(q, q.w + 2.2, (q.d * i) / m, 0); poles.push([px, py]); }
  }
  const top = z + 5;
  for (const [px, py] of poles) { line(x, px, py, px, py - top - hash(seed, px) * 2, '#a98450', 1.2); x.fillStyle = 'rgba(255,255,255,0.18)'; x.fillRect(px - 0.6, py - top, 0.4, top); }
  for (let lz = 7; lz <= top - 2; lz += 8) {
    x.strokeStyle = '#8f6c3e'; x.lineWidth = 0.9; x.beginPath();
    poles.forEach(([px, py], i) => { if (i) x.lineTo(px, py - lz); else x.moveTo(px, py - lz); }); x.stroke();
    // boards on the topmost working level
    if (lz + 8 > top - 2) { x.strokeStyle = '#c29a5e'; x.lineWidth = 1.6; x.beginPath(); poles.forEach(([px, py], i) => { if (i) x.lineTo(px, py - lz + 0.8); else x.moveTo(px, py - lz + 0.8); }); x.stroke(); }
  }
  // a ladder against the first bay
  if (poles.length > 1) { const [ax, ay] = poles[0], bx = ax + 4; line(x, ax + 1, ay, ax + 2.4, ay - top + 3, '#c9a56a', 0.8); line(x, bx + 1, ay, bx + 2.4, ay - top + 3, '#c9a56a', 0.8); for (let k = 3; k < top - 3; k += 3) { const t = k / top; line(x, ax + 1 + t * 1.4, ay - k, bx + 1 + t * 1.4, ay - k, '#c9a56a', 0.6); } }
}
/** A stack of sawn timber and a pile of dressed stone, and the tools of the site. */
function stores(x: Ctx, px: number, by: number, stone: boolean, seed: number) {
  ell(x, px + 8, by + 0.6, 10, 2, 'rgba(0,0,0,0.18)');
  for (let i = 0; i < 4; i++) { rrect(x, px + (i % 2) * 1.2, by - 2.6 - i * 2.2, 15, 2.2, 0.4, i % 2 ? '#c49a62' : '#b08a56'); x.fillStyle = 'rgba(0,0,0,0.2)'; x.fillRect(px + 13 + (i % 2) * 1.2, by - 2.6 - i * 2.2, 2, 2.2); }
  line(x, px + 2, by, px + 2, by - 11, TIMBER_D, 0.8);
  if (stone) for (let i = 0; i < 6; i++) { const r = i < 3 ? 0 : i < 5 ? 1 : 2, c = i < 3 ? i : i < 5 ? i - 3 : 0; box3(x, px + 19 + c * 4.4 + r * 2.2, by - r * 3, 4, 3, '#a9a49a', seed + i); }
}
function box3(x: Ctx, px: number, by: number, w: number, h: number, col: string, seed: number) {
  x.fillStyle = shade(col, (hash(seed, 3) - 0.5) * 0.16); x.fillRect(px, by - h, w, h);
  x.fillStyle = shade(col, 0.18); x.fillRect(px, by - h - 1.2, w, 1.2); x.fillStyle = shade(col, -0.3); x.fillRect(px + w, by - h - 0.6, 1, h + 0.6);
}
/**
 * A building site in three stages. 0: the plan of the actual building staked out with string,
 * trenches dug and the first footings laid, timber and stone stacked. 1: footings done, the lower
 * courses up, the timber frame standing and scaffolding along the walls. 2: the walls complete
 * and the bare rafters on, the roof going on from the eaves.
 */
export function constructionSite(x: Ctx, full: HTMLCanvasElement, plan: PlanPart[], stage: number, W: number, H: number, top: number, seed: number) {
  const base = top + H - 3, parts = plan.filter((q) => !q.up);
  const stone = parts.some((q) => q.kind === 'stone');
  // trodden, muddy ground over the plot, fading out at its edge
  for (let i = 0; i < 6; i++) { const cx = W * (0.2 + hash(seed + i, 3) * 0.6), cy = top + H * (0.3 + hash(seed + i, 4) * 0.55), r = Math.min(W, H) * (0.22 + hash(i, seed) * 0.12); const g = x.createRadialGradient(cx, cy, 0, cx, cy, r); g.addColorStop(0, 'rgba(96,72,44,0.32)'); g.addColorStop(1, 'rgba(96,72,44,0)'); x.fillStyle = g; x.fillRect(cx - r, cy - r, r * 2, r * 2); }
  for (let i = 0; i < W * H * 0.02; i++) { const t = hash(i, seed + 5); x.fillStyle = t > 0.7 ? 'rgba(200,170,110,0.55)' : t > 0.4 ? 'rgba(150,140,124,0.5)' : 'rgba(60,44,26,0.35)'; x.fillRect(4 + hash(i, 7) * (W - 8), top + 4 + hash(7, i) * (H - 8), t > 0.7 ? 2 : 1.2, 0.8); }
  // trenches along every wall, then string lines on stakes
  for (const q of parts) {
    const g = groundOf(q);
    x.save(); path(x, g); x.strokeStyle = 'rgba(58,40,22,0.75)'; x.lineWidth = stage ? 3.4 : 2.6; x.stroke(); x.restore();
    if (stage === 0) {
      x.strokeStyle = 'rgba(245,236,210,0.85)'; x.lineWidth = 0.45; path(x, g.map((v, i) => v + (i % 2 ? -1.6 : 0))); x.stroke();
      const corners = q.round ? [0, 4, 8, 12].map((k) => [g[k * 2], g[k * 2 + 1]]) : [0, 1, 2, 3].map((k) => [g[k * 2], g[k * 2 + 1]]);
      for (const [sx, sy] of corners) { line(x, sx, sy + 0.5, sx, sy - 4.2, '#9a7446', 1.1); x.fillStyle = '#e8dcc0'; x.fillRect(sx - 0.6, sy - 4.6, 1.2, 0.9); }
      // the first footing stones along the front
      if (!q.v) { const n = Math.floor((q.round ? q.w : q.w) / 4.4 * 0.5); for (let i = 0; i < n; i++) { const [fx, fy] = q.round ? [q.x + 1 + i * 4.4, q.y + 0.5] : pp(q, 0.3 + i * 4.4, 0, 0); box3(x, fx, fy + 0.6, 4, 1.8, '#a39e93', seed + i); } }
    }
  }
  if (stage === 0) { stores(x, W * 0.52, base + 1, stone, seed); line(x, W * 0.24, base - 1, W * 0.28, base - 13, '#6b4a2b', 1.3); rrect(x, W * 0.24 - 1.8, base - 2, 3.6, 4.2, 0.8, '#8d9299'); return; }
  // the footings, all round
  for (const q of parts) {
    if (q.v) { box3(x, q.x, q.y, q.w, 3, '#9e998e', seed); continue; }
    x.save(); x.beginPath(); wallsOf(x, q, 3); x.clip(); masonry(x, q.x - 2, q.y - KY * q.d - 6, q.w + KX * q.d + 4, KY * q.d + 8, '#9e998e', seed, 3); x.restore();
  }
  // the walls as far as they have risen, drawn from the finished building
  x.save(); x.beginPath();
  const risen = (q: PlanPart) => stage === 1 ? q.h * (q.kind === 'stone' ? 0.42 : 0.2) : q.h;
  for (const q of parts) wallsOf(x, q, stage === 2 && !q.roof ? q.h + 6 : risen(q), stage === 2, stage === 2 && !q.roof);
  x.clip(); x.drawImage(full, 0, 0, W, H + top); x.restore();
  // the open tops of walls still rising: the hollow inside, the fresh course catching the light
  if (stage === 1) for (const q of parts) {
    const z = risen(q);
    if (q.v) { x.fillStyle = 'rgba(70,58,46,0.9)'; x.fillRect(q.x + 2, q.y - q.d - z, q.w - 4, q.d); continue; }
    if (q.round) { ell(x, q.x + q.w / 2, q.y - z - q.round * 0.26, q.round, q.round * 0.26, '#a39e93'); ell(x, q.x + q.w / 2, q.y - z - q.round * 0.26, q.round - 2.4, q.round * 0.26 - 1, '#3e342a'); continue; }
    const t = 2.2, top4 = (i: number) => [...pp(q, i, i, z), ...pp(q, q.w - i, i, z), ...pp(q, q.w - i, q.d - i, z), ...pp(q, i, q.d - i, z)];
    poly(x, top4(0), q.kind === 'stone' ? '#b3ad a2'.replace(' ', '') : '#9a7a52'); poly(x, top4(t), '#3e342a');
  }
  if (stage === 1) {
    // the timber frame of the wooden parts: posts, plates and braces
    for (const q of parts) {
      if (q.kind !== 'wood' || q.round || q.v) continue;
      const n = Math.max(2, Math.round(q.w / 8)), m = Math.max(1, Math.round(q.d / 10));
      const post = (u: number, d: number) => { const a = pp(q, u, d, 0), b = pp(q, u, d, q.h); line(x, a[0], a[1], b[0], b[1], d > 0 ? TIMBER_D : TIMBER, 1.3); };
      for (let i = 0; i <= m; i++) post(q.w, (q.d * i) / m);
      for (let i = 0; i <= n; i++) post((q.w * i) / n, 0);
      post(0, q.d);
      const P = (u: number, d: number, z: number) => pp(q, u, d, z), Ln = (a: [number, number], b: [number, number], c = TIMBER, w = 1.2) => line(x, a[0], a[1], b[0], b[1], c, w);
      Ln(P(0, 0, q.h), P(q.w, 0, q.h)); Ln(P(q.w, 0, q.h), P(q.w, q.d, q.h), TIMBER_D); Ln(P(0, 0, q.h), P(0, q.d, q.h), TIMBER_D); Ln(P(0, q.d, q.h), P(q.w, q.d, q.h), TIMBER_D);
      Ln(P(0, 0, q.h * 0.2), P(q.w / n, 0, q.h * 0.85), TIMBER, 0.9); Ln(P(q.w, 0, q.h * 0.2), P(q.w - q.w / n, 0, q.h * 0.85), TIMBER, 0.9);
    }
  } else for (const q of parts) rafters(x, q);
  // scaffolding against the walls that are still going up
  for (const q of parts) if (q.kind === 'stone' || q.h > 18 || stage === 1) scaffold(x, q, stage === 1 ? q.h * (q.kind === 'stone' ? 0.42 : 1) : q.h, seed);
  stores(x, W * 0.55, base + 1.5, stone && stage === 1, seed + 1);
}

// ------------------------------------------------------------------------------------ fire and ruin
/** Points on the roofs (halfway up a lit slope) and wall tops of a building where fire takes hold, largest masses first. */
export function fireSpots(plan: PlanPart[]): [number, number][] {
  const out: { a: number; p: [number, number] }[] = [];
  for (const q of plan) {
    if (q.v) continue;
    const a = q.w * q.h + (q.r ?? 0) * q.w;
    if (q.round) { out.push({ a, p: [q.x + q.w * 0.42, q.y - q.h * 0.9] }); continue; }
    if (q.roof && q.r) {
      const r = q.r, h = q.h;
      const at: [number, number, number][] = q.roof === 'gx' ? [[q.w * 0.3, q.d * 0.25, h + r * 0.5], [q.w * 0.72, q.d * 0.25, h + r * 0.5]]
        : q.roof === 'gd' ? [[q.w * 0.25, q.d * 0.3, h + r * 0.5], [q.w * 0.25, q.d * 0.75, h + r * 0.5]]
        : q.roof === 'shed' ? [[q.w * 0.35, q.d * 0.5, h + r * 0.5], [q.w * 0.7, q.d * 0.5, h + r * 0.5]]
        : [[q.w * 0.5, q.d * 0.22, h + r * 0.45]];
      at.forEach((v, i) => out.push({ a: a - i, p: pp(q, v[0], v[1], v[2]) }));
    } else out.push({ a, p: pp(q, q.w * 0.5, 1, q.h * 0.92) });
  }
  return out.sort((m, n) => n.a - m.a).map((o) => o.p);
}
/**
 * What is left after a building falls: blackened stumps of its walls with broken tops, fallen
 * stones and charred beams across its plan, on scorched ground.
 */
export function ruin(x: Ctx, full: HTMLCanvasElement, plan: PlanPart[], W: number, H: number, top: number, seed: number) {
  const parts = plan.filter((q) => !q.up);
  // scorched ground, fading out inside the plot so it has no edge
  const R = Math.min(W, H) * 0.48, g = x.createRadialGradient(W / 2, top + H * 0.5, 0, W / 2, top + H * 0.5, R);
  g.addColorStop(0, 'rgba(28,22,16,0.55)'); g.addColorStop(0.65, 'rgba(40,30,20,0.3)'); g.addColorStop(1, 'rgba(40,30,20,0)');
  x.save(); x.translate(W / 2, top + H * 0.5); x.scale(W / Math.min(W, H), H / Math.min(W, H)); x.translate(-W / 2, -(top + H * 0.5)); x.fillStyle = g; x.fillRect(W / 2 - R, top + H * 0.5 - R, R * 2, R * 2); x.restore();
  // wall stumps, broken off at uneven heights
  for (const q of parts) {
    const z = q.h * (q.kind === 'stone' ? 0.3 + hash(seed, q.x) * 0.2 : 0.22);
    x.save(); x.beginPath(); wallsOf(x, q, z); x.clip();
    x.drawImage(full, 0, 0, W, H + top);
    x.fillStyle = 'rgba(24,18,12,0.5)'; x.fillRect(0, 0, W, H + top);
    x.restore();
    // a ragged top: notches knocked out of the cut line
    if (!q.round && !q.v) for (let i = 0; i < q.w / 3; i++) { const [px, py] = pp(q, i * 3 + hash(i, seed) * 2, 0, z); x.fillStyle = hash(seed + i, 5) > 0.5 ? '#6e6a62' : '#4a443c'; x.fillRect(px, py - hash(i, seed + 1) * 2.5, 2.6, 2.6); }
  }
  // the charred posts of timber walls still standing at the corners and along the front
  for (const q of parts) {
    if (q.kind !== 'wood' || q.round || q.v) continue;
    const n = Math.max(2, Math.round(q.w / 9));
    for (let i = 0; i <= n; i++) { if (hash(seed + i, q.w) < 0.35) continue; const [px, py] = pp(q, (q.w * i) / n, 0, 0), hh = q.h * (0.35 + hash(i, seed) * 0.45); line(x, px, py, px + (hash(i, 3) - 0.5) * 2, py - hh, '#2a1d12', 1.5); x.fillStyle = 'rgba(255,120,40,0.35)'; x.fillRect(px - 0.6, py - hh, 1.2, 1); }
    for (const d of [q.d * 0.5, q.d]) { const [px, py] = pp(q, q.w, d, 0), hh = q.h * (0.3 + hash(seed, d) * 0.4); line(x, px, py, px, py - hh, '#24180f', 1.4); }
  }
  // fallen stones and charred beams over the plan
  for (const q of parts) {
    const n = Math.round((q.w + q.d) / 3);
    for (let i = 0; i < n; i++) {
      const [px, py] = q.round ? [q.x + hash(i, seed) * q.w, q.y - hash(seed, i) * q.round * 0.5] : pp(q, hash(i, seed + 3) * q.w, hash(seed + 3, i) * q.d, 0);
      const t = hash(i, seed + 9);
      if (t > 0.72) line(x, px - 4, py + 0.5, px + 4, py - 2.5 - t * 2, t > 0.86 ? '#2a1d12' : '#3b2a1a', 1.4);
      else { const col = q.kind === 'stone' ? (t > 0.36 ? '#8c877d' : '#a39e93') : t > 0.36 ? '#5a4632' : '#4a3a2a'; x.fillStyle = col; x.fillRect(px, py - 2, 2.6 + t * 2, 2); x.fillStyle = 'rgba(255,255,255,0.12)'; x.fillRect(px, py - 2, 2.6 + t * 2, 0.5); }
    }
  }
  // ash
  for (let i = 0; i < W * H * 0.012; i++) { x.fillStyle = hash(i, seed + 21) > 0.5 ? 'rgba(200,196,186,0.35)' : 'rgba(20,16,12,0.4)'; x.fillRect(4 + hash(i, 22) * (W - 8), top + 4 + hash(22, i) * (H - 8), 1.3, 0.8); }
}
