// How every building is drawn. Each one is composed from the materials in materials.ts and
// a few structural pieces (hall, gabled wing, square and round towers, curtain wall), in an
// oblique view: front faces, a slice of the right-hand side, and roofs leaning back.
//
// A building is painted on two layers. `g` is the ground layer (yards, paving, fields):
// it lies flat and casts no shadow. `x` is the structure; its silhouette is what
// sprites.ts turns into the building's cast shadow.
import type { CivCfg } from '../config/civilizations';
import {
  type Ctx, shade, mix, line, circ, ell, rrect, poly, path, hash, PAL,
  masonry, cylinder, footing, merlons, slit, cobbles, planks, beam, roofing, door, windowAt, lancet, crate, barrel, sack, fence, banner,
} from './materials';

/** Extra pixels above the footprint for roofs, towers and keeps. */
export const BTOP = 56;
export interface BuildingMeta { flags: [number, number, number][]; smoke: [number, number][]; mill: [number, number, number] | null }
export interface Painter { x: Ctx; g: Ctx; civ: CivCfg; color: string; meta: BuildingMeta; W: number; H: number; base: number }

const roofKind = (civ: CivCfg) => (civ.style.roofShape === 'turf' ? 'turf' : 'tile') as 'turf' | 'tile';

// ------------------------------------------------------------------------------------ walls
/** The front wall of a house in the civilization's way of building. */
function wallFace(p: Painter, px: number, by: number, bw: number, wh: number, seed: number) {
  const { x, civ } = p, st = civ.style, wy = by - wh;
  const posts = Math.max(2, Math.round(bw / 9.5));
  if (st.roofShape === 'turf') {
    // Norse: horizontal logs between stout posts
    planks(x, px, wy, bw, wh, st.wall, seed, false, 3.3);
    for (let i = 0; i <= posts; i++) { const bx = px + (bw * i) / posts; x.fillStyle = shade(st.trim, -0.1); x.fillRect(bx - 1, wy, 2, wh); x.fillStyle = 'rgba(255,255,255,0.14)'; x.fillRect(bx - 1, wy, 0.6, wh); }
  } else if (st.roofShape === 'pointed') {
    // French: dressed stone with pale quoins at the corners
    masonry(x, px, wy, bw, wh, st.wall, seed, 4);
    for (let i = 0; i * 4 < wh; i++) { x.fillStyle = i % 2 ? shade(st.wall, 0.2) : shade(st.wall, 0.08); x.fillRect(px, wy + i * 4, i % 2 ? 4.2 : 2.8, 3.6); x.fillRect(px + bw - (i % 2 ? 4.2 : 2.8), wy + i * 4, i % 2 ? 4.2 : 2.8, 3.6); }
  } else {
    const stoneH = st.roofShape === 'steep' ? wh * 0.5 : 0;
    // plaster
    x.fillStyle = st.wall; x.fillRect(px, wy, bw, wh - stoneH);
    for (let i = 0; i < bw * wh * 0.05; i++) { x.fillStyle = hash(seed + i, 3) > 0.5 ? 'rgba(0,0,0,0.05)' : 'rgba(255,255,255,0.08)'; x.fillRect(px + hash(i, seed) * bw, wy + hash(seed, i + 9) * (wh - stoneH), 1.4, 1); }
    if (stoneH) masonry(x, px, by - stoneH, bw, stoneH, '#a9a49a', seed + 4, 4);
    // timber frame: plates, posts, a rail and braces in the end bays
    const fy1 = by - stoneH, fh = wh - stoneH, col = st.trim;
    for (let i = 0; i <= posts; i++) beam(x, px + (bw * i) / posts, wy + 0.6, px + (bw * i) / posts, fy1, col, 1.5);
    beam(x, px, wy + 0.8, px + bw, wy + 0.8, col, 1.6); beam(x, px, fy1 - 0.6, px + bw, fy1 - 0.6, col, 1.6);
    if (fh > 13) beam(x, px, wy + fh * 0.48, px + bw, wy + fh * 0.48, col, 1.2);
    const bay = bw / posts;
    beam(x, px + 0.8, wy + fh * 0.48, px + bay - 0.6, wy + 1.4, col, 1.1); beam(x, px + bw - 0.8, wy + fh * 0.48, px + bw - bay + 0.6, wy + 1.4, col, 1.1);
    if (st.roofShape === 'steep') for (let i = 1; i < posts - 1; i++) { beam(x, px + bay * i + 0.8, fy1 - 1, px + bay * (i + 1) - 0.8, wy + fh * 0.5, col, 0.9); }
  }
  // light from the left, and the shade of the eaves
  x.fillStyle = 'rgba(255,255,255,0.08)'; x.fillRect(px, wy, 1.4, wh);
  x.fillStyle = 'rgba(0,0,0,0.2)'; x.fillRect(px, wy, bw, 2.6);
  x.fillStyle = 'rgba(0,0,0,0.07)'; x.fillRect(px + bw * 0.8, wy, bw * 0.2, wh);
}

interface HallOpts { door?: number; windows?: number; chimney?: boolean; sd?: number; thatch?: boolean; dormer?: boolean; seed?: number; shutters?: boolean; doorAt?: number }
/**
 * A hall seen from the front and a little from above: front wall, a slice of the right-hand
 * end wall, and a roof whose near slope leans back to a ridge running across.
 */
function hall(p: Painter, px: number, by: number, bw: number, wh: number, rh: number, o: HallOpts = {}) {
  const { x, civ } = p, st = civ.style;
  const seed = o.seed ?? Math.round(px * 3 + bw * 7 + by);
  const sd = o.sd ?? Math.min(11, bw * 0.2), sdy = sd * 0.55;
  const wy = by - wh;
  // end wall in shade
  poly(x, [px + bw, wy, px + bw + sd, wy - sdy, px + bw + sd, by - sdy, px + bw, by], shade(st.wall, -0.36));
  x.save(); path(x, [px + bw, wy, px + bw + sd, wy - sdy, px + bw + sd, by - sdy, px + bw, by]); x.clip();
  x.strokeStyle = 'rgba(0,0,0,0.16)'; x.lineWidth = 0.6; for (let i = 1; i * 4.4 < wh + 4; i++) { x.beginPath(); x.moveTo(px + bw, wy + i * 4.4); x.lineTo(px + bw + sd, wy + i * 4.4 - sdy); x.stroke(); }
  x.restore();
  wallFace(p, px, by, bw, wh, seed);
  // stone footing
  masonry(x, px - 0.6, by - 3.6, bw + 1.2, 3.6, '#96928a', seed + 9, 3.6);
  poly(x, [px + bw, by - 3.6, px + bw + sd, by - 3.6 - sdy, px + bw + sd, by - sdy, px + bw, by], '#6a6761');
  footing(x, px, by, bw, seed, true);
  // openings
  const n = o.windows ?? Math.max(0, Math.floor(bw / 16) - 1);
  const dw = o.door ?? 7.5, dcx = px + bw * (o.doorAt ?? 0.5);
  if (dw > 0) door(x, dcx, by, dw, Math.min(wh - 2.5, dw > 10 ? 14 : 11.5), true, st.roofShape === 'pointed');
  const wh2 = Math.min(6.4, wh * 0.4);
  for (let i = 0; i < n; i++) {
    const wx = px + ((i + 0.5) * bw) / n - 2.5;
    if (dw > 0 && Math.abs(wx + 2.5 - dcx) < dw / 2 + 5) continue;
    windowAt(x, wx, wy + Math.max(3.4, wh * 0.26), 5, wh2, true, o.shutters === false || st.roofShape === 'pointed' ? '' : p.color);
  }
  // roof: the gable end above the end wall, then the near slope
  const ov = 2.6, rx = sd * 0.5;
  const steep = st.roofShape === 'steep' ? 1.3 : st.roofShape === 'pointed' ? 1.2 : st.roofShape === 'turf' ? 0.92 : 1;
  const R = rh * steep, kind = o.thatch && st.roofShape !== 'turf' ? 'thatch' : roofKind(civ);
  const roofCol = kind === 'thatch' ? PAL.thatch : st.roof;
  poly(x, [px + bw + ov, wy + 1, px + bw + sd + ov * 0.6, wy - sdy + 1, px + bw + rx + 0.5, wy - R], shade(st.wall, -0.26));
  if (st.roofShape !== 'turf') { beam(x, px + bw + sd * 0.55, wy - sdy * 0.5, px + bw + rx, wy - R + 1.5, st.trim, 0.9); line(x, px + bw + ov * 0.4, wy - R * 0.38, px + bw + sd * 0.8, wy - R * 0.38 - sdy * 0.6, st.trim, 0.8); }
  const slope = () => path(x, [px - ov, wy + 1.4, px + bw + ov, wy + 1.4, px + bw + rx + 0.6, wy - R, px + rx - 0.6, wy - R]);
  roofing(x, slope, px - ov, wy - R, bw + ov * 2 + rx, R + 1.4, roofCol, seed + 2, kind, rx / Math.max(1, (R + 1.4) / 3.1));
  // ridge cap, eaves board and the dark line the eaves throw
  line(x, px + rx - 0.6, wy - R, px + bw + rx + 0.6, wy - R, shade(roofCol, -0.42), 1.9);
  line(x, px + rx - 0.4, wy - R - 0.5, px + bw + rx + 0.4, wy - R - 0.5, shade(roofCol, 0.2), 0.6);
  x.fillStyle = shade(roofCol, -0.48); x.fillRect(px - ov, wy + 0.7, bw + ov * 2, 1.3);
  line(x, px + bw + ov, wy + 1.4, px + bw + rx + 0.6, wy - R, shade(roofCol, -0.4), 1.1);
  line(x, px - ov, wy + 1.4, px + rx - 0.6, wy - R, shade(roofCol, 0.12), 0.8);
  if (st.roofShape === 'turf') {
    // crossed gable boards with carved ends
    for (const gx of [px + rx, px + bw + rx]) { beam(x, gx - 3.2, wy - R + 3.4, gx + 3.6, wy - R - 5.4, st.trim, 1.4); beam(x, gx + 3.2, wy - R + 3.4, gx - 3.6, wy - R - 5.4, st.trim, 1.4); }
  }
  if (o.dormer && R > 16 && bw > 30) {
    const dx = px + bw * 0.3 + rx * 0.5, dy = wy - R * 0.36;
    x.fillStyle = shade(st.wall, -0.05); x.fillRect(dx - 3.4, dy - 5, 6.8, 5.6);
    windowAt(x, dx - 2, dy - 4.2, 4, 4, true);
    poly(x, [dx - 4.8, dy - 4.6, dx + 4.8, dy - 4.6, dx + 0.8, dy - 9.6, dx - 0.8, dy - 9.6], shade(roofCol, -0.1));
    line(x, dx - 4.8, dy - 4.6, dx + 4.8, dy - 4.6, shade(roofCol, -0.45), 0.8);
  }
  if (o.chimney) {
    const cx = px + bw * 0.72, cy = wy - R * 0.62;
    masonry(x, cx, cy - 8, 5.4, 10, '#8f8881', seed + 21, 3);
    x.fillStyle = 'rgba(0,0,0,0.22)'; x.fillRect(cx + 3.6, cy - 8, 1.8, 10);
    x.fillStyle = '#6a655f'; x.fillRect(cx - 0.8, cy - 9.4, 7, 1.9); x.fillStyle = '#2a2623'; x.fillRect(cx + 0.9, cy - 9.9, 3.6, 0.9);
    p.meta.smoke.push([cx + 2.7, cy - 10.5]);
  }
}

/**
 * A wing whose gable end faces the viewer: front wall rising into a triangle, with the
 * right-hand roof slope running back.
 */
function gable(p: Painter, px: number, by: number, w: number, wh: number, rh: number, depth: number, o: { door?: number; window?: boolean; seed?: number; thatch?: boolean } = {}) {
  const { x, civ } = p, st = civ.style, seed = o.seed ?? Math.round(px * 5 + w * 3);
  const wy = by - wh, dx = depth * 0.42, dy = depth * 0.3, ov = 2.4;
  const kind = o.thatch && st.roofShape !== 'turf' ? 'thatch' : roofKind(civ), roofCol = kind === 'thatch' ? PAL.thatch : st.roof;
  const R = rh * (st.roofShape === 'steep' ? 1.25 : st.roofShape === 'pointed' ? 1.15 : 1), ax = px + w / 2, ay = wy - R;
  // side wall and the slope above it
  poly(x, [px + w, wy, px + w + dx, wy - dy, px + w + dx, by - dy, px + w, by], shade(st.wall, -0.36));
  const slope = () => path(x, [px + w + ov, wy + 1.4, ax, ay, ax + dx, ay - dy, px + w + ov + dx, wy + 1.4 - dy]);
  roofing(x, slope, ax, ay - dy, w / 2 + ov + dx, R + 1.4 + dy, roofCol, seed + 3, kind, 0, -0.14);
  line(x, ax, ay, ax + dx, ay - dy, shade(roofCol, -0.45), 1.6);
  line(x, px + w + ov, wy + 1.4, px + w + ov + dx, wy + 1.4 - dy, shade(roofCol, -0.5), 1.1);
  // front: wall, then the gable triangle in the same material
  wallFace(p, px, by, w, wh, seed);
  x.save(); path(x, [px, wy + 0.2, px + w, wy + 0.2, ax, ay + 1.2]); x.clip();
  wallFace(p, px, wy + 0.2, w, R, seed + 5);
  x.restore();
  masonry(x, px - 0.6, by - 3.6, w + 1.2, 3.6, '#96928a', seed + 9, 3.6);
  footing(x, px, by, w, seed);
  // bargeboards
  const bc = st.roofShape === 'turf' ? st.trim : shade(roofCol, -0.3);
  line(x, px - ov, wy + 1.6, ax, ay - 0.6, bc, 2); line(x, ax, ay - 0.6, px + w + ov, wy + 1.6, shade(roofCol, -0.5), 2);
  line(x, px - ov, wy + 0.9, ax, ay - 1.3, shade(roofCol, 0.22), 0.6);
  if (st.roofShape === 'turf') { beam(x, ax - 3.4, ay + 3.6, ax + 3.8, ay - 5.8, st.trim, 1.4); beam(x, ax + 3.4, ay + 3.6, ax - 3.8, ay - 5.8, st.trim, 1.4); }
  if (o.window !== false && R > 10) windowAt(x, ax - 2.2, wy - R * 0.42, 4.4, Math.min(5.4, R * 0.3), true);
  const dw = o.door ?? 0;
  if (dw > 0) door(x, ax, by, dw, Math.min(wh - 2, dw > 10 ? 15 : 11.5), true, st.roofShape === 'pointed');
}

// ------------------------------------------------------------------------------------ towers
interface TowerOpts { roof?: boolean; flag?: number; slits?: number; hoard?: boolean; sd?: number; seed?: number; cross?: boolean; batter?: number }
/** A square stone tower: battlements or a pyramid roof, optionally with a timber fighting gallery. */
function boxTower(p: Painter, px: number, yb: number, w: number, h: number, col: string, o: TowerOpts = {}) {
  const { x } = p, seed = o.seed ?? Math.round(px * 3 + w + yb);
  const sd = o.sd ?? Math.min(5, w * 0.2), sdy = sd * 0.5, yt = yb - h;
  // right-hand face in shade
  x.save(); x.translate(px + w, yt); x.transform(1, -sdy / Math.max(0.01, sd), 0, 1, 0, 0);
  masonry(x, 0, 0, sd, h, mix(col, '#1c1a18', 0.36), seed + 5);
  x.restore();
  if (o.batter) poly(x, [px - o.batter, yb, px, yb - 12, px + w, yb - 12, px + w + o.batter * 0.5, yb], shade(col, -0.1));
  masonry(x, px, yt, w, h, col, seed);
  x.fillStyle = 'rgba(255,255,255,0.1)'; x.fillRect(px, yt, 1.4, h);
  x.fillStyle = 'rgba(0,0,0,0.1)'; x.fillRect(px + w * 0.76, yt, w * 0.24, h);
  footing(x, px, yb, w, seed);
  for (let i = 0; i < (o.slits ?? 1); i++) slit(x, px + w / 2, yt + h * 0.3 + i * 13, 6.5, o.cross);
  if (o.hoard) {
    // timber hoarding: a boarded gallery jutting out on brackets
    const hy = yt + 1.5, hh = 8.5, out = 3;
    for (let i = 0; i <= 3; i++) { const bx = px + (w * i) / 3; line(x, bx, hy + hh + 4.5, bx - (i === 0 ? out : 0) + (i === 3 ? out : 0), hy + hh, PAL.woodDark, 1.3); }
    poly(x, [px + w + out, hy, px + w + out + sd, hy - sdy, px + w + out + sd, hy + hh - sdy, px + w + out, hy + hh], shade(PAL.wood, -0.4));
    planks(x, px - out, hy, w + out * 2, hh, PAL.wood, seed + 31, true, 2.8);
    x.fillStyle = 'rgba(0,0,0,0.3)'; x.fillRect(px - out, hy + hh - 0.8, w + out * 2, 0.8);
    for (let i = 0; i < 3; i++) { x.fillStyle = '#1b1612'; x.fillRect(px - out + ((w + out * 2) * (i + 0.5)) / 3 - 1.5, hy + 2.6, 3, 3.2); }
    x.fillStyle = PAL.woodDark; x.fillRect(px - out - 0.6, hy - 0.8, w + out * 2 + 1.2, 1.4);
  }
  if (o.roof) {
    const ovh = o.hoard ? 5 : 2.6, ey = yt + (o.hoard ? 1 : 0.6), rh = 13 + w * 0.42;
    const ax = px + w / 2 + sd / 2, ay = ey - rh;
    x.fillStyle = 'rgba(0,0,0,0.26)'; x.fillRect(px, ey, w, 2.2);
    poly(x, [px + w + ovh, ey, px + w + ovh + sd, ey - sdy, ax, ay], shade(p.civ.style.roof, -0.45));
    const tri = () => path(x, [px - ovh, ey, px + w + ovh, ey, ax, ay]);
    roofing(x, tri, px - ovh, ay, w + ovh * 2, rh, p.civ.style.roof, seed + 7, 'tile');
    x.save(); tri(); x.clip(); x.fillStyle = 'rgba(0,0,0,0.2)'; path(x, [ax, ay, px + w + ovh, ey, px + w * 0.62, ey]); x.fill(); x.restore();
    x.fillStyle = shade(p.civ.style.roof, -0.5); x.fillRect(px - ovh, ey - 0.5, w + ovh * 2, 1.2);
    circ(x, ax, ay, 1.1, '#d8b24e');
    if (o.flag) p.meta.flags.push([ax, ay, o.flag]);
  } else {
    // corbelled parapet with a wall-walk behind the merlons
    const ex = 1.4, py = yt - 0.4;
    x.fillStyle = shade(col, -0.2); x.fillRect(px - ex, py, w + ex * 2, 3.8);
    poly(x, [px + w + ex, py, px + w + ex + sd, py - sdy, px + w + ex + sd, py + 3.8 - sdy, px + w + ex, py + 3.8], mix(col, '#1c1a18', 0.45));
    x.fillStyle = 'rgba(0,0,0,0.32)'; x.fillRect(px, py + 3.8, w, 1.3);
    for (let i = 0; i < w / 3.6; i++) { x.fillStyle = 'rgba(0,0,0,0.3)'; x.fillRect(px + 0.8 + i * 3.6, py + 2, 1.5, 2.4); }
    const n = Math.max(2, Math.round(w / 8.5));
    merlons(x, px - ex + sd, py - sdy, w + ex * 2, mix(col, '#1c1a18', 0.22), n, 4.2);
    poly(x, [px - ex, py, px + w + ex, py, px + w + ex + sd, py - sdy, px - ex + sd, py - sdy], shade(col, 0.16));
    merlons(x, px - ex, py, w + ex * 2, shade(col, 0.07), n, 4.8);
    if (o.flag) p.meta.flags.push([px + w / 2 + sd / 2, py - 4.5, o.flag]);
  }
}

/** A round stone tower: battlements, or a conical tiled roof. */
function roundTower(p: Painter, cx: number, yb: number, r: number, h: number, col: string, o: TowerOpts = {}) {
  const { x } = p, seed = o.seed ?? Math.round(cx * 3 + r + yb);
  const px = cx - r, yt = yb - h, ry = r * 0.26;
  x.save();
  x.beginPath(); x.moveTo(px, yt); x.lineTo(px, yb - ry); x.ellipse(cx, yb - ry, r, ry, 0, Math.PI, 0, true); x.lineTo(px + r * 2, yt); x.closePath(); x.clip();
  masonry(x, px, yt, r * 2, h, col, seed);
  cylinder(x, px, yt, r * 2, h);
  footing(x, px, yb, r * 2, seed);
  x.restore();
  for (let i = 0; i < (o.slits ?? 1); i++) slit(x, cx - r * 0.25, yt + h * 0.32 + i * 14, 6.5, o.cross);
  if (o.roof) {
    const R = r + 2.8, ey = yt + 1.2, ch = 15 + r * 0.9, ay = ey - ch;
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

/** A stretch of curtain wall seen from the front, with its wall-walk and battlements. */
function curtain(p: Painter, x0: number, x1: number, yb: number, h: number, col: string, seed = 1, n = 0) {
  const { x } = p, w = x1 - x0, yt = yb - h;
  merlons(x, x0 + 1.2, yt - 2.8, w, mix(col, '#1c1a18', 0.24), n, 4);
  masonry(x, x0, yt, w, h, col, seed);
  x.fillStyle = shade(col, 0.18); x.fillRect(x0, yt - 2.8, w, 2.8);
  x.fillStyle = 'rgba(0,0,0,0.26)'; x.fillRect(x0, yt + 3.4, w, 1.1);
  x.fillStyle = shade(col, -0.16); x.fillRect(x0, yt, w, 3.4);
  merlons(x, x0, yt, w, shade(col, 0.08), n, 4.8);
  footing(x, x0, yb, w, seed);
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
/** A trodden yard: packed earth with a soft, irregular edge that fades into the grass. */
function yard(p: Painter, px: number, py: number, w: number, h: number, col = 'rgba(128,100,64,0.6)') {
  const g = p.g, seed = Math.round(px * 7 + py * 3 + w);
  // overlapping blots, fainter towards the outside, so there is no box edge
  const n = Math.max(6, Math.round((w * h) / 40));
  for (let pass = 0; pass < 2; pass++) {
    g.fillStyle = pass ? col : col.replace(/[\d.]+\)$/, '0.22)');
    for (let i = 0; i < n; i++) {
      const cx = px + w * (0.15 + hash(seed + i, 3) * 0.7), cy = py + h * (0.15 + hash(seed + i, 4) * 0.7);
      // kept inside the rectangle, so the sprite's edge never cuts a blot straight
      const rx = Math.min(w * (0.22 + hash(seed + i, 5) * 0.18) * (pass ? 0.8 : 1.1), cx - px, px + w - cx), ry = Math.min(h * (0.22 + hash(seed + i, 6) * 0.18) * (pass ? 0.8 : 1.1), cy - py, py + h - cy);
      g.beginPath(); g.ellipse(cx, cy, rx, ry, 0, 0, 6.3); g.fill();
    }
  }
  for (let i = 0; i < (w * h) / 26; i++) { g.fillStyle = hash(i, 51) > 0.5 ? 'rgba(80,60,36,0.28)' : 'rgba(196,174,128,0.3)'; g.fillRect(px + 3 + hash(i, 7) * (w - 6), py + 3 + hash(7, i) * (h - 6), 1.6, 1); }
}
const STONE = PAL.stone;

// ------------------------------------------------------------------------------------ the buildings
/** variant: for walls, 'h' (running east-west), 'v' (north-south) or 'x' (corner or junction). */
export function drawBuilding(p: Painter, type: string, variant = 'h') {
  const { x, g, civ, color, W, H, base, meta } = p;
  const st = civ.style;
  const top = BTOP;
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
      const col = '#9c988e', yb = top + H - 3, hgt = 34, yt = yb - hgt;
      x.fillStyle = 'rgba(0,0,0,0.24)'; x.fillRect(1, yb - 1, W + 3, 4);
      merlons(x, 1.5, yt - 5.6, W - 1.5, mix(col, '#1c1a18', 0.22), 3, 4);
      x.fillStyle = shade(col, 0.2); x.fillRect(0, yt - 5.6, W, 5.8);
      masonry(x, 0, yt, W, hgt, col, 6);
      x.fillStyle = 'rgba(255,255,255,0.1)'; x.fillRect(0, yt, 1.3, hgt); x.fillStyle = 'rgba(0,0,0,0.12)'; x.fillRect(W - 5, yt, 5, hgt);
      // two shallow buttress towers flanking the passage
      for (const bx of [0, W - 5.5]) { masonry(x, bx, yt - 1, 5.5, hgt + 1, mix(col, '#ffffff', 0.06), 11 + bx); x.fillStyle = 'rgba(0,0,0,0.2)'; x.fillRect(bx + 4.8, yt, 0.9, hgt); }
      gateway(x, W / 2, yb, 17, 23, false);
      x.fillStyle = 'rgba(0,0,0,0.22)'; x.fillRect(0, yt - 0.2, W, 1.2);
      merlons(x, 0, yt, W, shade(col, 0.08), 3, 4.8);
      banner(x, W / 2, yt + 2.6, 6, 7.5, color);
      footing(x, 0, yb, 6, 3); footing(x, W - 6, yb, 6, 5);
      break;
    }
    case 'watchtower': {
      // a stone tower on a battered base, with a timber gallery and a pointed roof
      const tw = 25, px = W / 2 - tw / 2 - 2;
      yard(p, 6, base - 10, W - 12, 13);
      boxTower(p, px, base, tw, 68, stoneCol, { roof: true, hoard: true, flag: 1, slits: 2, cross: true, batter: 3.2, seed: 41 });
      door(x, px + tw / 2, base, 7.5, 11.5, true, true);
      banner(x, px + tw / 2, base - 34, 6.5, 9, color);
      // a ladder, a brazier and firewood at the foot
      line(x, px - 6, base + 0.5, px - 2.6, base - 15, PAL.woodLight, 1); line(x, px - 2.4, base + 0.5, px + 1, base - 15, PAL.woodLight, 1); for (let i = 1; i < 5; i++) line(x, px - 6 + i * 0.68, base + 0.5 - i * 3.1, px - 2.4 + i * 0.68, base + 0.5 - i * 3.1, PAL.woodLight, 0.8);
      logPile(x, px + tw + 6.5, base + 1, 2);
      break;
    }
    case 'fortress': {
      // a square stronghold: curtain walls, four corner turrets and a tall keep inside
      const wall = stoneCol, keep = mix(stoneCol, '#d6d0c0', 0.3);
      cobbles(g, 8, top + 30, W - 16, H - 38, 3);
      curtain(p, 14, W - 14, top + 38, 26, mix(wall, '#1c1a18', 0.12), 21, 7);
      boxTower(p, 3, top + 44, 17, 44, mix(wall, '#1c1a18', 0.06), { roof: true, seed: 5, slits: 1 });
      boxTower(p, W - 23, top + 44, 17, 44, mix(wall, '#1c1a18', 0.06), { roof: true, seed: 6, slits: 1 });
      // side walls seen from above
      for (const sx of [8, W - 14]) { x.fillStyle = shade(wall, 0.14); x.fillRect(sx, top + 40, 6, H - 66); for (let i = 0; i < 5; i++) { x.fillStyle = shade(wall, -0.06); x.fillRect(sx + (sx < W / 2 ? 0 : 3.4), top + 42 + i * 7.4, 2.6, 4.4); } x.fillStyle = 'rgba(0,0,0,0.22)'; x.fillRect(sx + 6, top + 40, 2.4, H - 66); }
      // the keep, with a stair turret
      const kw = 40, kx = W / 2 - kw / 2 - 2, kb = top + 78, kh = 74;
      boxTower(p, kx, kb, kw, kh, keep, { slits: 0, seed: 9, sd: 6, flag: 2 });
      for (const [lx, ly] of [[kx + 10, kb - kh + 26], [kx + kw - 10, kb - kh + 26]]) lancet(x, lx, ly, 3.6, 9, '#27313b');
      slit(x, kx + kw / 2, kb - kh + 44, 7, true);
      banner(x, kx + kw / 2, kb - kh + 9, 8, 12, color);
      boxTower(p, kx + kw - 9, kb - kh + 6, 11, 22, mix(keep, '#ffffff', 0.08), { roof: true, seed: 12, sd: 3, slits: 0 });
      // front wall and gatehouse
      curtain(p, 16, W - 16, base, 28, wall, 23, 7);
      masonry(x, W / 2 - 14, base - 38, 28, 38, mix(wall, '#d6d0c0', 0.18), 27);
      x.fillStyle = shade(wall, 0.18); x.fillRect(W / 2 - 15, base - 40.6, 30, 2.8);
      merlons(x, W / 2 - 15, base - 38, 30, shade(wall, 0.12), 4, 4.8);
      for (let i = 0; i < 6; i++) { x.fillStyle = 'rgba(0,0,0,0.3)'; x.fillRect(W / 2 - 12.5 + i * 4.4, base - 35.6, 1.8, 2.6); }
      gateway(x, W / 2, base, 14, 21);
      boxTower(p, 1, base, 19, 50, wall, { seed: 15, slits: 2, cross: true, flag: 1 });
      boxTower(p, W - 24, base, 19, 50, wall, { seed: 16, slits: 2, cross: true, flag: 1 });
      break;
    }
    case 'castle': {
      // layered from back to front: rear wall and roofed towers, the stepped keep, then the
      // front curtain with its gatehouse and two great round towers
      const wall = stoneCol, keep = mix(stoneCol, '#d9d3c3', 0.34), dark = mix(wall, '#1c1a18', 0.12);
      cobbles(g, 8, top + 30, W - 16, H - 40, 5);
      curtain(p, 18, W - 18, top + 42, 30, dark, 31, 9);
      roundTower(p, 16, top + 50, 11.5, 50, dark, { roof: true, seed: 3, flag: 1 });
      roundTower(p, W - 17, top + 50, 11.5, 50, dark, { roof: true, seed: 4, flag: 1 });
      for (const sx of [9, W - 16]) { x.fillStyle = shade(wall, 0.14); x.fillRect(sx, top + 44, 7, H - 76); for (let i = 0; i < 7; i++) { x.fillStyle = shade(wall, -0.06); x.fillRect(sx + (sx < W / 2 ? 0 : 4.2), top + 46 + i * 7.6, 2.8, 4.6); } x.fillStyle = 'rgba(0,0,0,0.22)'; x.fillRect(sx + 7, top + 44, 2.6, H - 76); }
      // the keep: a broad lower stage, a narrower upper stage and a roofed turret
      const kw = 54, kx = W / 2 - kw / 2 - 2, kb = top + 98, kh = 72;
      boxTower(p, kx, kb, kw, kh, keep, { slits: 0, seed: 7, sd: 7 });
      for (const lx of [kx + 11, kx + kw / 2, kx + kw - 11]) lancet(x, lx, kb - kh + 30, 4, 10.5, '#27313b');
      for (const lx of [kx + 18, kx + kw - 18]) slit(x, lx, kb - kh + 46, 7, true);
      banner(x, kx + 10, kb - kh + 8, 7, 11, color); banner(x, kx + kw - 10, kb - kh + 8, 7, 11, color);
      const uw = 34, ux = kx + (kw - uw) / 2 + 1.5, ub = kb - kh + 1.5, uh = 24;
      boxTower(p, ux, ub, uw, uh, mix(keep, '#ffffff', 0.06), { slits: 0, seed: 8, sd: 5, flag: 2 });
      lancet(x, ux + uw / 2, ub - 6, 4.2, 10, '#27313b');
      roundTower(p, ux + uw - 2, ub - 2, 6.5, 30, mix(keep, '#ffffff', 0.1), { roof: true, seed: 10, slits: 1 });
      // front curtain and gatehouse
      curtain(p, 22, W - 22, base, 34, wall, 33, 9);
      const gx = W / 2, gw = 13;
      masonry(x, gx - 10, base - 44, 20, 44, mix(wall, '#d9d3c3', 0.16), 37);
      x.fillStyle = shade(wall, 0.18); x.fillRect(gx - 11, base - 46.8, 22, 2.8);
      merlons(x, gx - 11, base - 44, 22, shade(wall, 0.12), 3, 4.8);
      for (let i = 0; i < 4; i++) { x.fillStyle = 'rgba(0,0,0,0.3)'; x.fillRect(gx - 8 + i * 4.6, base - 41.4, 1.9, 2.8); }
      gateway(x, gx, base, 16, 25);
      boxTower(p, gx - 10 - gw, base, gw, 50, mix(wall, '#d9d3c3', 0.1), { seed: 39, sd: 3, slits: 2, cross: true });
      boxTower(p, gx + 10, base, gw, 50, mix(wall, '#d9d3c3', 0.1), { seed: 40, sd: 3, slits: 2, cross: true });
      banner(x, gx, base - 39, 7.5, 11, color);
      roundTower(p, 15, base, 14, 60, wall, { seed: 44, slits: 2, cross: true, flag: 1 });
      roundTower(p, W - 16, base, 14, 60, wall, { seed: 45, slits: 2, cross: true, flag: 1 });
      break;
    }
    case 'townCenter': {
      // a great hall across the back, a gabled entrance wing, and a stone bell tower
      cobbles(g, 6, base - 26, W - 12, 28, 13, '#a59c88');
      yard(p, 2, base - 34, W - 4, 12, 'rgba(128,100,64,0.45)');
      hall(p, 6, base - 22, W * 0.6, H * 0.27, H * 0.3, { windows: 4, chimney: true, door: 0, dormer: true, seed: 3 });
      boxTower(p, W * 0.7, base - 6, W * 0.2, H * 0.74, turf ? '#93806a' : stoneCol, { roof: true, flag: 2, slits: 1, seed: 17 });
      { const tx = W * 0.7, tw = W * 0.2, ty = base - 6 - H * 0.74; x.fillStyle = '#1d1a17'; x.beginPath(); x.arc(tx + tw / 2, ty + 12, 4, Math.PI, 0); x.fill(); x.fillRect(tx + tw / 2 - 4, ty + 12, 8, 5); circ(x, tx + tw / 2, ty + 12.5, 2.2, '#d9b45a'); x.fillStyle = '#b08a34'; x.fillRect(tx + tw / 2 - 2.6, ty + 14, 5.2, 1); banner(x, tx + tw / 2, ty + 26, 8, 13, color); }
      gable(p, W * 0.2, base, W * 0.3, H * 0.25, H * 0.2, 26, { door: 11, seed: 23 });
      banner(x, W * 0.2 + 5, base - H * 0.25 + 3, 4.6, 8, color); banner(x, W * 0.5 - 5, base - H * 0.25 + 3, 4.6, 8, color);
      // a well, a market awning and goods in the yard
      { const wx = W * 0.6, wy2 = base - 1; ell(x, wx, wy2, 5.4, 3, '#8f8b82'); ell(x, wx, wy2 - 0.4, 3.8, 2, '#2f4a66'); masonry(x, wx - 5.4, wy2 - 0.2, 10.8, 3, '#9a968c', 2, 3); line(x, wx - 5, wy2, wx - 5, wy2 - 10, PAL.wood, 1.3); line(x, wx + 5, wy2, wx + 5, wy2 - 10, PAL.wood, 1.3); poly(x, [wx - 7, wy2 - 9.4, wx + 7, wy2 - 9.4, wx + 4.4, wy2 - 13, wx - 4.4, wy2 - 13], st.roof); line(x, wx, wy2 - 9.4, wx, wy2 - 4, '#d8cba6', 0.5); }
      crate(x, 8, base + 2, 5.5); crate(x, 13.8, base + 2, 4.5); barrel(x, 22, base + 2); sack(x, W - 10, base + 2); barrel(x, W - 17, base + 1.6, 2.4, 5.4);
      break;
    }
    case 'house': {
      yard(p, 3, base - 9, W - 6, 11, 'rgba(128,100,64,0.42)');
      hall(p, 4, base, W - 16, H * 0.36, H * 0.42, { windows: 2, chimney: true, door: 6.5, doorAt: 0.3, seed: 5 });
      barrel(x, W - 8, base + 1.4, 2.4, 5.6);
      for (let i = 0; i < 3; i++) rrect(x, W - 12.5, base - 1.6 - i * 2.4 + 2.4, 6, 2.2, 1, i % 2 ? '#8a6238' : '#75512c');
      // a strip of garden
      g.fillStyle = 'rgba(70,104,48,0.75)'; g.fillRect(W * 0.52, base + 0.2, W * 0.26, 2.6); for (let i = 0; i < 4; i++) circ(x, W * 0.55 + i * 4.2, base + 0.6, 1.1, ['#e8705a', '#f0d04a', '#f4f1e4', '#c98ad8'][i]);
      break;
    }
    case 'mill': {
      // a tapering stone windmill; the sails are drawn (and turned) by the renderer
      const cx = W * 0.44, bw = W * 0.5, th = H * 0.82, by = base;
      yard(p, 4, base - 9, W - 8, 12);
      x.save(); path(x, [cx - bw / 2, by, cx - bw / 2 + 4.5, by - th, cx + bw / 2 - 4.5, by - th, cx + bw / 2, by]); x.clip();
      masonry(x, cx - bw / 2, by - th, bw, th, turf ? '#a5957c' : '#b9b3a5', 12); cylinder(x, cx - bw / 2, by - th, bw, th); footing(x, cx - bw / 2, by, bw, 12);
      x.restore();
      const R = bw / 2 - 1.5, ey = by - th + 1, ay = ey - 17;
      const cone = () => { x.beginPath(); x.moveTo(cx - R, ey); x.lineTo(cx, ay); x.lineTo(cx + R, ey); x.ellipse(cx, ey, R, R * 0.26, 0, 0, Math.PI); x.closePath(); };
      roofing(x, cone, cx - R, ay, R * 2, 17 + R * 0.3, turf ? '#7a8c4a' : st.roof, 14, turf ? 'turf' : 'tile');
      x.save(); cone(); x.clip(); cylinder(x, cx - R, ay, R * 2, 24, 1.1); x.restore();
      door(x, cx, by, 7, 11, true, true); windowAt(x, cx - 2.5, by - th * 0.62, 5, 5.5, false); windowAt(x, cx - 2, by - th * 0.88, 4, 3.6, false);
      banner(x, cx, by - th * 0.46, 6, 8, color);
      meta.mill = [cx, by - th + 4, Math.min(W, H) * 0.56];
      sack(x, W - 15, base + 1.6); sack(x, W - 9, base + 2, '#cabd9b'); sack(x, W - 12, base - 2.6, '#ddd2b4');
      ell(x, 9, base, 4.4, 2.4, '#8f8b82'); ell(x, 9, base - 0.8, 4.4, 2.4, '#b0aca2'); circ(x, 9, base - 0.8, 0.9, '#5d5a54'); // a spare millstone
      break;
    }
    case 'lumberCamp': {
      yard(p, 2, base - 12, W - 4, 15);
      hall(p, 3, base, W * 0.52, H * 0.3, H * 0.32, { windows: 0, door: 9, sd: 5, thatch: true, seed: 7 });
      logPile(x, W * 0.64, base + 1.2);
      // chopping block with an axe, and a sawn trunk on trestles
      ell(x, W * 0.5, base + 2, 3.8, 2, PAL.woodDark); ell(x, W * 0.5, base + 0.6, 3.8, 2, '#c9a46c'); line(x, W * 0.5, base, W * 0.56, base - 8.6, PAL.wood, 1.4); poly(x, [W * 0.55, base - 10.6, W * 0.6, base - 10, W * 0.59, base - 6.6, W * 0.555, base - 7.4], '#a9afb6');
      x.fillStyle = color; x.fillRect(3, base - H * 0.3 - 1, W * 0.52, 2);
      break;
    }
    case 'miningCamp': {
      yard(p, 2, base - 12, W - 4, 15);
      hall(p, 3, base, W * 0.5, H * 0.3, H * 0.3, { windows: 0, door: 9, sd: 5, thatch: true, seed: 8 });
      // ore cart on rails, a spoil heap and picks
      const cx = W * 0.6;
      line(x, cx - 3, base + 1.4, W - 2, base + 1.4, '#6b665f', 0.8); line(x, cx - 3, base + 3.2, W - 2, base + 3.2, '#6b665f', 0.8);
      planks(x, cx, base - 8, 14, 6.6, '#6a4c2a', 3, true, 2.4); x.strokeStyle = PAL.iron; x.lineWidth = 0.7; x.strokeRect(cx, base - 8, 14, 6.6);
      circ(x, cx + 3, base - 0.6, 2.5, '#2c2622'); circ(x, cx + 3, base - 0.6, 1, '#6b665f'); circ(x, cx + 11, base - 0.6, 2.5, '#2c2622'); circ(x, cx + 11, base - 0.6, 1, '#6b665f');
      for (const [ox, oy, r, c] of [[3.6, -9, 2.6, '#e0b93b'], [8.6, -9.8, 3, '#9b9b96'], [6.4, -11.2, 1.6, '#f6d24a'], [11, -8.6, 2, '#8f9094']] as [number, number, number, string][]) circ(x, cx + ox, base + oy, r, c);
      poly(x, [W - 14, base + 2, W - 9.5, base - 7, W - 5.5, base - 4.4, W - 1.5, base + 2], '#8f9094'); poly(x, [W - 9.5, base - 7, W - 5.5, base - 4.4, W - 8.4, base - 1.4], '#b9babd');
      x.fillStyle = color; x.fillRect(3, base - H * 0.3 - 1, W * 0.5, 2);
      break;
    }
    case 'barracks': {
      yard(p, W * 0.52, base - 34, W * 0.46, 38);
      yard(p, 3, base - 8, W * 0.5, 10, 'rgba(128,100,64,0.4)');
      hall(p, 4, base - 6, W * 0.55, H * 0.32, H * 0.36, { windows: 4, door: 0, seed: 9, shutters: false });
      gable(p, 4 + W * 0.17, base, W * 0.2, H * 0.27, H * 0.13, 12, { door: 9.5, window: false, seed: 10 });
      banner(x, 4 + W * 0.07, base - 6 - H * 0.32 + 5, 4.6, 8.6, color); banner(x, 4 + W * 0.47, base - 6 - H * 0.32 + 5, 4.6, 8.6, color);
      meta.flags.push([11, base - 6 - H * 0.32 - H * 0.36 * (st.roofShape === 'steep' ? 1.3 : st.roofShape === 'pointed' ? 1.2 : turf ? 0.92 : 1) - 1, 1]);
      // weapon rack, shields and a training dummy
      const rx = W * 0.64; line(x, rx, base, rx, base - 12.5, PAL.wood, 1.5); line(x, rx + 15, base, rx + 15, base - 12.5, PAL.wood, 1.5); line(x, rx - 1, base - 10.5, rx + 16, base - 10.5, PAL.wood, 1.4);
      for (let i = 0; i < 3; i++) { const sx = rx + 3 + i * 4.4; line(x, sx, base - 1, sx, base - 17, i === 1 ? PAL.wood : '#cfd4da', 1.2); if (i === 1) poly(x, [sx, base - 20.6, sx - 1.5, base - 17, sx + 1.5, base - 17], '#cfd4da'); else line(x, sx - 1.6, base - 5.4, sx + 1.6, base - 5.4, '#8a6a2c', 1); }
      circ(x, rx + 19.5, base - 4, 3.6, '#e9e4d8'); circ(x, rx + 19.5, base - 4, 2.7, color); circ(x, rx + 19.5, base - 4, 0.9, '#cfd4da');
      const dx = W * 0.8, dy = base - 34; line(x, dx, dy + 15, dx, dy - 4, PAL.wood, 1.7); line(x, dx - 6.5, dy + 1, dx + 6.5, dy + 1, PAL.wood, 1.5); rrect(x, dx - 3.6, dy - 1, 7.2, 9.4, 2, '#c9a85c'); x.fillStyle = 'rgba(0,0,0,0.16)'; x.fillRect(dx + 0.6, dy - 1, 3, 9.4); circ(x, dx, dy - 4.8, 3.1, '#d8b96a'); line(x, dx - 2, dy + 2, dx + 2.6, dy + 6, '#8a6a2c', 0.8);
      break;
    }
    case 'archeryRange': {
      yard(p, W * 0.48, base - 36, W * 0.5, 40);
      hall(p, 4, base, W * 0.46, H * 0.3, H * 0.33, { windows: 1, door: 8.5, doorAt: 0.35, thatch: true, seed: 11 });
      meta.flags.push([9, base - H * 0.64, 1]);
      // straw butts with painted rings, and a rack of bows
      for (const [tx, ty, r] of [[W * 0.68, base - 14, 7.2], [W * 0.87, base - 30, 6.2]] as [number, number, number][]) { line(x, tx - r * 0.7, ty + r + 4.4, tx, ty, PAL.wood, 1.5); line(x, tx + r * 0.7, ty + r + 4.4, tx, ty, PAL.wood, 1.5); ell(x, tx + 1.2, ty + 0.6, r, r, '#b99a52'); circ(x, tx, ty, r, '#dcc88c'); circ(x, tx, ty, r * 0.74, '#f4efe2'); circ(x, tx, ty, r * 0.5, color); circ(x, tx, ty, r * 0.27, '#f4efe2'); circ(x, tx, ty, r * 0.11, '#c8372d'); line(x, tx + 0.6, ty - 0.6, tx + 6.6, ty - 5.4, '#5a3f24', 0.7); line(x, tx + 5.4, ty - 5.4, tx + 7.4, ty - 5, '#e9e2cf', 0.9); }
      const bx = W * 0.53; line(x, bx, base + 1, bx, base - 11, PAL.wood, 1.3); line(x, bx + 9, base + 1, bx + 9, base - 11, PAL.wood, 1.3); line(x, bx - 1, base - 9, bx + 10, base - 9, PAL.wood, 1.2);
      for (let i = 0; i < 2; i++) { x.strokeStyle = '#7b5530'; x.lineWidth = 1.1; x.beginPath(); x.arc(bx + 1 + i * 4.6, base - 5, 5.6, -1.15, 1.15); x.stroke(); line(x, bx + 3.3 + i * 4.6, base - 10.1, bx + 3.3 + i * 4.6, base + 0.1, '#e8e2d2', 0.5); }
      break;
    }
    case 'stable': {
      yard(p, W * 0.5, base - 30, W * 0.48, 34);
      hall(p, 4, base, W * 0.5, H * 0.33, H * 0.32, { windows: 0, door: 0, thatch: true, seed: 13 });
      // open stalls with half doors; a horse looks out of one
      for (let i = 0; i < 2; i++) {
        const sx2 = 7.5 + i * (W * 0.245), sw = W * 0.19, sh = H * 0.27;
        x.fillStyle = '#1d150e'; x.fillRect(sx2, base - sh, sw, sh);
        planks(x, sx2, base - sh * 0.46, sw, sh * 0.46, '#7a5530', 5 + i, true, 2.8); x.strokeStyle = PAL.woodDark; x.lineWidth = 0.8; x.strokeRect(sx2 + 0.4, base - sh * 0.46 + 0.4, sw - 0.8, sh * 0.46 - 0.8); line(x, sx2 + 0.6, base - sh * 0.44, sx2 + sw - 0.6, base - 1, PAL.woodDark, 0.7);
        x.strokeStyle = PAL.beam; x.lineWidth = 1.2; x.strokeRect(sx2 - 0.4, base - sh, sw + 0.8, sh);
        if (i === 0) { poly(x, [sx2 + sw * 0.3, base - sh * 0.46, sx2 + sw * 0.36, base - sh * 0.86, sx2 + sw * 0.62, base - sh * 0.9, sx2 + sw * 0.82, base - sh * 0.66, sx2 + sw * 0.72, base - sh * 0.52, sx2 + sw * 0.6, base - sh * 0.46], '#6f4e35'); line(x, sx2 + sw * 0.4, base - sh * 0.86, sx2 + sw * 0.36, base - sh * 0.98, '#6f4e35', 1.3); circ(x, sx2 + sw * 0.64, base - sh * 0.76, 0.6, '#120d0a'); line(x, sx2 + sw * 0.36, base - sh * 0.84, sx2 + sw * 0.3, base - sh * 0.5, '#3f2c1e', 1.4); }
      }
      fence(x, W * 0.56, base - 26, W - 3, base - 26); fence(x, W * 0.56, base + 1.5, W - 3, base + 1.5);
      for (let i = 0; i <= 3; i++) { const fy = base - 26 + i * 9.2; line(x, W - 3, fy, W - 3, fy - 6, PAL.wood, 1.4); }
      ell(x, W * 0.78, base - 10, 7, 3.4, '#b89a48'); ell(x, W * 0.77, base - 11, 5.6, 2.6, '#d6b858'); // hay
      planks(x, W * 0.61, base - 5, 9, 3.8, '#6a4c2a', 9, true, 3); x.fillStyle = '#4f6f8f'; x.fillRect(W * 0.61 + 1, base - 4.6, 7, 1.4); // trough
      x.fillStyle = color; x.fillRect(4, base - H * 0.33 - 1, W * 0.5, 2);
      break;
    }
    case 'blacksmith': {
      yard(p, W * 0.56, base - 18, W * 0.42, 22);
      hall(p, 4, base, W * 0.56, H * 0.34, H * 0.34, { windows: 1, door: 8, doorAt: 0.34, seed: 15 });
      // a stone forge with a tall chimney, glowing hearth, anvil and quenching trough
      const fx = W * 0.64, fh = H * 0.72;
      masonry(x, fx, base - fh, 12, fh, '#817a73', 17, 4); x.fillStyle = 'rgba(0,0,0,0.22)'; x.fillRect(fx + 8.6, base - fh, 3.4, fh);
      masonry(x, fx - 3, base - 15, 18, 15, '#8a837b', 19, 4); x.fillStyle = '#5f5a55'; x.fillRect(fx - 1.2, base - fh - 2.2, 14.4, 2.8); x.fillStyle = '#2a2623'; x.fillRect(fx + 2, base - fh - 2.8, 8, 1);
      meta.smoke.push([fx + 6, base - fh - 4]);
      x.fillStyle = '#17110e'; x.beginPath(); x.moveTo(fx + 1, base - 2); x.lineTo(fx + 1, base - 9); x.arc(fx + 6, base - 9, 5, Math.PI, 0); x.lineTo(fx + 11, base - 2); x.fill();
      { const gl = x.createRadialGradient(fx + 6, base - 5, 0, fx + 6, base - 5, 7); gl.addColorStop(0, '#fff0a0'); gl.addColorStop(0.35, '#ffb02e'); gl.addColorStop(0.75, 'rgba(255,90,20,0.7)'); gl.addColorStop(1, 'rgba(255,90,20,0)'); x.fillStyle = gl; x.fillRect(fx, base - 13, 13, 12); }
      const ax = W * 0.84; rrect(x, ax, base - 7, 9.6, 3, 0.8, '#3d3d41'); poly(x, [ax + 9.4, base - 7, ax + 13, base - 6, ax + 9.4, base - 4.6], '#3d3d41'); x.fillStyle = '#3d3d41'; x.fillRect(ax + 3, base - 4.4, 3.6, 3.6); x.fillStyle = '#5a4023'; x.fillRect(ax + 1, base - 1, 7.6, 2.4); x.fillStyle = 'rgba(255,255,255,0.3)'; x.fillRect(ax + 0.6, base - 6.8, 8.4, 0.7);
      barrel(x, W * 0.58, base + 2, 2.6, 5.6);
      x.fillStyle = color; x.fillRect(4, base - H * 0.34 - 1, W * 0.56, 2);
      break;
    }
    case 'market': {
      cobbles(g, 3, base - H * 0.66, W - 6, H * 0.7, 21, '#a79e8a');
      // three stalls under striped awnings in the owner's colour
      for (const [sx2, sy2, sw, alt] of [[5, base - H * 0.36, W * 0.4, '#f2ede0'], [W * 0.5, base - H * 0.42, W * 0.43, '#e8c04a'], [W * 0.24, base, W * 0.5, '#f2ede0']] as [number, number, number, string][]) {
        line(x, sx2 + 1, sy2, sx2 + 1, sy2 - 18, PAL.wood, 1.5); line(x, sx2 + sw - 1, sy2, sx2 + sw - 1, sy2 - 18, PAL.wood, 1.5);
        planks(x, sx2, sy2 - 8.4, sw, 6, '#8a6238', Math.round(sx2), true, 3.2); x.fillStyle = 'rgba(0,0,0,0.25)'; x.fillRect(sx2, sy2 - 2.6, sw, 0.8);
        const n = 6;
        for (let i = 0; i < n; i++) poly(x, [sx2 - 2.4 + (i * (sw + 4.8)) / n, sy2 - 14.6, sx2 - 2.4 + ((i + 1) * (sw + 4.8)) / n, sy2 - 14.6, sx2 + 1 + ((i + 1) * (sw - 2)) / n, sy2 - 22.6, sx2 + 1 + (i * (sw - 2)) / n, sy2 - 22.6], i % 2 ? alt : color);
        for (let i = 0; i < n; i++) { x.fillStyle = i % 2 ? shade(alt === '#f2ede0' ? '#d8d2c2' : '#c9a23a', 0) : shade(color, -0.25); x.beginPath(); x.arc(sx2 - 2.4 + ((i + 0.5) * (sw + 4.8)) / n, sy2 - 14.6, (sw + 4.8) / n / 2, 0, Math.PI); x.fill(); }
        x.fillStyle = 'rgba(255,255,255,0.16)'; x.fillRect(sx2 + 1, sy2 - 22.6, sw - 2, 1);
        for (let i = 0; i < 5; i++) circ(x, sx2 + 3.6 + (i * (sw - 7.2)) / 4, sy2 - 9.6, 1.9, ['#c8372d', '#e0b93b', '#7fa84a', '#d98a3a', '#8e5aa8'][i]);
      }
      crate(x, W - 12, base + 2, 5.4); crate(x, W - 17.6, base + 2, 4.4); sack(x, 9, base + 1.6); barrel(x, 16.5, base + 2, 2.5, 5.6);
      break;
    }
    case 'monastery': {
      // a chapel with its gable to the front, a cloister range behind and a bell tower
      yard(p, 4, base - 10, W - 8, 13);
      hall(p, W * 0.34, base - 12, W * 0.36, H * 0.3, H * 0.3, { windows: 2, door: 0, seed: 19, shutters: false });
      const tw = W * 0.22, th = H * 0.96, tx = W * 0.7;
      boxTower(p, tx, base - 4, tw, th, turf ? '#93806a' : '#c6c1b4', { roof: true, slits: 0, seed: 25 });
      { const ty = base - 4 - th; x.fillStyle = '#1d1a17'; x.beginPath(); x.arc(tx + tw / 2, ty + 13, 4, Math.PI, 0); x.fill(); x.fillRect(tx + tw / 2 - 4, ty + 13, 8, 5.4); circ(x, tx + tw / 2, ty + 13.6, 2.2, '#d9b45a'); x.fillStyle = '#b08a34'; x.fillRect(tx + tw / 2 - 2.6, ty + 15.2, 5.2, 1);
        lancet(x, tx + tw / 2, base - 4 - th * 0.42, 3.6, 10);
        const sd = Math.min(5, tw * 0.2), ax = tx + tw / 2 + sd / 2, ay = ty + 0.6 - (13 + tw * 0.42); line(x, ax, ay + 1, ax, ay - 10, '#e3c565', 1.8); line(x, ax - 3.6, ay - 6, ax + 3.6, ay - 6, '#e3c565', 1.8); line(x, ax - 0.4, ay + 1, ax - 0.4, ay - 10, 'rgba(255,255,255,0.4)', 0.5);
        banner(x, tx + tw / 2, base - 4 - th * 0.3, 6, 9, color); }
      const nw = W * 0.4, nx = 6, nh = H * 0.4, nr = H * 0.26;
      gable(p, nx, base, nw, nh, nr, 34, { door: 9.5, window: false, seed: 29 });
      for (const f of [0.2, 0.8]) lancet(x, nx + nw * f, base - nh * 0.2, 4, nh * 0.52);
      { const rx2 = nx + nw / 2, ry2 = base - nh - nr * 0.22; circ(x, rx2, ry2, 4.8, PAL.stoneLight); circ(x, rx2, ry2, 3.7, '#3d5f86'); for (let i = 0; i < 4; i++) line(x, rx2 - Math.cos(i * 0.785) * 3.7, ry2 - Math.sin(i * 0.785) * 3.7, rx2 + Math.cos(i * 0.785) * 3.7, ry2 + Math.sin(i * 0.785) * 3.7, PAL.stoneLight, 0.5); circ(x, rx2, ry2, 1.1, '#e8c04a'); }
      // herb beds
      for (let i = 0; i < 2; i++) { g.fillStyle = '#5a4026'; g.fillRect(W * 0.52 + i * 9, base - 3, 7.5, 5); g.fillStyle = i ? '#6f9440' : '#86a646'; for (let k = 0; k < 6; k++) g.fillRect(W * 0.52 + i * 9 + 0.8 + (k % 3) * 2.2, base - 2.2 + ((k / 3) | 0) * 2.2, 1.5, 1.5); }
      break;
    }
    case 'siegeWorkshop': {
      yard(p, W * 0.48, base - 28, W * 0.5, 32);
      gable(p, 5, base, W * 0.46, H * 0.36, H * 0.24, 40, { door: 0, seed: 27 });
      { const cx = 5 + W * 0.23, dw = W * 0.24, dh = H * 0.28; x.fillStyle = PAL.beam; x.fillRect(cx - dw / 2 - 1, base - dh - 1, dw + 2, dh + 1); planks(x, cx - dw / 2, base - dh, dw, dh, '#6a4726', 33, true, 3); x.fillStyle = PAL.iron; x.fillRect(cx - dw / 2, base - dh * 0.75, dw, 1); x.fillRect(cx - dw / 2, base - dh * 0.28, dw, 1); x.fillRect(cx - 0.4, base - dh, 0.8, dh); x.fillStyle = 'rgba(0,0,0,0.28)'; x.fillRect(cx - dw / 2, base - dh, dw, 2.4); }
      // a half-built engine in the yard: frame, wheels and stacked timber
      const fx = W * 0.62;
      planks(x, fx, base - 7.6, 25, 4.8, '#7d5935', 31, false, 2.4); line(x, fx + 5, base - 7.6, fx + 11.5, base - 23, PAL.woodDark, 2.1); line(x, fx + 18, base - 7.6, fx + 11.5, base - 23, PAL.woodDark, 2.1); line(x, fx + 7.6, base - 14, fx + 15.6, base - 14, PAL.woodDark, 1.3); line(x, fx + 11.5, base - 23, fx + 24, base - 15.4, PAL.woodLight, 2);
      for (const [wx, wy2, r] of [[fx + 4, base - 1.4, 3.8], [fx + 26, base + 0.6, 4.4]] as [number, number, number][]) { circ(x, wx, wy2, r, PAL.woodDark); circ(x, wx, wy2, r - 1.3, PAL.woodLight); for (let i = 0; i < 4; i++) line(x, wx - Math.cos(i * 0.785) * (r - 1), wy2 - Math.sin(i * 0.785) * (r - 1), wx + Math.cos(i * 0.785) * (r - 1), wy2 + Math.sin(i * 0.785) * (r - 1), PAL.woodDark, 0.6); circ(x, wx, wy2, 0.9, PAL.iron); }
      for (let i = 0; i < 3; i++) rrect(x, W * 0.52, base - 0.4 - i * 2.8, 10, 2.5, 0.5, i % 2 ? PAL.woodLight : '#8a6238');
      banner(x, 5 + W * 0.23, base - H * 0.36 - 3, 6, 8, color);
      break;
    }
  }
}
