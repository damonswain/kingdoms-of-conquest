// Shared drawing kit for the procedural art: canvas helpers, colour maths and the materials
// (masonry, timber, roof tiles, thatch, cobbles) that every building is made of.
//
// Conventions used by all sprites:
//  * 32 logical pixels per map tile; sprites are stored at twice that (S) so they stay sharp.
//  * Light comes from the upper left. Faces towards the right are in shade and shadows fall
//    to the right.
//  * Everything is drawn once and cached by the caller, so cost here does not matter per frame.

export type Ctx = CanvasRenderingContext2D;
/** Supersampling: sprites are stored at twice their logical size. */
export const S = 2;

export function canvas(w: number, h: number, scale = S): [HTMLCanvasElement, Ctx] {
  const c = document.createElement('canvas');
  c.width = Math.ceil(w * scale); c.height = Math.ceil(h * scale);
  const x = c.getContext('2d')!;
  x.scale(scale, scale);
  x.lineCap = 'round'; x.lineJoin = 'round';
  return [c, x];
}

/** Lighten (f > 0, towards white) or darken (f < 0, towards black) a #rrggbb colour; returns #rrggbb. */
export function shade(hex: string, f: number): string {
  const n = parseInt(hex.slice(1), 16);
  const ch = (v: number) => Math.max(0, Math.min(255, Math.round(f >= 0 ? v + (255 - v) * f : v * (1 + f))));
  return '#' + ((1 << 24) | (ch(n >> 16) << 16) | (ch((n >> 8) & 255) << 8) | ch(n & 255)).toString(16).slice(1); // #rrggbb, so it can be shaded or mixed again
}
/** Blend two #rrggbb colours; returns #rrggbb so the result can be shaded again. */
export function mix(a: string, b: string, t: number): string {
  const x = parseInt(a.slice(1), 16), y = parseInt(b.slice(1), 16);
  const ch = (s: number) => Math.round(((x >> s) & 255) + (((y >> s) & 255) - ((x >> s) & 255)) * t);
  return '#' + ((1 << 24) | (ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).slice(1);
}
export function line(x: Ctx, x1: number, y1: number, x2: number, y2: number, col: string, w: number) {
  x.strokeStyle = col; x.lineWidth = w; x.beginPath(); x.moveTo(x1, y1); x.lineTo(x2, y2); x.stroke();
}
export function circ(x: Ctx, cx: number, cy: number, r: number, col: string) { x.fillStyle = col; x.beginPath(); x.arc(cx, cy, r, 0, 6.3); x.fill(); }
export function ell(x: Ctx, cx: number, cy: number, rx: number, ry: number, col: string, rot = 0) { x.fillStyle = col; x.beginPath(); x.ellipse(cx, cy, rx, ry, rot, 0, 6.3); x.fill(); }
export function rrect(x: Ctx, px: number, py: number, w: number, h: number, r: number, col: string) { x.fillStyle = col; x.beginPath(); x.roundRect(px, py, w, h, r); x.fill(); }
export function poly(x: Ctx, pts: number[], col: string) { x.fillStyle = col; x.beginPath(); x.moveTo(pts[0], pts[1]); for (let i = 2; i < pts.length; i += 2) x.lineTo(pts[i], pts[i + 1]); x.closePath(); x.fill(); }
export function path(x: Ctx, pts: number[]) { x.beginPath(); x.moveTo(pts[0], pts[1]); for (let i = 2; i < pts.length; i += 2) x.lineTo(pts[i], pts[i + 1]); x.closePath(); }
/** Deterministic 0..1 noise for texture (never Math.random: sprites must look the same every time). */
export const hash = (a: number, b: number) => { let h = (a * 374761393 + b * 668265263) | 0; h = (h ^ (h >>> 13)) * 1274126177; return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };

/** The shared palette. Buildings take wall, roof and trim colours from their civilization on top of these. */
export const PAL = {
  stone: '#a8a59b', stoneLight: '#bdb9ae', stoneDark: '#8b877e', stoneWarm: '#b3aa98',
  wood: '#7a5530', woodLight: '#9a7446', woodDark: '#553a20', beam: '#4a3320',
  thatch: '#c2a557', earth: '#7b6040', tilled: '#7d5b36', cobble: '#9c9483',
  iron: '#3c3f44', glass: '#33414d', lit: '#f6dc8a', moss: '#5f7a3e',
};

// --------------------------------------------------------------------------- stone
/**
 * Coursed masonry: blocks of uneven width, each a slightly different tone with a lit top
 * edge, set in darker mortar. `col` must be #rrggbb.
 */
export function masonry(x: Ctx, px: number, py: number, w: number, h: number, col: string, seed = 1, course = 4.4, bws = 1) {
  if (w <= 0 || h <= 0) return;
  x.save();
  x.beginPath(); x.rect(px, py, w, h); x.clip();
  x.fillStyle = shade(col, -0.3); x.fillRect(px, py, w, h);
  const rows = Math.ceil(h / course);
  for (let r = 0; r < rows; r++) {
    const y = py + r * course;
    let bx = px - hash(seed + r * 3, 11) * 6 * bws;
    for (let c = 0; bx < px + w; c++) {
      const bw = (5 + hash(seed * 7 + r * 13, c) * 5.5) * bws;
      const t = hash(seed + r * 31, c * 17 + 5);
      x.fillStyle = shade(col, (t - 0.5) * 0.22 + (t > 0.93 ? -0.1 : 0));
      x.fillRect(bx + 0.3, y + 0.3, bw - 0.6, course - 0.6);
      x.fillStyle = 'rgba(255,255,255,0.14)'; x.fillRect(bx + 0.3, y + 0.3, bw - 0.6, 0.6);
      bx += bw;
    }
  }
  x.restore();
}
/** Light across a round tower: bright on the left, deep shade on the right. */
export function cylinder(x: Ctx, px: number, py: number, w: number, h: number, strength = 1) {
  const g = x.createLinearGradient(px, 0, px + w, 0);
  g.addColorStop(0, `rgba(255,255,255,${0.1 * strength})`); g.addColorStop(0.22, `rgba(255,255,255,${0.14 * strength})`);
  g.addColorStop(0.48, 'rgba(0,0,0,0)'); g.addColorStop(0.8, `rgba(0,0,0,${0.24 * strength})`); g.addColorStop(1, `rgba(0,0,0,${0.46 * strength})`);
  x.fillStyle = g; x.fillRect(px, py, w, h);
}
/** Darkening where a wall meets the ground, with a little moss in the damp. */
export function footing(x: Ctx, px: number, by: number, w: number, seed = 1, moss = true) {
  const g = x.createLinearGradient(0, by - 7, 0, by);
  g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(20,16,10,0.34)');
  x.fillStyle = g; x.fillRect(px, by - 7, w, 7);
  if (!moss) return;
  for (let i = 0; i < w / 5; i++) if (hash(seed + i, 91) > 0.55) { x.fillStyle = 'rgba(86,112,56,0.5)'; x.fillRect(px + hash(seed, i + 3) * (w - 3), by - 1.2 - hash(i, seed) * 3.2, 1.6 + hash(i, 4) * 2.4, 1.2); }
}
/** Battlements: merlons along a line starting at (px, py), rising `mh`. */
export function merlons(x: Ctx, px: number, py: number, w: number, col: string, n = 0, mh = 4.6) {
  const cw = n ? w / (n * 2 - 1) : 4.6;
  for (let i = 0; i * cw < w - 0.5; i += 2) {
    const mw = Math.min(cw, w - i * cw);
    x.fillStyle = col; x.fillRect(px + i * cw, py - mh, mw, mh + 0.2);
    x.fillStyle = 'rgba(255,255,255,0.2)'; x.fillRect(px + i * cw, py - mh, mw, 0.8);
    x.fillStyle = 'rgba(0,0,0,0.2)'; x.fillRect(px + i * cw + mw - 0.7, py - mh, 0.7, mh);
  }
}
/** A narrow arrow loop. */
export function slit(x: Ctx, cx: number, cy: number, h = 6.5, cross = false) {
  x.fillStyle = '#17191d'; x.fillRect(cx - 0.8, cy - h / 2, 1.6, h);
  if (cross) x.fillRect(cx - 2, cy - 0.7, 4, 1.4);
  x.fillStyle = 'rgba(255,255,255,0.16)'; x.fillRect(cx + 0.8, cy - h / 2, 0.5, h);
}
/** Paving for yards and courtyards (drawn on the ground layer). */
export function cobbles(x: Ctx, px: number, py: number, w: number, h: number, seed = 1, col = PAL.cobble) {
  x.save();
  x.beginPath(); x.roundRect(px, py, w, h, 4); x.clip();
  x.fillStyle = shade(col, -0.24); x.fillRect(px, py, w, h);
  for (let yy = py, r = 0; yy < py + h; yy += 3.6, r++) for (let xx = px - (r % 2) * 2.2, c = 0; xx < px + w; xx += 4.4, c++) {
    const t = hash(seed + r * 7, c * 3 + 1);
    x.fillStyle = shade(col, (t - 0.5) * 0.26);
    x.beginPath(); x.roundRect(xx + 0.4, yy + 0.4, 3.6, 2.8, 1.1); x.fill();
  }
  x.restore();
}

// --------------------------------------------------------------------------- timber
/** Boards: vertical by default, with grain, tone differences and the odd knot. */
export function planks(x: Ctx, px: number, py: number, w: number, h: number, col: string, seed = 1, vertical = true, bw = 3.4) {
  if (w <= 0 || h <= 0) return;
  x.save();
  x.beginPath(); x.rect(px, py, w, h); x.clip();
  const n = Math.ceil((vertical ? w : h) / bw);
  for (let i = 0; i < n; i++) {
    const t = hash(seed + i, 77);
    x.fillStyle = shade(col, (t - 0.5) * 0.26);
    if (vertical) x.fillRect(px + i * bw, py, bw, h); else x.fillRect(px, py + i * bw, w, bw);
    x.fillStyle = 'rgba(0,0,0,0.28)';
    if (vertical) x.fillRect(px + (i + 1) * bw - 0.5, py, 0.5, h); else x.fillRect(px, py + (i + 1) * bw - 0.5, w, 0.5);
    x.fillStyle = 'rgba(255,255,255,0.1)';
    if (vertical) x.fillRect(px + i * bw, py, 0.5, h); else x.fillRect(px, py + i * bw, w, 0.5);
    if (t > 0.8) { x.fillStyle = 'rgba(40,24,10,0.45)'; if (vertical) x.fillRect(px + i * bw + bw * 0.3, py + hash(i, seed) * (h - 2), bw * 0.4, 1.3); else x.fillRect(px + hash(i, seed) * (w - 2), py + i * bw + bw * 0.3, 1.3, bw * 0.4); }
  }
  x.restore();
}
/** A squared timber with a highlight along its upper edge. */
export function beam(x: Ctx, x1: number, y1: number, x2: number, y2: number, col: string, w = 1.6) {
  line(x, x1, y1, x2, y2, col, w);
  x.save(); x.globalAlpha = 0.22; line(x, x1 - 0.3, y1 - 0.3, x2 - 0.3, y2 - 0.3, '#ffffff', 0.5); x.restore();
}

// --------------------------------------------------------------------------- roofs
/**
 * Fill a roof slope with courses of tiles. `clip` traces the slope; (px, py, w, h) is its
 * bounding box; `skew` shifts each course sideways so the tiles follow a leaning slope.
 * kind: tile (clay or slate courses), thatch (straw) or turf (grass with tufts).
 */
export function roofing(x: Ctx, clip: () => void, px: number, py: number, w: number, h: number, col: string, seed = 1, kind: 'tile' | 'thatch' | 'turf' = 'tile', skew = 0, lit = 0) {
  x.save();
  clip(); x.clip();
  x.fillStyle = shade(col, -0.25 + lit); x.fillRect(px - 2, py - 2, w + 4, h + 4);
  if (kind === 'tile') {
    const rh = 3.1, tw = 3.5, rows = Math.ceil(h / rh) + 1;
    for (let r = 0; r < rows; r++) {
      const y = py + h - (r + 1) * rh, off = (r % 2) * (tw / 2) + skew * r;
      for (let c = -2; c * tw < w + 8; c++) {
        const t = hash(seed + r * 19, c + 40);
        x.fillStyle = shade(col, (t - 0.5) * 0.3 + lit + (t > 0.9 ? -0.14 : 0));
        x.beginPath(); x.roundRect(px + c * tw + off + 0.25, y + 0.2, tw - 0.5, rh + 0.6, [0.3, 0.3, 1.3, 1.3]); x.fill();
      }
      x.fillStyle = 'rgba(0,0,0,0.26)'; x.fillRect(px - 2, y + rh - 0.1, w + 12, 0.7);
      x.fillStyle = 'rgba(255,255,255,0.1)'; x.fillRect(px - 2, y + 0.2, w + 12, 0.5);
    }
  } else if (kind === 'thatch') {
    x.fillStyle = shade(col, lit); x.fillRect(px - 2, py - 2, w + 4, h + 4);
    for (let i = 0; i < w * h * 0.5; i++) {
      const sx = px + hash(seed + i, 3) * w, sy = py + hash(i, seed + 5) * h, t = hash(i, 9);
      x.strokeStyle = t > 0.5 ? 'rgba(255,240,180,0.3)' : 'rgba(70,50,20,0.32)'; x.lineWidth = 0.5;
      x.beginPath(); x.moveTo(sx, sy); x.lineTo(sx + skew * 2 + (t - 0.5), sy + 3.2); x.stroke();
    }
    for (let r = 1; r * 6 < h; r++) { x.fillStyle = 'rgba(60,40,15,0.3)'; x.fillRect(px - 2, py + h - r * 6, w + 4, 0.9); }
  } else {
    x.fillStyle = shade(col, lit); x.fillRect(px - 2, py - 2, w + 4, h + 4);
    for (let i = 0; i < w * h * 0.22; i++) {
      const sx = px + hash(seed + i, 13) * w, sy = py + hash(i, seed + 15) * h, t = hash(i, 19);
      x.fillStyle = t > 0.6 ? 'rgba(150,190,90,0.5)' : t > 0.25 ? 'rgba(40,70,28,0.4)' : 'rgba(120,96,60,0.35)';
      x.fillRect(sx, sy, 1.3, 1.8);
    }
  }
  // the slope catches more light towards the ridge
  const g = x.createLinearGradient(0, py, 0, py + h);
  g.addColorStop(0, 'rgba(255,255,255,0.1)'); g.addColorStop(1, 'rgba(0,0,0,0.12)');
  x.fillStyle = g; x.fillRect(px - 2, py - 2, w + 12, h + 4);
  x.restore();
}

// --------------------------------------------------------------------------- openings
export function door(x: Ctx, cx: number, by: number, w: number, h: number, arched = true, stoneFrame = false) {
  const trace = (ww: number, hh: number) => {
    x.beginPath();
    if (arched) { x.moveTo(cx - ww / 2, by); x.lineTo(cx - ww / 2, by - hh + ww / 2); x.arc(cx, by - hh + ww / 2, ww / 2, Math.PI, 0); x.lineTo(cx + ww / 2, by); } else x.rect(cx - ww / 2, by - hh, ww, hh);
    x.closePath();
  };
  if (stoneFrame) { x.fillStyle = PAL.stoneLight; trace(w + 3, h + 1.6); x.fill(); x.strokeStyle = 'rgba(0,0,0,0.25)'; x.lineWidth = 0.5; x.stroke(); }
  else { x.fillStyle = PAL.beam; trace(w + 1.8, h + 1); x.fill(); }
  x.save(); trace(w, h); x.clip();
  planks(x, cx - w / 2, by - h, w, h, '#6a4726', Math.round(cx * 3 + w), true, Math.max(2, w / 4));
  x.fillStyle = 'rgba(0,0,0,0.28)'; x.fillRect(cx - w / 2, by - h, w, 2.2); // shade under the lintel
  x.fillStyle = PAL.iron; x.fillRect(cx - w / 2, by - h * 0.72, w, 0.9); x.fillRect(cx - w / 2, by - h * 0.28, w, 0.9); // iron straps
  x.restore();
  circ(x, cx + w * 0.24, by - h * 0.45, 0.75, '#d0aa4e');
  x.fillStyle = 'rgba(0,0,0,0.22)'; x.fillRect(cx - w / 2 - 1, by - 0.2, w + 2, 1); // doorstep
}
/** A leaded window with a frame, optional shutters in the trim colour, and a sill. */
export function windowAt(x: Ctx, px: number, py: number, w = 5, h = 6, lit = true, shutters = '') {
  if (shutters) { x.fillStyle = shutters; x.fillRect(px - 2.6, py - 0.3, 2, h + 0.6); x.fillRect(px + w + 0.6, py - 0.3, 2, h + 0.6); x.fillStyle = 'rgba(0,0,0,0.25)'; x.fillRect(px - 2.6, py + h * 0.5, 2, 0.5); x.fillRect(px + w + 0.6, py + h * 0.5, 2, 0.5); }
  rrect(x, px - 0.8, py - 0.8, w + 1.6, h + 1.6, 0.8, PAL.beam);
  if (lit) { const g = x.createLinearGradient(0, py, 0, py + h); g.addColorStop(0, '#ffe9a6'); g.addColorStop(1, '#e8b85a'); x.fillStyle = g; } else x.fillStyle = PAL.glass;
  x.fillRect(px, py, w, h);
  x.fillStyle = PAL.beam; x.fillRect(px + w / 2 - 0.3, py, 0.6, h); x.fillRect(px, py + h / 2 - 0.3, w, 0.6);
  if (!lit) { x.fillStyle = 'rgba(255,255,255,0.22)'; x.fillRect(px + 0.4, py + 0.4, w * 0.35, h * 0.3); }
  x.fillStyle = shade(PAL.stoneLight, 0); x.fillRect(px - 1.4, py + h + 0.6, w + 2.8, 1);
}
/** A tall window with a pointed head, for chapels and keeps. */
export function lancet(x: Ctx, cx: number, by: number, w: number, h: number, glass = '#3d5f86') {
  const trace = (ww: number, hh: number) => { x.beginPath(); x.moveTo(cx - ww / 2, by); x.lineTo(cx - ww / 2, by - hh + ww * 0.7); x.quadraticCurveTo(cx - ww / 2, by - hh + ww * 0.1, cx, by - hh); x.quadraticCurveTo(cx + ww / 2, by - hh + ww * 0.1, cx + ww / 2, by - hh + ww * 0.7); x.lineTo(cx + ww / 2, by); x.closePath(); };
  x.fillStyle = PAL.stoneLight; trace(w + 1.8, h + 1.2); x.fill();
  x.fillStyle = glass; trace(w, h); x.fill();
  x.fillStyle = 'rgba(255,255,255,0.3)'; x.fillRect(cx - w / 2 + 0.4, by - h * 0.62, w * 0.3, h * 0.3);
  x.fillStyle = 'rgba(20,20,30,0.6)'; x.fillRect(cx - 0.25, by - h + 1, 0.5, h - 1);
}

// --------------------------------------------------------------------------- props
export function crate(x: Ctx, cx: number, cy: number, s = 5) {
  rrect(x, cx, cy - s, s, s, 0.5, PAL.woodLight);
  x.strokeStyle = PAL.woodDark; x.lineWidth = 0.6; x.strokeRect(cx + 0.4, cy - s + 0.4, s - 0.8, s - 0.8);
  line(x, cx + 0.6, cy - s + 0.6, cx + s - 0.6, cy - 0.6, PAL.woodDark, 0.6);
  x.fillStyle = 'rgba(255,255,255,0.18)'; x.fillRect(cx + 0.4, cy - s + 0.4, s - 0.8, 0.6);
}
export function barrel(x: Ctx, cx: number, by: number, r = 2.6, h = 6) {
  rrect(x, cx - r, by - h, r * 2, h, 1.2, '#7c5a36');
  x.fillStyle = 'rgba(0,0,0,0.25)'; x.fillRect(cx + r * 0.3, by - h, r * 0.7, h);
  x.fillStyle = PAL.iron; x.fillRect(cx - r, by - h * 0.75, r * 2, 0.8); x.fillRect(cx - r, by - h * 0.3, r * 2, 0.8);
  ell(x, cx, by - h, r, r * 0.42, '#96703f');
}
export function sack(x: Ctx, cx: number, by: number, col = '#d5c9a8') {
  rrect(x, cx - 3, by - 5.6, 6, 5.8, 2.4, col); x.fillStyle = 'rgba(0,0,0,0.16)'; x.fillRect(cx + 0.6, by - 5, 2.2, 5);
  line(x, cx - 1.4, by - 5.8, cx + 1.4, by - 5.8, PAL.wood, 0.9);
}
export function fence(x: Ctx, x0: number, y0: number, x1: number, y1: number) {
  const n = Math.max(2, Math.round(Math.hypot(x1 - x0, y1 - y0) / 6));
  line(x, x0, y0 - 4.6, x1, y1 - 4.6, PAL.woodLight, 1.1); line(x, x0, y0 - 2.2, x1, y1 - 2.2, PAL.woodLight, 1.1);
  for (let i = 0; i <= n; i++) { const fx = x0 + ((x1 - x0) * i) / n, fy = y0 + ((y1 - y0) * i) / n; line(x, fx, fy, fx, fy - 6.2, PAL.wood, 1.5); x.fillStyle = 'rgba(255,255,255,0.2)'; x.fillRect(fx - 0.7, fy - 6.6, 0.6, 5); }
}
/** A hanging banner in the owner's colour with a swallow-tail and a pale device. */
export function banner(x: Ctx, cx: number, top: number, w: number, h: number, col: string) {
  x.fillStyle = 'rgba(0,0,0,0.2)'; x.fillRect(cx - w / 2 + 0.8, top + 0.8, w, h - 2);
  poly(x, [cx - w / 2, top, cx + w / 2, top, cx + w / 2, top + h, cx, top + h - w * 0.45, cx - w / 2, top + h], col);
  x.fillStyle = 'rgba(255,255,255,0.75)'; x.fillRect(cx - w * 0.14, top + h * 0.18, w * 0.28, h * 0.4); x.fillRect(cx - w * 0.3, top + h * 0.3, w * 0.6, h * 0.12);
  x.fillStyle = 'rgba(0,0,0,0.2)'; x.fillRect(cx + w * 0.2, top, w * 0.3, h * 0.8);
  x.fillStyle = PAL.woodDark; x.fillRect(cx - w / 2 - 0.8, top - 0.8, w + 1.6, 1.1);
}
