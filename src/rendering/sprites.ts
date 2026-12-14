// Original procedural sprites, drawn once with Canvas primitives and cached.
//
// Units live in atlases: one canvas per (type, colour, rank, tool) holding every animation
// frame for both facings, so a whole army draws from a handful of textures. Soldiers keep
// their faction colour (tunic, shield, caparison) at every rank; veterans add bronze,
// silver or gold helmets, pauldrons, weapon metal, trim, capes and plumes on top.
import { UNITS } from '../config/units';
import { BUILDINGS } from '../config/buildings';
import { CIVS, type CivCfg } from '../config/civilizations';
import { RANK_COLORS } from '../config/veterans';

type Ctx = CanvasRenderingContext2D;
const S = 2; // supersampling: sprites are stored at twice their logical size

const cache = new Map<string, HTMLCanvasElement>();
function canvas(w: number, h: number): [HTMLCanvasElement, Ctx] {
  const c = document.createElement('canvas');
  c.width = Math.ceil(w * S); c.height = Math.ceil(h * S);
  const x = c.getContext('2d')!;
  x.scale(S, S);
  x.lineCap = 'round'; x.lineJoin = 'round';
  return [c, x];
}

export function shade(hex: string, f: number): string {
  const n = parseInt(hex.slice(1), 16);
  const ch = (v: number) => Math.max(0, Math.min(255, Math.round(f >= 0 ? v + (255 - v) * f : v * (1 + f))));
  return `rgb(${ch(n >> 16)},${ch((n >> 8) & 255)},${ch(n & 255)})`;
}
function line(x: Ctx, x1: number, y1: number, x2: number, y2: number, col: string, w: number) {
  x.strokeStyle = col; x.lineWidth = w; x.beginPath(); x.moveTo(x1, y1); x.lineTo(x2, y2); x.stroke();
}
function circ(x: Ctx, cx: number, cy: number, r: number, col: string) { x.fillStyle = col; x.beginPath(); x.arc(cx, cy, r, 0, 6.3); x.fill(); }
function ell(x: Ctx, cx: number, cy: number, rx: number, ry: number, col: string, rot = 0) { x.fillStyle = col; x.beginPath(); x.ellipse(cx, cy, rx, ry, rot, 0, 6.3); x.fill(); }
function rrect(x: Ctx, px: number, py: number, w: number, h: number, r: number, col: string) { x.fillStyle = col; x.beginPath(); x.roundRect(px, py, w, h, r); x.fill(); }
function poly(x: Ctx, pts: number[], col: string) { x.fillStyle = col; x.beginPath(); x.moveTo(pts[0], pts[1]); for (let i = 2; i < pts.length; i += 2) x.lineTo(pts[i], pts[i + 1]); x.closePath(); x.fill(); }
const hash = (a: number, b: number) => { let h = (a * 374761393 + b * 668265263) | 0; h = (h ^ (h >>> 13)) * 1274126177; return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };

// =====================================================================================
// Units
// =====================================================================================
export const UCELL = 46; // logical size of one atlas cell
export const UFEET = { x: 23, y: 39 }; // where the unit stands inside a cell
/** Frames: 0 idle · 1-4 walk · 5 wind-up · 6 strike · 7 recover · 8 fallen. */
export const UFRAMES = 9;

interface Look {
  mount?: 'light' | 'war' | 'royal' | 'scout'; robe?: boolean; big?: boolean;
  weapon: 'sword' | 'long' | 'spear' | 'pike' | 'bow' | 'longbow' | 'crossbow' | 'axe' | 'greataxe' | 'staff' | 'lance' | 'none';
  shield?: 'kite' | 'round' | 'heater';
  armor: 'cloth' | 'leather' | 'mail' | 'plate';
  helm: 'none' | 'hat' | 'cap' | 'kettle' | 'nasal' | 'great' | 'horned' | 'hood' | 'coif';
  quiver?: boolean; fur?: boolean;
}
const LOOKS: Record<string, Look> = {
  villager: { weapon: 'none', armor: 'cloth', helm: 'hat' },
  scout: { mount: 'scout', weapon: 'none', armor: 'cloth', helm: 'hood' },
  militia: { weapon: 'axe', armor: 'leather', helm: 'cap' },
  swordsman: { weapon: 'sword', shield: 'kite', armor: 'mail', helm: 'nasal' },
  heavySwordsman: { weapon: 'long', shield: 'heater', armor: 'plate', helm: 'great', big: true },
  spearman: { weapon: 'spear', shield: 'round', armor: 'leather', helm: 'kettle' },
  pikeman: { weapon: 'pike', armor: 'mail', helm: 'kettle' },
  archer: { weapon: 'bow', armor: 'cloth', helm: 'hood', quiver: true },
  crossbowman: { weapon: 'crossbow', armor: 'mail', helm: 'coif', quiver: true },
  lightCavalry: { mount: 'light', weapon: 'spear', armor: 'leather', helm: 'cap' },
  knight: { mount: 'war', weapon: 'lance', shield: 'heater', armor: 'plate', helm: 'great' },
  monk: { robe: true, weapon: 'staff', armor: 'cloth', helm: 'none' },
  longbowman: { weapon: 'longbow', armor: 'leather', helm: 'hood', quiver: true },
  royalKnight: { mount: 'royal', weapon: 'lance', shield: 'heater', armor: 'plate', helm: 'great' },
  imperialSwordsman: { weapon: 'long', shield: 'heater', armor: 'plate', helm: 'great', big: true },
  berserker: { weapon: 'greataxe', armor: 'leather', helm: 'horned', big: true, fur: true },
};
const ARMOR_COL = { cloth: '', leather: '#7d5c3a', mail: '#8f959c', plate: '#b9bfc7' };
const SKIN = '#e2b48c', WOOD = '#6b4a2b', BOOT = '#3a2e24';

interface Pose { leg: number; act: number; bob: number }
function poseOf(frame: number): Pose {
  if (frame >= 1 && frame <= 4) { const s = [1, 0.35, -1, -0.35][frame - 1]; return { leg: s, act: 0, bob: frame % 2 ? 0 : -0.7 }; }
  if (frame >= 5 && frame <= 7) return { leg: 0.25, act: frame - 4, bob: frame === 6 ? 0.6 : 0 };
  return { leg: 0, act: 0, bob: 0 };
}

/** Weapons and tools, held in the hand at (hx, hy). act: 0 carry · 1 wind-up · 2 strike · 3 recover. */
function weapon(x: Ctx, kind: string, hx: number, hy: number, act: number, metal: string) {
  const bar = (ang: number, len: number, col: string, w: number, back = 0) => { const c = Math.cos(ang), s = Math.sin(ang); line(x, hx - c * back, hy - s * back, hx + c * len, hy + s * len, col, w); return [hx + c * len, hy + s * len]; };
  switch (kind) {
    case 'sword': case 'long': {
      const len = kind === 'long' ? 14 : 11;
      const a = [-1.25, -2.35, -0.15, -0.6][act];
      bar(a, len, metal, 2);
      bar(a, len * 0.55, 'rgba(255,255,255,0.35)', 0.7);
      const c = Math.cos(a + 1.57), s = Math.sin(a + 1.57);
      line(x, hx - c * 2.4, hy - s * 2.4, hx + c * 2.4, hy + s * 2.4, '#5a4326', 1.7);
      circ(x, hx - Math.cos(a) * 1.6, hy - Math.sin(a) * 1.6, 1, '#c9a24a');
      break;
    }
    case 'axe': case 'greataxe': case 'hatchet': case 'pick': case 'hoe': case 'hammer': {
      const len = kind === 'greataxe' ? 13 : 9.5;
      const a = [-1.35, -2.5, -0.2, -0.75][act];
      const [tx, ty] = bar(a, len, WOOD, kind === 'greataxe' ? 1.9 : 1.6, 2);
      const c = Math.cos(a), s = Math.sin(a), nx = -s, ny = c;
      if (kind === 'pick') { line(x, tx - nx * 4.5 - c, ty - ny * 4.5 - s, tx + nx * 4.5 - c, ty + ny * 4.5 - s, '#8d9299', 1.9); }
      else if (kind === 'hoe') { line(x, tx, ty, tx + nx * 4, ty + ny * 4, '#8d9299', 2); }
      else if (kind === 'hammer') { rrect(x, tx - 2.6, ty - 2.2, 5.2, 4.4, 1, '#7d7f84'); }
      else {
        const k = kind === 'greataxe' ? 1.5 : 1;
        poly(x, [tx - c * 2.4 * k, ty - s * 2.4 * k, tx + nx * 5 * k - c * 3.6 * k, ty + ny * 5 * k - s * 3.6 * k, tx + nx * 5.6 * k + c * 1.6 * k, ty + ny * 5.6 * k + s * 1.6 * k, tx + c * 1.2 * k, ty + s * 1.2 * k], kind === 'hatchet' ? '#9aa0a7' : metal);
        if (kind === 'greataxe') poly(x, [tx - c * 2.4, ty - s * 2.4, tx - nx * 6 - c * 4.4, ty - ny * 6 - s * 4.4, tx - nx * 6.6 + c * 2, ty - ny * 6.6 + s * 2, tx + c * 1.2, ty + s * 1.2], metal);
      }
      break;
    }
    case 'spear': case 'pike': case 'lance': case 'huntspear': {
      const len = kind === 'pike' ? 22 : kind === 'lance' ? 19 : 15;
      let a = -1.52, back = len * 0.42, ox = 0;
      if (kind === 'lance') { a = act === 0 ? -0.75 : -0.08; back = 7; }
      else if (act === 1) { a = -0.12; back = len * 0.62; ox = -2; } else if (act === 2) { a = -0.06; back = len * 0.3; ox = 3.5; } else if (act === 3) { a = -0.3; back = len * 0.45; }
      const c = Math.cos(a), s = Math.sin(a), bx = hx + ox;
      line(x, bx - c * back, hy - s * back, bx + c * (len - back), hy + s * (len - back), kind === 'lance' ? '#8a6238' : WOOD, kind === 'lance' ? 1.9 : 1.5);
      const tx = bx + c * (len - back), ty = hy + s * (len - back), nx = -s, ny = c;
      poly(x, [tx + c * 4, ty + s * 4, tx + nx * 1.5, ty + ny * 1.5, tx - nx * 1.5, ty - ny * 1.5], metal);
      if (kind === 'lance') poly(x, [tx - c * 2, ty - s * 2, tx - c * 8 + nx * 4, ty - s * 8 + ny * 4, tx - c * 7, ty - s * 7], 'rgba(255,255,255,0.85)');
      break;
    }
    case 'bow': case 'longbow': {
      const r = kind === 'longbow' ? 9.5 : 7;
      const up = act === 0 ? 0 : -2.5, fx = hx + (act === 0 ? -1 : 2.5), fy = hy + up;
      x.strokeStyle = kind === 'longbow' ? '#8a6238' : WOOD; x.lineWidth = 1.6; x.beginPath(); x.arc(fx - r * 0.7, fy, r, -1.15, 1.15); x.stroke();
      const sx = fx - r * 0.7 + Math.cos(1.15) * r, sy = Math.sin(1.15) * r;
      if (act === 1) { line(x, sx, fy - sy, fx - 6.5, fy, '#e8e2d2', 0.6); line(x, sx, fy + sy, fx - 6.5, fy, '#e8e2d2', 0.6); line(x, fx - 6.5, fy, fx + r * 0.45, fy, '#d8c9a8', 0.9); poly(x, [fx + r * 0.45 + 2, fy, fx + r * 0.45, fy - 1.2, fx + r * 0.45, fy + 1.2], metal); }
      else line(x, sx, fy - sy, sx, fy + sy, '#e8e2d2', 0.6);
      break;
    }
    case 'crossbow': {
      const lvl = act === 0 ? 0.5 : 0, c = Math.cos(lvl), s = Math.sin(lvl);
      line(x, hx - c * 3, hy - s * 3, hx + c * 8, hy + s * 8, WOOD, 2.1);
      line(x, hx + c * 6 - s * 5.5, hy + s * 6 + c * 5.5, hx + c * 6 + s * 5.5, hy + s * 6 - c * 5.5, metal, 1.5);
      if (act === 1) line(x, hx + c * 1, hy + s * 1, hx + c * 8.5, hy + s * 8.5, '#d8c9a8', 0.9);
      break;
    }
    case 'staff': {
      const lift = act === 1 || act === 2 ? -3 : 0;
      line(x, hx, hy + 12 + lift, hx, hy - 13 + lift, WOOD, 1.5);
      line(x, hx - 2.4, hy - 10 + lift, hx + 2.4, hy - 10 + lift, '#d9c36a', 1.4); line(x, hx, hy - 14 + lift, hx, hy - 6.5 + lift, '#d9c36a', 1.4);
      if (act === 2) { const g = x.createRadialGradient(hx, hy - 10 + lift, 0, hx, hy - 10 + lift, 8); g.addColorStop(0, 'rgba(180,255,170,0.9)'); g.addColorStop(1, 'rgba(180,255,170,0)'); x.fillStyle = g; x.beginPath(); x.arc(hx, hy - 10 + lift, 8, 0, 6.3); x.fill(); }
      break;
    }
    case 'basket': rrect(x, hx - 3, hy + (act === 2 ? 3 : 0), 6.5, 4.5, 1.5, '#b08a57'); line(x, hx - 2.5, hy + (act === 2 ? 4.2 : 1.2), hx + 3, hy + (act === 2 ? 4.2 : 1.2), '#8a6238', 0.7); break;
  }
}

function drawHorse(x: Ctx, kind: string, color: string, rank: number, rc: string, pose: Pose, down: boolean) {
  const hc = kind === 'scout' ? '#9a7850' : kind === 'royal' ? '#ece6d8' : kind === 'war' ? '#3f3632' : '#6f4e35';
  const dk = shade(hc, -0.32), mane = kind === 'royal' ? '#cfc6b2' : shade(hc, -0.45);
  const by = down ? -5 : -13;
  if (!down) {
    // legs: a rolling gallop built from the walk cycle
    const s = pose.leg;
    const leg = (lx: number, sw: number, far: boolean) => { const kx = lx + sw * 2.2, ky = -6.5; line(x, lx, -10.5, kx, ky, far ? dk : hc, 2.1); line(x, kx, ky, kx + sw * 2.8 - 0.6, 0, far ? dk : hc, 1.8); line(x, kx + sw * 2.8 - 1.3, 0, kx + sw * 2.8 + 0.6, 0, '#2a211c', 1.6); };
    leg(-6.5, -s, true); leg(6.5, s, true); leg(-8.2, s, false); leg(8.2, -s, false);
  }
  ell(x, 0, by, 11.5, 5.4, hc);
  ell(x, -6, by - 1.6, 5.5, 4.4, hc);
  // neck and head
  poly(x, [6.5, by - 4, 11, by - 12.5, 14.6, by - 11.4, 13, by - 3, 9, by + 1.5], hc);
  poly(x, [10.6, by - 13, 16.8, by - 11.4, 18.2, by - 7.6, 15.4, by - 6.6, 12.6, by - 8.4], hc);
  line(x, 11.2, by - 13.2, 10.4, by - 15.4, hc, 1.6);
  circ(x, 15.3, by - 10, 0.65, '#16110d');
  line(x, 7.4, by - 5.5, 11.2, by - 12.6, mane, 1.9);
  // tail
  line(x, -11.4, by - 1.5, -15 - pose.leg * 1.2, by + 5.5, mane, 2.1);
  if (kind === 'war' || kind === 'royal') {
    // caparison in the faction colour, trimmed for higher ranks
    x.fillStyle = color; x.beginPath(); x.moveTo(-10.5, by - 3.6); x.lineTo(7.5, by - 3.6); x.lineTo(8.4, by + 5.2); x.lineTo(4, by + 6.8); x.lineTo(-1, by + 5.2); x.lineTo(-6, by + 6.8); x.lineTo(-11.4, by + 5.2); x.closePath(); x.fill();
    x.fillStyle = shade(color, -0.3); x.fillRect(-10.5, by + 1.6, 18.4, 1);
    if (kind === 'royal') { x.fillStyle = '#f3e7b8'; x.fillRect(-10.5, by - 3.6, 18, 1.1); poly(x, [10.8, by - 12.6, 14.8, by - 11.4, 13.2, by - 5.6, 9.6, by - 2.4], color); }
    if (rank >= 2) { x.fillStyle = rc; x.fillRect(-10.5, by - 3.6, 18, 1.2); }
  } else { rrect(x, -4.4, by - 5, 8.4, 5.2, 1.4, kind === 'scout' ? '#6a4d33' : color); }
  line(x, 13.2, by - 9.4, 3.5, by - 6, '#2a211c', 0.7); // reins
}

function drawMan(x: Ctx, type: string, color: string, rank: number, frame: number, tool: string) {
  const L = LOOKS[type] ?? LOOKS.militia;
  const rc = rank > 0 ? RANK_COLORS[rank] : '';
  const metal = rank > 0 ? shade(rc, 0.12) : '#cfd4da';
  const dark = shade(color, -0.36);
  const pose = poseOf(frame);
  const down = frame === 8;
  const k = L.big ? 1.1 : 1;
  const mounted = !!L.mount;
  // the fallen lie on their backs, head towards the way they were facing
  if (down && !mounted) { x.translate(-11, -2.5); x.rotate(1.45); }
  if (mounted) drawHorse(x, L.mount!, color, rank, rc, pose, down);
  if (down && mounted) { x.translate(-17, 11.5); x.rotate(1.45); }
  const by = (mounted ? -15 : 0) + pose.bob; // hips
  const ac = ARMOR_COL[L.armor];
  const act = pose.act;
  const hipY = by - 10 * k, shY = by - 20.5 * k;
  const lean = act === 1 ? -1 : act === 2 ? 1.6 : 0;
  // cape for silver and gold veterans
  if (rank >= 2 && !L.robe) { x.fillStyle = rank === 3 ? shade(color, -0.12) : dark; x.beginPath(); x.moveTo(-3.6 + lean, shY + 1); x.quadraticCurveTo(-8.5 - pose.leg, hipY - 2, -6.5 - pose.leg * 1.5, by - 3); x.lineTo(-1.5, hipY + 1); x.closePath(); x.fill(); if (rank === 3) line(x, -6.5 - pose.leg * 1.5, by - 3, -1.5, hipY + 1, rc, 0.9); }
  if (L.quiver) { line(x, -3.4, shY + 1, -5.4, hipY - 1, '#5a3f24', 2.6); line(x, -3.6, shY - 0.6, -2.6, shY - 2.6, '#e9e2cf', 0.8); line(x, -4.4, shY - 0.2, -4.4, shY - 2.4, '#e9e2cf', 0.8); }
  // legs
  if (L.robe) {
    poly(x, [-4.6, hipY - 2, 4.6, hipY - 2, 5.6 + pose.leg * 0.6, by - 0.6, -5.6 - pose.leg * 0.6, by - 0.6], '#6f5237');
    line(x, -2 - pose.leg, by - 0.6, 2 + pose.leg, by - 0.6, BOOT, 1.6);
  } else if (mounted) {
    line(x, 0.5, hipY, 2.4, hipY + 6.5, ac || '#4a3b2c', 2.5); line(x, 2.4, hipY + 6.5, 3.4, hipY + 8, BOOT, 2);
  } else {
    const s = pose.leg * 3.4;
    const legc = L.armor === 'plate' ? '#9aa0a7' : L.armor === 'mail' ? '#70757c' : '#4a3b2c';
    line(x, -1.6, hipY, -1.6 - s, by - 1.2, legc, 2.6); line(x, 1.6, hipY, 1.6 + s, by - 1.2, legc, 2.6);
    line(x, -1.6 - s - 0.6, by - 0.4, -1.6 - s + 1.6, by - 0.4, BOOT, 1.8); line(x, 1.6 + s - 0.6, by - 0.4, 1.6 + s + 1.6, by - 0.4, BOOT, 1.8);
  }
  // back arm with the shield
  const tx = -4.6 * k + lean * 0.4;
  if (!L.robe) line(x, tx + 0.8, shY + 2, tx - 1.4, shY + 8, ac || shade(color, -0.12), 2.4);
  // torso
  const tw = 9.4 * k, th = hipY - shY + 1.5;
  if (L.robe) {
    rrect(x, -tw / 2, shY, tw, th + 2, 2.4, '#6f5237');
    x.fillStyle = color; x.fillRect(-1.1, shY + 0.5, 2.2, by - shY - 2); // faction stole
    if (rank > 0) { x.fillStyle = rc; x.fillRect(-tw / 2, shY + 0.4, tw, 1.2); }
    line(x, -tw / 2, hipY - 1.4, tw / 2, hipY - 1.4, '#d8cba6', 0.9);
  } else {
    rrect(x, -tw / 2 + lean * 0.5, shY, tw, th, 2.4, color);
    if (ac) {
      rrect(x, -tw / 2 + lean * 0.5, shY, tw, th * 0.56, 2.4, ac);
      if (L.armor === 'mail') { x.fillStyle = 'rgba(255,255,255,0.2)'; for (let i = 0; i < 3; i++) x.fillRect(-tw / 2 + 1 + lean * 0.5, shY + 1.4 + i * 1.9, tw - 2, 0.6); }
      if (L.armor === 'plate') { x.fillStyle = 'rgba(255,255,255,0.35)'; x.fillRect(-tw / 2 + 1.2 + lean * 0.5, shY + 1.2, 1.4, th * 0.42); }
      // a tabard panel keeps the faction colour readable over armour
      x.fillStyle = color; x.fillRect(-1.7 + lean * 0.5, shY + 1.6, 3.4, th * 0.56 - 1.4);
    }
    if (type === 'villager') { x.fillStyle = '#b89a6a'; x.fillRect(-2.6, shY + 3.5, 5.2, th - 3.5); }
    if (L.fur) { x.fillStyle = '#5a4634'; x.beginPath(); x.ellipse(0, shY + 1.2, tw / 2 + 1.2, 2.6, 0, 0, 6.3); x.fill(); }
    x.fillStyle = dark; x.fillRect(-tw / 2 + lean * 0.5, hipY - 2.6, tw, 1.3); // belt
    x.fillStyle = shade(color, -0.12); x.fillRect(-tw / 2 + lean * 0.5, hipY - 1.3, tw, 2.6); // tunic skirt
    if (rank >= 2) { x.fillStyle = rc; x.fillRect(-tw / 2 + lean * 0.5, shY + 0.6, tw, 1.3); }
  }
  // shield on the back arm: always the faction colour, rimmed in the rank metal
  if (L.shield) {
    const sx = tx - 2.6, sy = shY + 7.5, rim = rank > 0 ? rc : '#e9e4d8';
    if (L.shield === 'round') { circ(x, sx, sy, 5, rim); circ(x, sx, sy, 3.9, color); circ(x, sx, sy, 1.3, rank > 0 ? rc : '#c9ced4'); }
    else {
      const w = L.shield === 'heater' ? 5 : 4.4, h = L.shield === 'kite' ? 8 : 6.4;
      poly(x, [sx - w, sy - 5, sx + w, sy - 5, sx + w, sy + 1.2, sx, sy + h, sx - w, sy + 1.2], rim);
      poly(x, [sx - w + 1.1, sy - 3.9, sx + w - 1.1, sy - 3.9, sx + w - 1.1, sy + 0.8, sx, sy + h - 1.7, sx - w + 1.1, sy + 0.8], color);
      x.fillStyle = 'rgba(255,255,255,0.8)'; x.fillRect(sx - 0.55, sy - 3.4, 1.1, h + 0.6); x.fillRect(sx - w + 1.6, sy - 1.6, w * 2 - 3.2, 1.1);
    }
  }
  // head
  const hcx = lean * 0.7, hcy = shY - 3.5;
  circ(x, hcx, hcy, 3.7, SKIN);
  const helmCol = rank > 0 ? rc : L.armor === 'plate' ? '#b3b9c1' : '#8f959c';
  switch (L.helm) {
    case 'none': x.fillStyle = '#5b4630'; x.beginPath(); x.arc(hcx, hcy - 0.4, 3.8, 3.5, 5.9); x.fill(); circ(x, hcx, hcy - 2.9, 1.7, SKIN); break;
    case 'hat': x.fillStyle = '#5b3d24'; x.beginPath(); x.arc(hcx, hcy - 0.7, 3.8, 3.25, 6.15); x.fill(); x.fillStyle = '#c9a85c'; x.beginPath(); x.ellipse(hcx, hcy - 3.1, 5.6, 1.5, 0, 0, 6.3); x.fill(); rrect(x, hcx - 2.6, hcy - 5.6, 5.2, 3, 1.4, '#d8b96a'); break;
    case 'hood': x.fillStyle = rank > 0 ? shade(rc, -0.2) : shade(color, -0.28); x.beginPath(); x.arc(hcx - 0.4, hcy - 0.5, 4.3, 2.5, 6.7); x.lineTo(hcx - 3.9, hcy + 3.6); x.closePath(); x.fill(); break;
    case 'cap': x.fillStyle = rank > 0 ? rc : '#6b5137'; x.beginPath(); x.arc(hcx, hcy - 0.9, 4, 3.14, 6.28); x.fill(); break;
    case 'coif': x.fillStyle = helmCol; x.beginPath(); x.arc(hcx - 0.2, hcy - 0.3, 4.2, 2.3, 6.9); x.fill(); circ(x, hcx + 1.2, hcy + 0.3, 2.3, SKIN); break;
    case 'kettle': x.fillStyle = helmCol; x.beginPath(); x.arc(hcx, hcy - 1.2, 3.7, 3.14, 6.28); x.fill(); x.beginPath(); x.ellipse(hcx, hcy - 1.2, 5.9, 1.5, 0, 0, 6.3); x.fill(); x.fillStyle = 'rgba(255,255,255,0.3)'; x.fillRect(hcx - 2.4, hcy - 4.2, 1.3, 2); break;
    case 'nasal': x.fillStyle = helmCol; x.beginPath(); x.arc(hcx, hcy - 0.6, 4.1, 3.0, 6.42); x.fill(); x.fillRect(hcx + 1.5, hcy - 1.2, 1.1, 3.8); x.fillStyle = 'rgba(255,255,255,0.3)'; x.fillRect(hcx - 2.6, hcy - 3.9, 1.3, 2.2); break;
    case 'great': rrect(x, hcx - 4.2, hcy - 4.7, 8.4, 8.7, 2.1, helmCol); x.fillStyle = '#1e2227'; x.fillRect(hcx - 0.4, hcy - 1.8, 4.3, 1.2); x.fillStyle = 'rgba(255,255,255,0.32)'; x.fillRect(hcx - 3.1, hcy - 3.6, 1.4, 5.6); x.fillStyle = 'rgba(0,0,0,0.25)'; x.fillRect(hcx + 1.2, hcy - 0.2, 0.8, 3.6); break;
    case 'horned': x.fillStyle = rank > 0 ? rc : '#80868d'; x.beginPath(); x.arc(hcx, hcy - 0.6, 4.1, 3.14, 6.28); x.fill(); x.strokeStyle = '#ece5d2'; x.lineWidth = 1.6; x.beginPath(); x.moveTo(hcx - 3.6, hcy - 2.2); x.quadraticCurveTo(hcx - 7.4, hcy - 3.4, hcx - 6.2, hcy - 7.4); x.stroke(); x.beginPath(); x.moveTo(hcx + 3.6, hcy - 2.2); x.quadraticCurveTo(hcx + 7.4, hcy - 3.4, hcx + 6.2, hcy - 7.4); x.stroke(); line(x, hcx - 1.6, hcy + 2.2, hcx + 2.6, hcy + 3.6, '#8a5a34', 2.2); break;
  }
  if (rank > 0 && (L.helm === 'none' || L.helm === 'hood' || L.helm === 'hat')) { x.strokeStyle = rc; x.lineWidth = 1.3; x.beginPath(); x.arc(hcx, hcy - 0.2, 4, 3.5, 5.9); x.stroke(); }
  // pauldrons mark every veteran
  if (rank > 0 && !L.robe) { circ(x, -tw / 2 + 0.6 + lean * 0.5, shY + 1.5, 2.6, rc); circ(x, tw / 2 - 0.6 + lean * 0.5, shY + 1.5, 2.6, rc); circ(x, -tw / 2 + 0.1 + lean * 0.5, shY + 0.9, 0.9, shade(rc, 0.55)); }
  // plume and crest
  if (rank === 3 || type === 'royalKnight') {
    x.fillStyle = rank === 3 ? '#fff3b0' : color; x.beginPath(); x.moveTo(hcx - 1, hcy - 4.2); x.quadraticCurveTo(hcx - 6, hcy - 12.5, hcx + 2.8, hcy - 10.5); x.quadraticCurveTo(hcx - 0.4, hcy - 8.6, hcx + 1.1, hcy - 4.2); x.closePath(); x.fill();
    if (rank === 3) circ(x, hcx - 0.6, hcy - 9, 1.3, color);
  } else if (rank === 2 && !['hood', 'none', 'hat'].includes(L.helm)) line(x, hcx, hcy - 4.4, hcx, hcy - 7.8, color, 1.8);
  // weapon arm
  const wk = tool || L.weapon;
  let hx = 5.6, hy = shY + 8;
  if (wk === 'bow' || wk === 'longbow') { hx = act ? 7.4 : 5.4; hy = shY + (act ? 3.5 : 7.5); }
  else if (wk === 'crossbow') { hx = 5.2; hy = shY + (act ? 3.4 : 6.5); }
  else if (wk === 'spear' || wk === 'pike' || wk === 'huntspear') { hx = act === 2 ? 7.4 : act === 1 ? 3.2 : 5.2; hy = shY + (act ? 4.6 : 7); }
  else if (wk === 'lance') { hx = 5.6; hy = shY + (act ? 5.4 : 6.2); }
  else if (wk === 'staff') { hx = 6; hy = shY + 6 + (act === 1 || act === 2 ? -3 : 0); }
  else if (wk === 'basket') { hx = 5.2; hy = shY + (act === 2 ? 11 : 9); }
  else if (wk !== 'none') { hx = [5.6, 2.2, 8.2, 6.6][act]; hy = shY + [8, 0.5, 5.4, 8][act]; }
  line(x, tw / 2 - 1.2 + lean * 0.5, shY + 2.2, hx, hy, L.robe ? '#6f5237' : ac || shade(color, 0.08), 2.5);
  circ(x, hx, hy, 1.35, SKIN);
  if (wk !== 'none') weapon(x, wk, hx, hy, act, metal);
  if ((wk === 'bow' || wk === 'longbow') && act === 1) line(x, -tw / 2 + 1, shY + 2.2, hx - 7.2, hy + 0.2, ac || shade(color, 0.08), 2.3); // drawing arm
  if (rank > 0 && L.robe) { x.strokeStyle = rc; x.lineWidth = 1; x.strokeRect(-tw / 2 + 0.5, shY + 0.5, tw - 1, 1); }
}

function drawSiege(x: Ctx, type: string, color: string, rank: number, frame: number) {
  const wood = '#7d5935', dk = '#4f371f', lt = '#9a7446';
  const rc = rank > 0 ? RANK_COLORS[rank] : '';
  const pose = poseOf(frame), act = pose.act, down = frame === 8;
  const roll = frame >= 1 && frame <= 4 ? frame * 0.5 : 0;
  const wheel = (wx: number) => { circ(x, wx, -3.8, 3.9, dk); circ(x, wx, -3.8, 2.6, lt); circ(x, wx, -3.8, 1, dk); for (let i = 0; i < 4; i++) line(x, wx, -3.8, wx + Math.cos(roll + i * 1.57) * 3.4, -3.8 + Math.sin(roll + i * 1.57) * 3.4, dk, 0.8); };
  if (down) { x.rotate(0.22); x.globalAlpha = 0.9; }
  if (type === 'ram') {
    const push = act === 2 ? 5 : act === 1 ? -3 : 0;
    line(x, -10 + push, -8.5, 17 + push, -8.5, dk, 3.6); // the ram itself
    circ(x, 18 + push, -8.5, 2.8, rank > 0 ? rc : '#8d9299');
    poly(x, [-14, -4, -11, -19, 11, -19, 14, -4], wood); // sloped frame
    poly(x, [-12.2, -10, -11, -19, 11, -19, 12.2, -10], color); // hide roof in the faction colour
    x.strokeStyle = shade(color, -0.3); x.lineWidth = 0.8; for (let i = -8; i <= 8; i += 4) { x.beginPath(); x.moveTo(i, -19); x.lineTo(i * 1.1, -10); x.stroke(); }
    x.fillStyle = rank > 0 ? rc : dk; x.fillRect(-12.6, -10.6, 25.2, 1.5);
    line(x, -11, -19, 11, -19, lt, 1.4);
    wheel(-9); wheel(9);
  } else {
    rrect(x, -14, -8, 28, 5.4, 1.4, wood);
    x.fillStyle = color; x.fillRect(-14, -8, 28, 1.7);
    line(x, -7, -8, -1, -21, dk, 2.3); line(x, 6, -8, -1, -21, dk, 2.3); line(x, -9, -13, 8, -13, dk, 1.4);
    // throwing arm: cocked back when idle, whipped forward at the release
    const a = act === 2 ? -0.75 : act === 3 ? -0.35 : act === 1 ? 2.75 : 2.6;
    const ex = -1 + Math.cos(a) * 15, ey = -21 - Math.sin(a) * 11;
    line(x, -1 - Math.cos(a) * 5, -21 + Math.sin(a) * 4, ex, ey, lt, 2.2);
    rrect(x, -1 - Math.cos(a) * 5 - 2.2, -21 + Math.sin(a) * 4 - 1, 4.4, 4.4, 1, '#55514c'); // counterweight
    if (act !== 2 && act !== 3) circ(x, ex, ey - 1.6, 2.3, '#6a6660');
    if (rank > 0) { x.fillStyle = rc; x.fillRect(-14, -4.2, 28, 1.4); }
    wheel(-9.5); wheel(9.5);
  }
}

function drawAnimal(x: Ctx, type: string, frame: number) {
  const pose = poseOf(frame), s = pose.leg * 1.8, down = frame === 8;
  if (down) x.translate(0, 5);
  if (type === 'deer') {
    const c = '#b3804d', d = '#84593a';
    if (!down) for (const [lx, sw] of [[-5, -s], [-3, s], [4, s], [6, -s]] as [number, number][]) line(x, lx, -7, lx + sw, 0, d, 1.35);
    ell(x, 0.5, -9.6, 7.6, 3.9, c); ell(x, -1, -8.4, 5, 2, '#d3a877');
    poly(x, [5, -10.5, 8.2, -18.5, 11.8, -17.6, 11.2, -14.4, 8.8, -13.6, 7.8, -8], c);
    circ(x, 10.6, -16.6, 0.6, '#16110d');
    line(x, 8.6, -18.6, 7, -23, '#ece2c8', 1); line(x, 7.6, -21, 5.6, -22.4, '#ece2c8', 0.9); line(x, 9.8, -18.4, 11.4, -22.8, '#ece2c8', 1); line(x, 10.8, -21, 12.8, -21.8, '#ece2c8', 0.9);
    circ(x, -7, -10.8, 1.5, '#f3ead8');
  } else {
    const c = '#4c3d36', d = '#2c2320';
    if (!down) for (const [lx, sw] of [[-6, -s], [-3, s], [4, s], [7, -s]] as [number, number][]) line(x, lx, -5, lx + sw, 0, d, 1.9);
    ell(x, 0, -8, 9.8, 5.4, c); ell(x, 9, -7.4, 4.4, 3.7, c, 0.2);
    poly(x, [-7, -12.4, 0, -15.2, 8, -12], d);
    line(x, 11.6, -6, 13.8, -8.2, '#f1ead9', 1.4); circ(x, 10.2, -8.4, 0.6, '#f3d9c9');
    line(x, -9.6, -9, -11.6, -11.4, d, 1.1);
  }
}

function drawUnitFrame(x: Ctx, type: string, color: string, rank: number, frame: number, tool: string) {
  const cls = UNITS[type]?.cls;
  if (cls === 'animal') drawAnimal(x, type, frame);
  else if (cls === 'siege') drawSiege(x, type, color, rank, frame);
  else drawMan(x, type, color, rank, frame, tool);
}

/** All frames of one unit look. Row 0 faces right, row 1 faces left. */
export function unitAtlas(type: string, color: string, rank: number, tool = '', glow = true): HTMLCanvasElement {
  const key = `ua|${type}|${color}|${rank}|${tool}|${glow && rank === 3}`;
  let c = cache.get(key);
  if (c) return c;
  const [cv, x] = canvas(UCELL * UFRAMES, UCELL * 2);
  for (let face = 0; face < 2; face++) for (let f = 0; f < UFRAMES; f++) {
    x.save();
    x.beginPath(); x.rect(f * UCELL, face * UCELL, UCELL, UCELL); x.clip();
    x.translate(f * UCELL + UFEET.x, face * UCELL + UFEET.y);
    if (face === 1) x.scale(-1, 1);
    drawUnitFrame(x, type, color, rank, f, tool);
    x.restore();
  }
  c = cv;
  if (rank === 3 && glow) {
    // a soft golden halo makes Gold veterans unmistakable in a crowd
    const [g, gx] = canvas(UCELL * UFRAMES, UCELL * 2);
    gx.setTransform(1, 0, 0, 1, 0, 0);
    gx.shadowColor = 'rgba(255,208,64,0.95)'; gx.shadowBlur = 4 * S;
    gx.drawImage(cv, 0, 0);
    gx.shadowBlur = 0; gx.drawImage(cv, 0, 0);
    c = g;
  }
  cache.set(key, c);
  return c;
}

/** A standing, right-facing picture of a unit for the HUD. */
export function unitPortrait(type: string, color: string, rank: number): HTMLCanvasElement {
  const key = `up|${type}|${color}|${rank}`;
  let c = cache.get(key);
  if (c) return c;
  const [cv, x] = canvas(40, 40);
  const mounted = !!LOOKS[type]?.mount, wide = mounted || UNITS[type]?.cls === 'siege' || UNITS[type]?.cls === 'animal';
  x.translate(wide ? 19 : 18, wide ? 34 : 37);
  if (!wide) x.scale(1.14, 1.14); else x.scale(0.95, 0.95);
  drawUnitFrame(x, type, color, rank, 0, '');
  c = cv;
  cache.set(key, c);
  return c;
}

/** What a villager carries home on his back. */
export function carrySprite(kind: string): HTMLCanvasElement {
  const key = `carry|${kind}`;
  let c = cache.get(key);
  if (c) return c;
  const [cv, x] = canvas(12, 12);
  if (kind === 'wood') { for (let i = 0; i < 3; i++) { rrect(x, 1.5, 2 + i * 2.6, 9, 2.3, 1.1, i % 2 ? '#8a6238' : '#7a5530'); circ(x, 2.6, 3.1 + i * 2.6, 0.9, '#d9b47c'); } }
  else if (kind === 'gold') { rrect(x, 2, 3, 8, 7.5, 2.6, '#8a7350'); circ(x, 4.6, 3.4, 1.5, '#f2c531'); circ(x, 7.2, 3, 1.6, '#f6d24a'); circ(x, 6, 2.2, 0.6, '#fff2a8'); }
  else if (kind === 'stone') { poly(x, [2, 10, 2.6, 4.6, 6, 2.4, 9.8, 5, 10, 10], '#9a9b9f'); poly(x, [2.6, 4.6, 6, 2.4, 5.4, 6.4], '#c3c4c7'); }
  else { rrect(x, 2, 4.5, 8, 6, 2, '#b08a57'); circ(x, 4.4, 4.6, 1.5, '#c8372d'); circ(x, 7.2, 4.4, 1.5, '#d9a441'); circ(x, 5.8, 3.4, 1.3, '#7fa84a'); }
  c = cv;
  cache.set(key, c);
  return c;
}

// =====================================================================================
// Buildings
// =====================================================================================
export const BTOP = 34; // extra pixels above the footprint for roofs, towers and flags
export interface BuildingMeta { flags: [number, number, number][]; smoke: [number, number][]; mill: [number, number, number] | null }
const metas = new Map<string, BuildingMeta>();

interface Painter { x: Ctx; civ: CivCfg; color: string; meta: BuildingMeta; W: number; H: number; base: number }

function stone(x: Ctx, px: number, py: number, w: number, h: number, col: string, seed = 1) {
  x.fillStyle = col; x.fillRect(px, py, w, h);
  for (let r = 0; r * 5.5 < h; r++) {
    const y = py + r * 5.5, bh = Math.min(5.5, h - r * 5.5);
    for (let c2 = (r % 2) * -5; c2 < w; c2 += 10) {
      const bx = Math.max(px, px + c2), bw = Math.min(px + w, px + c2 + 10) - bx;
      if (bw <= 0.5) continue;
      const t = hash(seed + r * 13, c2 + 7);
      x.fillStyle = t > 0.66 ? 'rgba(255,255,255,0.09)' : t < 0.3 ? 'rgba(0,0,0,0.08)' : 'rgba(0,0,0,0)';
      x.fillRect(bx, y, bw, bh);
    }
    x.fillStyle = 'rgba(0,0,0,0.16)'; x.fillRect(px, y + bh - 0.7, w, 0.7);
    for (let c2 = (r % 2) * -5 + 10; c2 < w; c2 += 10) if (c2 > 0) x.fillRect(px + c2 - 0.35, y, 0.7, bh);
  }
}
function crenels(x: Ctx, px: number, py: number, w: number, col: string, n = 0) {
  const cw = n ? w / (n * 2 - 1) : 5;
  x.fillStyle = col;
  for (let i = 0; i * cw < w - 1; i += 2) { x.fillRect(px + i * cw, py - 4.5, Math.min(cw, w - i * cw), 4.5); }
  x.fillStyle = 'rgba(255,255,255,0.14)';
  for (let i = 0; i * cw < w - 1; i += 2) x.fillRect(px + i * cw, py - 4.5, Math.min(cw, w - i * cw), 1);
}
function door(x: Ctx, cx: number, by: number, w: number, h: number, arched = true) {
  x.fillStyle = '#3a2817'; x.beginPath();
  if (arched) { x.moveTo(cx - w / 2, by); x.lineTo(cx - w / 2, by - h + w / 2); x.arc(cx, by - h + w / 2, w / 2, Math.PI, 0); x.lineTo(cx + w / 2, by); } else x.rect(cx - w / 2, by - h, w, h);
  x.closePath(); x.fill();
  x.strokeStyle = '#5a4023'; x.lineWidth = 0.8; for (let i = 1; i < 3; i++) { x.beginPath(); x.moveTo(cx - w / 2 + (w * i) / 3, by); x.lineTo(cx - w / 2 + (w * i) / 3, by - h + 2); x.stroke(); }
  circ(x, cx + w * 0.22, by - h * 0.42, 0.7, '#c9a24a');
}
function windowAt(x: Ctx, px: number, py: number, w = 5, h = 6, lit = true) {
  rrect(x, px - 0.8, py - 0.8, w + 1.6, h + 1.6, 1, '#4a3524');
  x.fillStyle = lit ? '#f3dc8a' : '#2c3238'; x.fillRect(px, py, w, h);
  x.fillStyle = '#4a3524'; x.fillRect(px + w / 2 - 0.35, py, 0.7, h); x.fillRect(px, py + h / 2 - 0.35, w, 0.7);
}
function shadowUnder(x: Ctx, px: number, by: number, w: number, d = 7) {
  x.fillStyle = 'rgba(0,0,0,0.22)';
  x.beginPath(); x.moveTo(px + 2, by); x.lineTo(px + w + d, by - d * 0.35); x.lineTo(px + w + d, by + 2.5); x.lineTo(px + 4, by + 3.5); x.closePath(); x.fill();
}

/**
 * A timber or stone hall in three-quarter view: front wall, a slice of the right-hand side
 * wall, and a tiled roof whose ridge runs across. Each civilization has its own materials.
 */
function hall(p: Painter, px: number, by: number, bw: number, wh: number, rh: number, o: { door?: number; windows?: number; chimney?: boolean; sd?: number } = {}) {
  const { x, civ } = p, st = civ.style;
  const sd = o.sd ?? Math.min(9, bw * 0.16), sdy = sd * 0.55;
  const wy = by - wh;
  shadowUnder(x, px, by, bw + sd, 8);
  // side wall
  poly(x, [px + bw, wy, px + bw + sd, wy - sdy, px + bw + sd, by - sdy, px + bw, by], shade(st.wall, -0.3));
  // front wall
  if (st.roofShape === 'turf') {
    x.fillStyle = st.wall; x.fillRect(px, wy, bw, wh);
    x.fillStyle = 'rgba(0,0,0,0.16)'; for (let i = 1; i * 4.4 < wh; i++) x.fillRect(px, wy + i * 4.4, bw, 0.7);
    x.fillStyle = 'rgba(255,255,255,0.07)'; for (let i = 0; i * 4.4 < wh; i++) x.fillRect(px, wy + i * 4.4 + 0.8, bw, 1);
  } else if (st.roofShape === 'steep') {
    stone(x, px, wy + wh * 0.45, bw, wh * 0.55, '#a9a49a', 3);
    x.fillStyle = st.wall; x.fillRect(px, wy, bw, wh * 0.45);
    x.strokeStyle = st.trim; x.lineWidth = 1.3; for (let i = 0; i <= 4; i++) { x.beginPath(); x.moveTo(px + (bw * i) / 4, wy); x.lineTo(px + (bw * i) / 4, wy + wh * 0.45); x.stroke(); } x.beginPath(); x.moveTo(px, wy + wh * 0.45); x.lineTo(px + bw, wy + wh * 0.45); x.stroke();
  } else if (st.roofShape === 'pointed') {
    stone(x, px, wy, bw, wh, st.wall, 5);
  } else {
    x.fillStyle = st.wall; x.fillRect(px, wy, bw, wh);
    x.strokeStyle = st.trim; x.lineWidth = 1.4; x.strokeRect(px + 0.7, wy + 0.7, bw - 1.4, wh - 1.4);
    for (let i = 1; i < 4; i++) { x.beginPath(); x.moveTo(px + (bw * i) / 4, wy); x.lineTo(px + (bw * i) / 4, by); x.stroke(); }
    x.lineWidth = 1; x.beginPath(); x.moveTo(px, wy + wh * 0.5); x.lineTo(px + bw / 4, wy); x.moveTo(px + bw, wy + wh * 0.5); x.lineTo(px + bw * 0.75, wy); x.stroke();
  }
  // foundation
  stone(x, px - 0.6, by - 3.4, bw + 1.2, 3.4, '#8f8b82', 9);
  poly(x, [px + bw, by - 3.4, px + bw + sd, by - 3.4 - sdy, px + bw + sd, by - sdy, px + bw, by], '#6f6c66');
  x.fillStyle = 'rgba(0,0,0,0.12)'; x.fillRect(px, wy, bw, 2.2); // eaves shadow
  // openings
  const n = o.windows ?? Math.max(0, Math.floor(bw / 16) - 1);
  const dw = o.door ?? 7.5;
  if (dw > 0) door(x, px + bw / 2, by, dw, Math.min(wh - 2, 11.5));
  for (let i = 0; i < n; i++) { const wx = px + ((i + 0.5) * bw) / n - 2.5; if (dw > 0 && Math.abs(wx + 2.5 - (px + bw / 2)) < dw / 2 + 4) continue; windowAt(x, wx, wy + Math.max(2.6, wh * 0.26), 5, Math.min(6, wh * 0.42)); }
  // roof: front slope leaning back to the ridge, and the gable end above the side wall
  const ov = 2.4, rx = sd * 0.5;
  const steep = st.roofShape === 'steep' ? 1.3 : st.roofShape === 'pointed' ? 1.2 : st.roofShape === 'turf' ? 0.92 : 1;
  const R = rh * steep;
  poly(x, [px + bw + ov, wy + 1, px + bw + sd + ov * 0.6, wy - sdy + 1, px + bw + rx + 0.5, wy - R], shade(st.wall, -0.2));
  if (st.roofShape !== 'turf') { x.strokeStyle = st.trim; x.lineWidth = 0.9; x.beginPath(); x.moveTo(px + bw + sd * 0.55, wy - sdy * 0.5); x.lineTo(px + bw + rx, wy - R + 1.5); x.stroke(); }
  const roofCol = st.roof;
  const slope = () => { x.beginPath(); x.moveTo(px - ov, wy + 1.2); x.lineTo(px + bw + ov, wy + 1.2); x.lineTo(px + bw + rx + 0.6, wy - R); x.lineTo(px + rx - 0.6, wy - R); x.closePath(); };
  x.fillStyle = roofCol; slope(); x.fill();
  // tiles, slates or turf
  x.save();
  slope(); x.clip();
  const rows = Math.max(3, Math.round(R / 3.4));
  for (let r = 0; r < rows; r++) {
    const y0 = wy + 1.2 - ((r + 1) * (R + 1.2)) / rows, hh = (R + 1.2) / rows;
    x.fillStyle = r % 2 ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.07)'; x.fillRect(px - ov - 2, y0, bw + ov * 2 + sd + 4, hh);
    x.fillStyle = 'rgba(0,0,0,0.2)'; x.fillRect(px - ov - 2, y0 + hh - 0.7, bw + ov * 2 + sd + 4, 0.7);
    if (st.roofShape === 'turf') { x.fillStyle = 'rgba(40,70,30,0.35)'; for (let i = 0; i < bw / 3; i++) x.fillRect(px - ov + i * 3.2 + hash(r, i) * 2, y0 + hash(i, r) * hh, 1.3, 1.6); }
    else { x.fillStyle = 'rgba(0,0,0,0.13)'; for (let i = (r % 2) * 2; i < bw + ov * 2 + sd; i += 4.2) x.fillRect(px - ov + i + (r * rx) / rows, y0, 0.6, hh); }
  }
  x.restore();
  line(x, px + rx - 0.6, wy - R, px + bw + rx + 0.6, wy - R, shade(roofCol, -0.3), 1.6); // ridge
  x.fillStyle = 'rgba(255,255,255,0.12)'; x.fillRect(px + rx, wy - R + 0.6, bw, 1);
  x.fillStyle = shade(roofCol, -0.35); x.fillRect(px - ov, wy + 0.4, bw + ov * 2, 1.2); // eaves
  if (st.roofShape === 'turf') { line(x, px + bw + rx - 3, wy - R + 3, px + bw + rx + 3.5, wy - R - 5, st.trim, 1.4); line(x, px + bw + rx + 3, wy - R + 3, px + bw + rx - 3.5, wy - R - 5, st.trim, 1.4); line(x, px + rx - 3, wy - R + 3, px + rx + 3.5, wy - R - 5, st.trim, 1.4); line(x, px + rx + 3, wy - R + 3, px + rx - 3.5, wy - R - 5, st.trim, 1.4); }
  if (o.chimney) {
    const cx = px + bw * 0.72, cy = wy - R * 0.62;
    stone(x, cx, cy - 7, 5, 9, '#8d8780', 21); x.fillStyle = '#6a655f'; x.fillRect(cx - 0.8, cy - 8.2, 6.6, 1.8);
    p.meta.smoke.push([cx + 2.5, cy - 9]);
  }
}

function tower(p: Painter, px: number, by: number, w: number, h: number, col: string, o: { roof?: boolean; flag?: number; slits?: number; wood?: boolean } = {}) {
  const { x } = p;
  const sd = Math.min(5, w * 0.22);
  poly(x, [px + w, by - h, px + w + sd, by - h - sd * 0.5, px + w + sd, by - sd * 0.5, px + w, by], shade(col, -0.34));
  stone(x, px, by - h, w, h, col, Math.round(px * 3 + w));
  x.fillStyle = 'rgba(0,0,0,0.1)'; x.fillRect(px + w * 0.72, by - h, w * 0.28, h);
  x.fillStyle = 'rgba(255,255,255,0.1)'; x.fillRect(px, by - h, 1.6, h);
  const top = by - h;
  if (o.wood) { x.fillStyle = '#6b4a2b'; x.fillRect(px - 2.5, top - 1, w + 5 + sd, 6.5); x.fillStyle = '#8a6238'; for (let i = 0; i < (w + 5) / 3.4; i++) x.fillRect(px - 2.5 + i * 3.4, top - 1, 2.6, 6.5); x.fillStyle = '#23262b'; for (let i = 0; i < 3; i++) x.fillRect(px + (w * (i + 0.5)) / 3 - 1, top + 0.6, 2, 3.2); }
  else { x.fillStyle = shade(col, -0.12); x.fillRect(px - 1.5, top - 0.5, w + 3, 3); crenels(x, px - 1.5, top - 0.5, w + 3, shade(col, 0.1), Math.max(2, Math.round(w / 9))); }
  for (let i = 0; i < (o.slits ?? 1); i++) { x.fillStyle = '#1e2126'; x.fillRect(px + w / 2 - 0.9, by - h * 0.72 + i * 12, 1.8, 6); }
  const eave = top - (o.wood ? 1 : 4.5);
  if (o.roof) { const ax = px + w / 2 + sd / 2, ay = eave - 14 - w * 0.22; poly(x, [px - 3, eave, px + w + 3 + sd, eave, ax, ay], p.civ.style.roof); poly(x, [ax, ay, px + w + 3 + sd, eave, px + w * 0.7, eave], 'rgba(0,0,0,0.2)'); if (o.flag) p.meta.flags.push([ax, ay, o.flag]); }
  else if (o.flag) p.meta.flags.push([px + w / 2, top - 4, o.flag]);
}

function drawBuilding(p: Painter, type: string) {
  const { x, civ, color, W, H, base, meta } = p;
  const st = civ.style;
  const top = BTOP;
  const crate = (cx: number, cy: number, s = 5) => { rrect(x, cx, cy - s, s, s, 0.6, '#8a6238'); x.strokeStyle = '#5a3f24'; x.lineWidth = 0.7; x.strokeRect(cx + 0.4, cy - s + 0.4, s - 0.8, s - 0.8); line(x, cx + 0.6, cy - s + 0.6, cx + s - 0.6, cy - 0.6, '#5a3f24', 0.6); };
  const fence = (x0: number, y0: number, x1: number, y1: number) => { const n = Math.max(2, Math.round(Math.hypot(x1 - x0, y1 - y0) / 6)); for (let i = 0; i <= n; i++) { const fx = x0 + ((x1 - x0) * i) / n, fy = y0 + ((y1 - y0) * i) / n; line(x, fx, fy, fx, fy - 6, '#6b4a2b', 1.5); } line(x, x0, y0 - 4.6, x1, y1 - 4.6, '#8a6238', 1.2); line(x, x0, y0 - 2, x1, y1 - 2, '#8a6238', 1.2); };
  const ground = (px: number, py: number, w: number, h: number, col = 'rgba(126,98,62,0.55)') => { x.fillStyle = col; x.beginPath(); x.roundRect(px, py, w, h, 5); x.fill(); };
  switch (type) {
    case 'farm': {
      rrect(x, 2, top + 2, W - 4, H - 4, 3, '#7d5f38');
      for (let i = 0; i < 9; i++) { x.fillStyle = i % 2 ? '#a7b34c' : '#c6ad52'; x.fillRect(5, top + 5 + i * ((H - 10) / 9), W - 10, (H - 10) / 9 - 1.6); x.fillStyle = 'rgba(60,40,15,0.25)'; x.fillRect(5, top + 5 + (i + 1) * ((H - 10) / 9) - 1.6, W - 10, 1.6); }
      x.fillStyle = 'rgba(255,240,150,0.3)'; for (let i = 0; i < 60; i++) x.fillRect(6 + hash(i, 3) * (W - 12), top + 6 + hash(i, 9) * (H - 12), 1, 2);
      fence(2, top + 4, W - 2, top + 4); fence(2, top + H - 2, W * 0.36, top + H - 2); fence(W * 0.64, top + H - 2, W - 2, top + H - 2);
      // scarecrow in the faction colour
      line(x, W - 15, top + H - 9, W - 15, top + H - 25, '#6b4a2b', 1.6); line(x, W - 21, top + H - 20, W - 9, top + H - 20, '#6b4a2b', 1.4); rrect(x, W - 18.5, top + H - 21, 7, 8, 1.5, color); circ(x, W - 15, top + H - 25, 2.6, '#d8b96a');
      break;
    }
    case 'palisade': {
      x.fillStyle = 'rgba(0,0,0,0.2)'; x.fillRect(1, top + H - 3, W + 3, 4);
      for (let i = 0; i < 5; i++) { const px = -0.4 + i * 6.5, t = top + 4 + (i % 2) * 2; x.fillStyle = i % 2 ? '#8a6238' : '#7a5530'; x.beginPath(); x.moveTo(px, top + H); x.lineTo(px, t); x.lineTo(px + 3.2, t - 6.5); x.lineTo(px + 6.4, t); x.lineTo(px + 6.4, top + H); x.fill(); x.fillStyle = 'rgba(255,255,255,0.12)'; x.fillRect(px + 0.7, t, 1.1, top + H - t); x.fillStyle = 'rgba(0,0,0,0.18)'; x.fillRect(px + 5.4, t, 1, top + H - t); }
      x.fillStyle = '#55391f'; x.fillRect(0, top + 13, W, 2.6); x.fillRect(0, top + 23, W, 2.2);
      break;
    }
    case 'stoneWall': {
      x.fillStyle = 'rgba(0,0,0,0.22)'; x.fillRect(1, top + H - 3, W + 3, 4);
      stone(x, 0, top + 1, W, H - 1, '#a5a39b', 4); x.fillStyle = '#bdbbb2'; x.fillRect(0, top - 2, W, 4); crenels(x, 0, top - 2, W, '#b3b1a8', 3);
      x.fillStyle = 'rgba(0,0,0,0.18)'; x.fillRect(0, top + H - 5, W, 5);
      break;
    }
    case 'gate': {
      x.fillStyle = 'rgba(0,0,0,0.22)'; x.fillRect(1, top + H - 3, W + 3, 4);
      stone(x, 0, top - 9, W, H + 9, '#96938b', 6); crenels(x, 0, top - 9, W, '#aeaba2', 3);
      x.fillStyle = '#241a12'; x.beginPath(); x.moveTo(5.5, top + H); x.lineTo(5.5, top + 13); x.arc(16, top + 13, 10.5, 3.14, 0); x.lineTo(26.5, top + H); x.fill();
      x.strokeStyle = '#6b4a2b'; x.lineWidth = 1.1; for (let i = 0; i < 5; i++) { x.beginPath(); x.moveTo(7.5 + i * 4.2, top + H); x.lineTo(7.5 + i * 4.2, top + 9 + Math.abs(i - 2) * 2.4); x.stroke(); } for (const yy of [top + 15, top + 22]) { x.beginPath(); x.moveTo(6, yy); x.lineTo(26, yy); x.stroke(); }
      x.fillStyle = color; x.fillRect(3, top - 4, W - 6, 2.6);
      break;
    }
    case 'watchtower': {
      shadowUnder(x, W * 0.24, base, W * 0.56, 10);
      tower(p, W * 0.24, base, W * 0.52, H + 14, '#aaa69b', { roof: true, wood: true, flag: 1, slits: 2 });
      x.fillStyle = color; x.fillRect(W * 0.24, base - H * 0.52, W * 0.52, 2.6);
      door(x, W * 0.5, base, 7, 10);
      break;
    }
    case 'fortress': {
      shadowUnder(x, 3, base, W - 8, 9);
      stone(x, 9, base - H * 0.62, W - 18, H * 0.62, '#a39f95', 8); crenels(x, 9, base - H * 0.62, W - 18, '#b6b2a8', 6);
      tower(p, 2, base, 21, H * 0.92, '#b1ada2', { flag: 1 }); tower(p, W - 27, base, 21, H * 0.92, '#b1ada2', { flag: 1 });
      tower(p, W / 2 - 14, base - 6, 28, H * 0.98, '#bcb8ad', { roof: true, flag: 2, slits: 2 });
      door(x, W / 2, base, 13, 17);
      x.fillStyle = color; x.fillRect(9, base - H * 0.36, W - 18, 2.6);
      break;
    }
    case 'castle': {
      shadowUnder(x, 3, base, W - 9, 12);
      // curtain wall, corner towers and a tall keep
      stone(x, 12, base - H * 0.52, W - 24, H * 0.52, '#a09c92', 2); crenels(x, 12, base - H * 0.52, W - 24, '#b3afa5', 9);
      tower(p, W * 0.16, base - H * 0.3, 20, H * 0.58, '#a8a499', { roof: true, flag: 1 }); tower(p, W * 0.68, base - H * 0.3, 20, H * 0.58, '#a8a499', { roof: true, flag: 1 });
      { const kx = W / 2 - 23, kb = base - H * 0.16, kh = H * 0.8, ky = kb - kh; tower(p, kx, kb, 46, kh, '#bdb9ae', { slits: 2 }); poly(x, [kx - 3, ky - 4, kx + 54, ky - 4, kx + 26, ky - 22], st.roof); poly(x, [kx + 26, ky - 22, kx + 54, ky - 4, kx + 34, ky - 4], 'rgba(0,0,0,0.2)'); meta.flags.push([kx + 26, ky - 22, 2]); windowAt(x, kx + 9, ky + 12, 5, 8, false); windowAt(x, kx + 32, ky + 12, 5, 8, false); x.fillStyle = color; x.fillRect(kx, ky + 26, 46, 3); }
      tower(p, 2, base, 25, H * 0.72, '#afaba0', { flag: 1 }); tower(p, W - 31, base, 25, H * 0.72, '#afaba0', { flag: 1 });
      door(x, W / 2, base, 18, 25);
      x.fillStyle = color; x.fillRect(27, base - H * 0.3, W - 58, 2.8);
      break;
    }
    case 'townCenter': {
      ground(4, base - 12, W - 8, 15);
      hall(p, 6, base, W * 0.56, H * 0.3, H * 0.34, { windows: 3, chimney: true });
      shadowUnder(x, W * 0.6, base, W * 0.28, 9);
      tower(p, W * 0.62, base, W * 0.26, H * 0.78, st.roofShape === 'turf' ? '#8f7a5c' : '#b9b4a8', { roof: true, flag: 2, slits: 2 });
      x.fillStyle = color; x.fillRect(W * 0.62, base - H * 0.48, W * 0.26, 3);
      // a well and stacked goods in the yard
      circ(x, W * 0.3, base + 0.5, 4.6, '#8f8b82'); circ(x, W * 0.3, base + 0.5, 3, '#3c5a78'); line(x, W * 0.3 - 4.5, base, W * 0.3 - 4.5, base - 8, '#6b4a2b', 1.3); line(x, W * 0.3 + 4.5, base, W * 0.3 + 4.5, base - 8, '#6b4a2b', 1.3); line(x, W * 0.3 - 5.5, base - 8, W * 0.3 + 5.5, base - 8, '#6b4a2b', 1.5);
      crate(W * 0.48, base + 1); crate(W * 0.48 + 5.5, base + 1, 4);
      break;
    }
    case 'house': {
      hall(p, 4, base, W - 15, H * 0.36, H * 0.4, { windows: 2, chimney: true, door: 6.5 });
      break;
    }
    case 'mill': {
      // a round stone mill; the sails are drawn (and turned) by the renderer
      shadowUnder(x, W * 0.2, base, W * 0.5, 8);
      const cx = W * 0.46, bw = W * 0.46, th = H * 0.72;
      x.save(); x.beginPath(); x.moveTo(cx - bw / 2, base); x.lineTo(cx - bw / 2 + 3, base - th); x.lineTo(cx + bw / 2 - 3, base - th); x.lineTo(cx + bw / 2, base); x.closePath(); x.clip(); stone(x, cx - bw / 2, base - th, bw, th, '#b3aea2', 12); x.fillStyle = 'rgba(0,0,0,0.16)'; x.fillRect(cx + bw * 0.18, base - th, bw, th); x.restore();
      poly(x, [cx - bw / 2 - 0.5, base - th + 1, cx + bw / 2 + 0.5, base - th + 1, cx, base - th - 15], st.roof); poly(x, [cx, base - th - 15, cx + bw / 2 + 0.5, base - th + 1, cx + 3, base - th + 1], 'rgba(0,0,0,0.2)');
      door(x, cx, base, 6.5, 10); windowAt(x, cx - 2.5, base - th * 0.66, 5, 5, false);
      meta.mill = [cx, base - th + 2, Math.min(W, H) * 0.5];
      rrect(x, W - 16, base - 6, 6, 6.5, 2.4, '#d9cfb4'); rrect(x, W - 10.5, base - 5, 6, 5.5, 2.4, '#cfc4a6'); line(x, W - 14.6, base - 6.4, W - 11.6, base - 6.4, '#8a6238', 1);
      x.fillStyle = color; x.fillRect(cx - bw / 2 + 2, base - th * 0.42, bw - 4, 2.2);
      break;
    }
    case 'lumberCamp': {
      ground(2, base - 10, W - 4, 13);
      hall(p, 3, base, W * 0.52, H * 0.3, H * 0.3, { windows: 0, door: 9, sd: 5 });
      for (let r = 0; r < 3; r++) for (let i = 0; i < 3 - r; i++) { const lx = W * 0.66 + i * 6.4 + r * 3.2, ly = base - 2.6 - r * 5.2; circ(x, lx, ly, 3.1, '#6b4a2b'); circ(x, lx, ly, 2.2, '#d9b47c'); circ(x, lx, ly, 0.9, '#b08a57'); }
      ell(x, W * 0.52, base + 1.6, 3.6, 1.9, '#8a6238'); line(x, W * 0.52, base + 0.6, W * 0.57, base - 8, '#6b4a2b', 1.4); rrect(x, W * 0.56, base - 10.6, 3.6, 3.4, 0.6, '#9aa0a7'); // axe in the block
      x.fillStyle = color; x.fillRect(3, base - H * 0.3 - 1, W * 0.52, 2.2);
      break;
    }
    case 'miningCamp': {
      ground(2, base - 10, W - 4, 13);
      hall(p, 3, base, W * 0.5, H * 0.3, H * 0.28, { windows: 0, door: 9, sd: 5 });
      // ore cart and spoil heaps
      rrect(x, W * 0.6, base - 8, 14, 6.5, 1.2, '#5a4326'); circ(x, W * 0.6 + 3, base - 1, 2.4, '#2c2320'); circ(x, W * 0.6 + 11, base - 1, 2.4, '#2c2320'); circ(x, W * 0.6 + 4, base - 9, 2.6, '#e0b93b'); circ(x, W * 0.6 + 9, base - 9.6, 2.9, '#9b9b96'); circ(x, W * 0.6 + 6.6, base - 10.8, 1.2, '#fff2a8');
      poly(x, [W - 13, base + 2, W - 8, base - 6, W - 2, base + 2], '#8f9094'); poly(x, [W - 8, base - 6, W - 5.6, base - 1, W - 10, base + 1], '#b5b6ba');
      x.fillStyle = color; x.fillRect(3, base - H * 0.3 - 1, W * 0.5, 2.2);
      break;
    }
    case 'barracks': {
      ground(W * 0.56, base - 22, W * 0.42, 26);
      hall(p, 4, base, W * 0.55, H * 0.33, H * 0.34, { windows: 2 });
      meta.flags.push([10, base - H * 0.33 - H * 0.34 - 1, 1]);
      // weapons rack and a training dummy
      const rx = W * 0.66; line(x, rx, base, rx, base - 12, '#6b4a2b', 1.5); line(x, rx + 14, base, rx + 14, base - 12, '#6b4a2b', 1.5); line(x, rx - 1, base - 10, rx + 15, base - 10, '#6b4a2b', 1.4);
      for (let i = 0; i < 3; i++) { line(x, rx + 3 + i * 4, base - 1, rx + 3 + i * 4, base - 16, i === 1 ? '#6b4a2b' : '#c9ced4', 1.3); if (i === 1) poly(x, [rx + 7, base - 19.5, rx + 5.6, base - 16, rx + 8.4, base - 16], '#c9ced4'); }
      const dx = W * 0.82, dy = base - 30; line(x, dx, dy + 14, dx, dy - 4, '#6b4a2b', 1.7); line(x, dx - 6, dy + 1, dx + 6, dy + 1, '#6b4a2b', 1.5); rrect(x, dx - 3.4, dy - 1, 6.8, 9, 2, '#c9a85c'); circ(x, dx, dy - 4.6, 3, '#d8b96a'); circ(x, dx - 5.5, dy + 1.5, 3, color);
      break;
    }
    case 'archeryRange': {
      ground(W * 0.5, base - 30, W * 0.48, 34);
      hall(p, 4, base, W * 0.48, H * 0.3, H * 0.32, { windows: 1 });
      meta.flags.push([9, base - H * 0.62 - 1, 1]);
      // straw butts with painted rings, and a bow stand
      for (const [tx, ty, r] of [[W * 0.68, base - 13, 7], [W * 0.86, base - 27, 6]] as [number, number, number][]) { line(x, tx - r * 0.7, ty + r + 4, tx, ty, '#6b4a2b', 1.5); line(x, tx + r * 0.7, ty + r + 4, tx, ty, '#6b4a2b', 1.5); circ(x, tx, ty, r, '#d8c48a'); circ(x, tx, ty, r * 0.74, '#f2ede0'); circ(x, tx, ty, r * 0.5, '#c8372d'); circ(x, tx, ty, r * 0.26, '#f2ede0'); circ(x, tx, ty, r * 0.1, '#c8372d'); line(x, tx + 1, ty - 1, tx + 6, ty - 5, '#5a3f24', 0.8); }
      x.strokeStyle = '#6b4a2b'; x.lineWidth = 1.3; x.beginPath(); x.arc(W * 0.56, base - 5, 6, -1.2, 1.2); x.stroke(); line(x, W * 0.56 + 2.2, base - 10.6, W * 0.56 + 2.2, base + 0.6, '#e8e2d2', 0.6);
      break;
    }
    case 'stable': {
      ground(W * 0.52, base - 26, W * 0.46, 30);
      hall(p, 4, base, W * 0.5, H * 0.32, H * 0.3, { windows: 0, door: 0 });
      // open stalls with half doors
      for (let i = 0; i < 2; i++) { const sx2 = 8 + i * (W * 0.24); x.fillStyle = '#2c1f14'; x.fillRect(sx2, base - H * 0.3, W * 0.18, H * 0.3); x.fillStyle = '#7a5530'; x.fillRect(sx2, base - H * 0.14, W * 0.18, H * 0.14); x.strokeStyle = '#5a3f24'; x.lineWidth = 0.9; x.strokeRect(sx2 + 0.5, base - H * 0.14 + 0.5, W * 0.18 - 1, H * 0.14 - 1); if (i === 0) { ell(x, sx2 + W * 0.1, base - H * 0.2, 3.4, 2.6, '#6f4e35'); line(x, sx2 + W * 0.1 - 2.4, base - H * 0.22, sx2 + W * 0.1 - 3.4, base - H * 0.27, '#6f4e35', 1.4); } }
      fence(W * 0.56, base - 22, W - 3, base - 22); fence(W - 3, base - 22, W - 3, base + 1); fence(W * 0.56, base + 1, W - 3, base + 1);
      ell(x, W * 0.78, base - 8, 6.5, 3, '#c9a85c'); rrect(x, W * 0.62, base - 6, 7, 4, 1, '#6b4a2b'); x.fillStyle = '#4f6f8f'; x.fillRect(W * 0.62 + 1, base - 5.4, 5, 1.6);
      x.fillStyle = color; x.fillRect(4, base - H * 0.32 - 1, W * 0.5, 2.2);
      break;
    }
    case 'blacksmith': {
      ground(W * 0.58, base - 16, W * 0.4, 20);
      hall(p, 4, base, W * 0.56, H * 0.33, H * 0.33, { windows: 1 });
      // forge with a tall chimney, glowing hearth and an anvil outside
      stone(x, W * 0.66, base - H * 0.66, 11, H * 0.66, '#7e7872', 17); x.fillStyle = '#5f5a55'; x.fillRect(W * 0.66 - 1, base - H * 0.66 - 2, 13, 2.6);
      meta.smoke.push([W * 0.66 + 5.5, base - H * 0.66 - 3]);
      x.fillStyle = '#1c1512'; x.fillRect(W * 0.66 + 2, base - 9, 7, 7); const g = x.createRadialGradient(W * 0.66 + 5.5, base - 5, 0, W * 0.66 + 5.5, base - 5, 5); g.addColorStop(0, '#ffd34a'); g.addColorStop(0.6, '#ff7a1a'); g.addColorStop(1, 'rgba(255,90,20,0)'); x.fillStyle = g; x.fillRect(W * 0.66 + 1, base - 10, 9, 9);
      rrect(x, W * 0.82, base - 6.5, 9, 3, 0.8, '#3a3a3d'); x.fillStyle = '#3a3a3d'; x.fillRect(W * 0.82 + 3, base - 4, 3.4, 4); x.fillRect(W * 0.82 + 1.4, base - 1, 6.4, 1.6);
      x.fillStyle = color; x.fillRect(4, base - H * 0.33 - 1, W * 0.56, 2.2);
      break;
    }
    case 'market': {
      ground(3, base - H * 0.62, W - 6, H * 0.66);
      // three stalls under striped canopies in the faction colour
      for (const [sx2, sy2, sw, alt] of [[5, base - H * 0.34, W * 0.4, '#f2ede0'], [W * 0.5, base - H * 0.4, W * 0.42, '#e8c04a'], [W * 0.24, base, W * 0.5, '#f2ede0']] as [number, number, number, string][]) {
        x.fillStyle = 'rgba(0,0,0,0.2)'; x.fillRect(sx2 + 3, sy2 - 1, sw, 3.5);
        line(x, sx2 + 1, sy2, sx2 + 1, sy2 - 17, '#6b4a2b', 1.5); line(x, sx2 + sw - 1, sy2, sx2 + sw - 1, sy2 - 17, '#6b4a2b', 1.5);
        rrect(x, sx2, sy2 - 8, sw, 5, 1, '#8a6238');
        const n = 6; for (let i = 0; i < n; i++) { poly(x, [sx2 - 2 + (i * (sw + 4)) / n, sy2 - 15, sx2 - 2 + ((i + 1) * (sw + 4)) / n, sy2 - 15, sx2 + 1 + ((i + 1) * (sw - 2)) / n, sy2 - 22, sx2 + 1 + (i * (sw - 2)) / n, sy2 - 22], i % 2 ? alt : color); }
        x.fillStyle = 'rgba(0,0,0,0.18)'; x.fillRect(sx2 - 2, sy2 - 15.6, sw + 4, 1.2);
        for (let i = 0; i < 4; i++) circ(x, sx2 + 4 + (i * (sw - 8)) / 3, sy2 - 9.4, 1.9, ['#c8372d', '#e0b93b', '#7fa84a', '#d98a3a'][i]);
      }
      crate(W - 12, base + 1); rrect(x, 6, base - 5, 6, 6, 2.6, '#cfc4a6');
      break;
    }
    case 'monastery': {
      ground(4, base - 10, W - 8, 13);
      hall(p, 5, base, W * 0.58, H * 0.36, H * 0.36, { windows: 0, door: 8 });
      // tall arched windows, a bell tower and a cross
      for (let i = 0; i < 2; i++) { const wx = 5 + W * 0.58 * (i ? 0.8 : 0.2); x.fillStyle = '#3c5a78'; x.beginPath(); x.moveTo(wx - 2.4, base - H * 0.1); x.lineTo(wx - 2.4, base - H * 0.25); x.arc(wx, base - H * 0.25, 2.4, Math.PI, 0); x.lineTo(wx + 2.4, base - H * 0.1); x.fill(); x.fillStyle = '#e8c04a'; x.fillRect(wx - 0.4, base - H * 0.27, 0.8, H * 0.17); }
      const tw = W * 0.24, th = H * 0.84;
      tower(p, W * 0.68, base, tw, th, st.roofShape === 'turf' ? '#8f7a5c' : '#c4bfb2', { roof: true, slits: 0 });
      const sd = Math.min(5, tw * 0.22), ax = W * 0.68 + tw / 2 + sd / 2, ay = base - th - 4.5 - 14 - tw * 0.22;
      line(x, ax, ay + 1, ax, ay - 9, '#e0c060', 1.8); line(x, ax - 3.4, ay - 5.6, ax + 3.4, ay - 5.6, '#e0c060', 1.8);
      x.fillStyle = '#2c2320'; x.beginPath(); x.arc(W * 0.68 + tw / 2, base - th * 0.76, 3.4, Math.PI, 0); x.fill(); x.fillRect(W * 0.68 + tw / 2 - 3.4, base - th * 0.76, 6.8, 4.4); circ(x, W * 0.68 + tw / 2, base - th * 0.74, 1.9, '#d9b45a');
      x.fillStyle = color; x.fillRect(W * 0.68, base - th * 0.46, tw, 2.4);
      break;
    }
    case 'siegeWorkshop': {
      ground(W * 0.5, base - 24, W * 0.48, 28);
      hall(p, 4, base, W * 0.48, H * 0.34, H * 0.3, { windows: 0, door: 12 });
      // a half-built engine on the yard: frame, wheels and timber
      const fx = W * 0.62; rrect(x, fx, base - 7, 24, 4.4, 1, '#7d5935'); line(x, fx + 5, base - 7, fx + 11, base - 22, '#4f371f', 2); line(x, fx + 17, base - 7, fx + 11, base - 22, '#4f371f', 2); line(x, fx + 11, base - 22, fx + 23, base - 15, '#9a7446', 1.9);
      circ(x, fx + 4, base - 1.5, 3.6, '#4f371f'); circ(x, fx + 4, base - 1.5, 2.2, '#9a7446'); circ(x, fx + 26, base + 0.5, 4.2, '#4f371f'); circ(x, fx + 26, base + 0.5, 2.7, '#9a7446'); circ(x, fx + 26, base + 0.5, 0.9, '#4f371f');
      for (let i = 0; i < 3; i++) rrect(x, W * 0.52, base - 2.4 - i * 2.8, 9, 2.4, 0.5, i % 2 ? '#9a7446' : '#8a6238');
      x.fillStyle = color; x.fillRect(4, base - H * 0.34 - 1, W * 0.48, 2.2);
      break;
    }
  }
}

function paint(type: string, civId: string, color: string): { cv: HTMLCanvasElement; meta: BuildingMeta } {
  const cfg = BUILDINGS[type];
  const w = cfg.w * 32, h = cfg.h * 32;
  const [cv, x] = canvas(w, h + BTOP);
  const meta: BuildingMeta = { flags: [], smoke: [], mill: null };
  drawBuilding({ x, civ: CIVS[civId] ?? CIVS.english, color, meta, W: w, H: h, base: BTOP + h - 3 }, type);
  return { cv, meta };
}

/** Building picture. damage: 0 sound · 1 battered · 2 nearly ruined. */
export function buildingSprite(type: string, civId: string, color: string, damage = 0): HTMLCanvasElement {
  const key = `b|${type}|${civId}|${color}|${damage}`;
  let c = cache.get(key);
  if (c) return c;
  if (damage === 0) {
    const { cv, meta } = paint(type, civId, color);
    metas.set(`${type}|${civId}`, meta);
    c = cv;
  } else {
    // scorch marks, cracks and holes, clipped to the building's own shape
    const src = buildingSprite(type, civId, color, 0);
    const W = src.width / S, H = src.height / S;
    const [d, x] = canvas(W, H);
    x.drawImage(src, 0, 0, W, H);
    if (!BUILDINGS[type].walkable) {
      x.globalCompositeOperation = 'source-atop';
      const n = damage === 1 ? 5 : 11;
      for (let i = 0; i < n; i++) {
        const px = hash(i, type.length) * W, py = BTOP * 0.5 + hash(type.length, i + 3) * (H - BTOP * 0.5), r = 4 + hash(i, 7) * (damage === 1 ? 6 : 10);
        const g = x.createRadialGradient(px, py, 0, px, py, r); g.addColorStop(0, `rgba(20,14,10,${damage === 1 ? 0.55 : 0.8})`); g.addColorStop(1, 'rgba(20,14,10,0)');
        x.fillStyle = g; x.fillRect(px - r, py - r, r * 2, r * 2);
        x.strokeStyle = 'rgba(15,10,8,0.7)'; x.lineWidth = 0.8; x.beginPath(); x.moveTo(px, py);
        let cx = px, cy = py; for (let k = 0; k < 4; k++) { cx += (hash(i * 7 + k, 1) - 0.5) * 9; cy += hash(k, i * 5 + 2) * 6; x.lineTo(cx, cy); } x.stroke();
      }
      if (damage === 2) { x.globalCompositeOperation = 'destination-out'; for (let i = 0; i < 4; i++) { const px = 8 + hash(i, 31) * (W - 16), py = BTOP * 0.4 + hash(41, i) * H * 0.35; x.beginPath(); x.ellipse(px, py, 3 + hash(i, 2) * 4, 2 + hash(2, i) * 3, hash(i, i), 0, 6.3); x.fill(); } }
    }
    c = d;
  }
  cache.set(key, c);
  return c;
}
/** Where a building's flags, chimneys and windmill sails sit (logical sprite pixels). */
export function buildingMeta(type: string, civId: string): BuildingMeta {
  let m = metas.get(`${type}|${civId}`);
  if (!m) { buildingSprite(type, civId, '#888888'); m = metas.get(`${type}|${civId}`)!; }
  return m;
}

/** Construction stages: 0 marked-out foundation · 1 frame and scaffolding · 2 walls up, roof going on. */
export function constructionSprite(type: string, civId: string, color: string, stage: number): HTMLCanvasElement {
  const key = `c|${type}|${civId}|${color}|${stage}`;
  let c = cache.get(key);
  if (c) return c;
  const cfg = BUILDINGS[type];
  const W = cfg.w * 32, H = cfg.h * 32, base = BTOP + H - 3;
  const [cv, x] = canvas(W, H + BTOP);
  const full = buildingSprite(type, civId, color);
  if (cfg.wall || cfg.walkable) {
    // walls and fields simply rise out of the ground
    const f = [0.3, 0.6, 0.85][stage];
    x.globalAlpha = 0.25; x.drawImage(full, 0, 0, W, H + BTOP); x.globalAlpha = 1;
    x.save(); x.beginPath(); x.rect(0, BTOP + H - (H + BTOP * 0.4) * f, W, (H + BTOP) * f); x.clip(); x.drawImage(full, 0, 0, W, H + BTOP); x.restore();
  } else {
    // trampled ground and a stone footing
    x.fillStyle = 'rgba(122,96,62,0.7)'; x.beginPath(); x.roundRect(2, BTOP + 4, W - 4, H - 4, 6); x.fill();
    x.fillStyle = 'rgba(90,70,45,0.5)'; for (let i = 0; i < 26; i++) x.fillRect(4 + hash(i, 5) * (W - 8), BTOP + 6 + hash(5, i) * (H - 8), 2.4, 1.4);
    stone(x, 5, base - 3.5, W - 10, 3.5, '#8f8b82', 2); stone(x, 5, BTOP + 8, W - 10, 3, '#8f8b82', 4); stone(x, 5, BTOP + 8, 3, H - 12, '#86827a', 6); stone(x, W - 8, BTOP + 8, 3, H - 12, '#86827a', 8);
    for (const [px, py] of [[6, base], [W - 6, base], [6, BTOP + 10], [W - 6, BTOP + 10]]) line(x, px, py, px, py - 7, '#6b4a2b', 1.6);
    if (stage >= 1) {
      const f = stage === 1 ? 0.42 : 0.74;
      x.save(); x.beginPath(); x.rect(0, BTOP + H - (H + BTOP) * f, W, (H + BTOP) * f); x.clip(); x.drawImage(full, 0, 0, W, H + BTOP); x.restore();
      // scaffolding poles, ledgers and a ladder
      const topY = BTOP + H - (H + BTOP) * f - 6;
      x.strokeStyle = '#c9a25a'; x.lineWidth = 1.4;
      for (let i = 0; i <= Math.max(2, cfg.w); i++) { const px = 4 + (i * (W - 8)) / Math.max(2, cfg.w); x.beginPath(); x.moveTo(px, base + 1); x.lineTo(px, topY); x.stroke(); }
      x.strokeStyle = '#a8843f'; x.lineWidth = 1.2;
      for (let yy = base - 9; yy > topY; yy -= 11) { x.beginPath(); x.moveTo(3, yy); x.lineTo(W - 3, yy); x.stroke(); }
      x.strokeStyle = '#8a6238'; x.lineWidth = 1; x.beginPath(); x.moveTo(W * 0.3, base + 1); x.lineTo(W * 0.3 + 6, topY + 4); x.moveTo(W * 0.3 + 5, base + 1); x.lineTo(W * 0.3 + 11, topY + 4); x.stroke();
      for (let yy = base - 3; yy > topY + 4; yy -= 4) { const t = (base + 1 - yy) / (base + 1 - topY - 4); x.beginPath(); x.moveTo(W * 0.3 + 6 * t, yy); x.lineTo(W * 0.3 + 5 + 6 * t, yy); x.stroke(); }
    } else {
      // string lines, a spade and a pile of timber
      x.strokeStyle = 'rgba(240,230,200,0.7)'; x.lineWidth = 0.7; x.setLineDash([3, 2]); x.strokeRect(6, BTOP + 10, W - 12, H - 16); x.setLineDash([]);
      for (let i = 0; i < 3; i++) rrect(x, W * 0.55, base - 3 - i * 3, 12, 2.6, 0.6, i % 2 ? '#9a7446' : '#8a6238');
      line(x, W * 0.3, base - 2, W * 0.34, base - 14, '#6b4a2b', 1.4); rrect(x, W * 0.3 - 1.8, base - 3, 3.6, 4.4, 0.8, '#8d9299');
    }
  }
  cache.set(key, cv);
  return cv;
}

// =====================================================================================
// Nature
// =====================================================================================
export const TREE_W = 48, TREE_H = 64; // logical sprite size; the trunk stands at (24, 58)
export const TREE_VARIANTS = 9;
/** A tree. variant 0-8 (broadleaf, birch, conifers), sway -1/0/1 leans the crown with the wind. */
export function treeSprite(variant: number, sway: number, shadow: boolean): HTMLCanvasElement {
  const key = `t|${variant}|${sway}|${shadow}`;
  let c = cache.get(key);
  if (c) return c;
  const [cv, x] = canvas(TREE_W, TREE_H);
  const v = variant % TREE_VARIANTS;
  const bx = 24, by = 58, sw = sway * 1.3;
  const greens = [['#2f6b2e', '#3f8a3c', '#57a24c'], ['#2a6230', '#3a8040', '#4f9a52'], ['#39702a', '#4c8c34', '#6aa646'], ['#2c6a3a', '#3c8a4c', '#56a262'], ['#44682a', '#5c8434', '#7c9c44']];
  if (shadow) { x.fillStyle = 'rgba(0,0,0,0.26)'; x.beginPath(); x.ellipse(bx + 5, by + 1, 13, 4.6, 0, 0, 6.3); x.fill(); }
  if (v >= 6) {
    // conifers: tiers of dark needles
    const h = v === 6 ? 44 : v === 7 ? 36 : 50, g = v === 7 ? ['#24553a', '#2f6b48', '#3f8058'] : ['#1f4f33', '#2a6240', '#38774c'];
    x.fillStyle = '#5a3f24'; x.fillRect(bx - 1.6, by - 9, 3.2, 9);
    const tiers = 4;
    for (let i = 0; i < tiers; i++) {
      const t = i / tiers, w = (16 - i * 3.2) * (v === 8 ? 0.9 : 1), y0 = by - 6 - t * h * 0.78, y1 = y0 - h * 0.36, lean = sw * (0.4 + t);
      poly(x, [bx - w, y0, bx + w, y0, bx + lean, y1], g[i % 2]);
      poly(x, [bx + lean, y1, bx + w, y0, bx + w * 0.25, y0], 'rgba(0,0,0,0.16)');
      poly(x, [bx - w, y0, bx - w * 0.45, y0 - 2, bx + lean - 1, y1 + 2, bx + lean, y1], 'rgba(255,255,255,0.09)');
      x.fillStyle = g[2]; for (let k = 0; k < 4; k++) x.fillRect(bx - w + 2 + k * (w * 0.5), y0 - 1.6, 2, 1.6);
    }
  } else if (v === 5) {
    // birch: pale trunk, light airy crown
    x.fillStyle = '#e4ddcc'; x.fillRect(bx - 1.5, by - 26, 3, 26); x.fillStyle = '#3a3a34'; for (let i = 0; i < 5; i++) x.fillRect(bx - 1.5 + (i % 2) * 1.4, by - 5 - i * 4.6, 1.6, 0.9);
    for (const [ox, oy, r, ci] of [[-6, -30, 7, 0], [6, -32, 7.5, 0], [0, -40, 8.5, 1], [-4, -36, 6, 2], [5, -38, 5, 2]] as number[][]) circ(x, bx + ox + sw * 0.9, by + oy, r, ['#5c9440', '#76ae4e', '#96c466'][ci]);
  } else {
    // broadleaf: trunk with a root flare, layered crown, light from the upper left
    const g = greens[v % greens.length], big = v === 2 || v === 4 ? 1.14 : v === 3 ? 0.9 : 1;
    const th = 15 * big;
    poly(x, [bx - 3.4, by, bx - 1.8, by - th, bx + 1.8, by - th, bx + 3.4, by], '#5a3f24');
    x.fillStyle = 'rgba(0,0,0,0.22)'; x.fillRect(bx + 0.4, by - th, 1.6, th);
    line(x, bx - 0.5, by - th + 2, bx - 5, by - th - 5, '#5a3f24', 1.6); line(x, bx + 0.5, by - th + 1, bx + 5, by - th - 6, '#5a3f24', 1.5);
    const cy = by - th - 11 * big;
    const blobs: number[][] = [[0, 3, 13, 0], [-8, 0, 9, 0], [8, 1, 9.5, 0], [-4, -8, 10, 1], [5, -7, 9.5, 1], [0, -13, 8, 1], [-7, -4, 6, 2], [-2, -12, 5.6, 2], [3, -5, 5, 2]];
    for (const [ox, oy, r, ci] of blobs) circ(x, bx + ox * big + sw * (1 - (oy + 13) / 26), cy + oy * big, r * big, g[ci]);
    x.fillStyle = 'rgba(0,0,0,0.14)'; x.beginPath(); x.ellipse(bx + 5 * big + sw * 0.4, cy + 6 * big, 9 * big, 5 * big, -0.3, 0, 6.3); x.fill();
    for (let i = 0; i < 7; i++) { const a = hash(v, i) * 6.3, d = hash(i, v + 3) * 9 * big; circ(x, bx - 3 + Math.cos(a) * d + sw * 0.8, cy - 6 * big + Math.sin(a) * d * 0.7, 1.5, 'rgba(255,255,255,0.1)'); }
    if (v === 4) for (let i = 0; i < 5; i++) circ(x, bx + (hash(i, 77) - 0.5) * 20, cy + (hash(77, i) - 0.6) * 16, 1.2, '#c8372d'); // an apple tree
  }
  cache.set(key, cv);
  return cv;
}
/** Stump (kind 2) or sapling (kind 3). */
export function groundPlant(kind: number, shadow: boolean): HTMLCanvasElement {
  const key = `gp|${kind}|${shadow}`;
  let c = cache.get(key);
  if (c) return c;
  const [cv, x] = canvas(32, 32);
  if (kind === 2) { if (shadow) ell(x, 17.5, 23, 6, 2.6, 'rgba(0,0,0,0.22)'); poly(x, [11.5, 23, 12.4, 17.6, 19.6, 17.6, 20.5, 23], '#5a3f24'); ell(x, 16, 17.6, 3.7, 2, '#c9a877'); x.strokeStyle = '#a8865a'; x.lineWidth = 0.6; x.beginPath(); x.ellipse(16, 17.6, 2, 1, 0, 0, 6.3); x.stroke(); line(x, 12, 22.6, 10, 24.4, '#5a3f24', 1.2); }
  else { if (shadow) ell(x, 17, 26.5, 4.5, 1.8, 'rgba(0,0,0,0.2)'); line(x, 16, 26.5, 16, 17, '#6b4a2b', 1.4); circ(x, 16, 14.5, 4.6, '#4f9a3f'); circ(x, 13.4, 17.6, 2.8, '#3f8a3c'); circ(x, 18.4, 16.8, 2.6, '#5fae4b'); circ(x, 15, 13, 1.6, 'rgba(255,255,255,0.14)'); }
  cache.set(key, cv);
  return cv;
}

export function nodeSprite(type: string, variant: number, empty: boolean): HTMLCanvasElement {
  const key = `n|${type}|${variant}|${empty}`;
  let c = cache.get(key);
  if (c) return c;
  const [cv, x] = canvas(32, 34);
  ell(x, 17, 28, 13, 4.2, 'rgba(0,0,0,0.26)');
  if (type === 'gold' || type === 'stone') {
    const rock = type === 'gold' ? '#8a7a55' : '#8f9094', hi = type === 'gold' ? '#ad9a6c' : '#b9babe', dk = type === 'gold' ? '#665a3e' : '#6b6c70';
    const pts: [number, number, number][] = [[10, 22, 8.5], [22, 21, 9.5], [16, 14, 8 + (variant % 2)]];
    for (const [cx, cy, r] of pts) {
      const jx = (variant % 3) - 1;
      poly(x, [cx - r, cy + r * 0.75, cx - r * 0.7, cy - r * 0.45, cx + r * 0.05 + jx, cy - r, cx + r, cy - r * 0.25, cx + r * 0.92, cy + r * 0.75], rock);
      poly(x, [cx - r * 0.7, cy - r * 0.45, cx + r * 0.05 + jx, cy - r, cx - r * 0.05, cy + r * 0.1], hi);
      poly(x, [cx + r * 0.05 + jx, cy - r, cx + r, cy - r * 0.25, cx + r * 0.92, cy + r * 0.75, cx + r * 0.2, cy + r * 0.75, cx - r * 0.05, cy + r * 0.1], dk);
    }
    if (type === 'gold') for (const [gx, gy] of [[8, 21], [15, 12.5], [23, 19], [18.5, 23.5], [11.5, 25.5], [25, 24], [13, 17]]) { poly(x, [gx - 2, gy, gx, gy - 2.2, gx + 2, gy, gx, gy + 1.6], '#f2c531'); circ(x, gx - 0.5, gy - 0.7, 0.75, '#fff2a8'); }
    else { x.strokeStyle = 'rgba(255,255,255,0.25)'; x.lineWidth = 0.7; x.beginPath(); x.moveTo(7, 20); x.lineTo(12, 23); x.moveTo(19, 17); x.lineTo(25, 20); x.stroke(); }
  } else if (type === 'berries') {
    const g1 = empty ? '#5d7a45' : '#3f8a3c', g2 = empty ? '#56733f' : '#357a36', g3 = empty ? '#6d8a55' : '#57a24c';
    circ(x, 16, 20, 10, g1); circ(x, 9.5, 22.5, 6.2, g2); circ(x, 22.5, 23, 6.2, g2); circ(x, 13, 15.5, 5, g3); circ(x, 20, 17, 4.2, g3);
    if (!empty) for (const [bx, by] of [[11, 17], [17, 14], [21.5, 19], [14, 23], [20, 25], [9, 23.5], [24.5, 22.5], [16.5, 19.5]]) { circ(x, bx, by, 1.75, '#c8283c'); circ(x, bx - 0.5, by - 0.5, 0.55, '#ff9aa6'); }
  } else {
    ell(x, 16, 23.5, 9.5, 4.6, '#9a5a44', 0.1); ell(x, 14, 22.5, 5, 2.4, '#b7745c');
    x.strokeStyle = '#f1ead9'; x.lineWidth = 1.2; for (let i = 0; i < 4; i++) { x.beginPath(); x.arc(11 + i * 3.4, 23.5, 3.7, 3.5, 5.9); x.stroke(); }
  }
  cache.set(key, cv);
  return cv;
}

/** Small icons for the HUD (resources). */
export function iconDataUrl(kind: string): string {
  const [cv, x] = canvas(16, 16);
  switch (kind) {
    case 'food': circ(x, 8, 9.5, 5.5, '#c8372d'); circ(x, 6.4, 7.8, 1.5, '#ff8a78'); line(x, 8, 4.5, 9.5, 2, '#5a3f24', 1.4); ell(x, 11, 3.4, 2.2, 1.2, '#4f9a3f', -0.5); break;
    case 'wood': rrect(x, 1.5, 5, 13, 7, 3, '#8a6238'); circ(x, 3.6, 8.5, 2.7, '#d9b47c'); circ(x, 3.6, 8.5, 1.1, '#a8865a'); x.fillStyle = 'rgba(0,0,0,0.2)'; x.fillRect(6.5, 7, 7, 0.8); x.fillRect(6.5, 9.6, 7, 0.8); break;
    case 'gold': circ(x, 6, 10, 4.2, '#f2c531'); circ(x, 11, 7, 3.7, '#e0b020'); circ(x, 4.8, 8.6, 1.2, '#fff2a8'); circ(x, 10, 5.8, 1, '#fff2a8'); break;
    case 'stone': poly(x, [2, 13, 4, 5, 10, 3, 14, 8, 13, 13], '#9b9c9f'); poly(x, [4, 5, 10, 3, 8, 8.5], '#c9cacd'); poly(x, [10, 3, 14, 8, 13, 13, 9, 13, 8, 8.5], '#7a7b7f'); break;
    case 'pop': circ(x, 8, 5, 3, '#e2b48c'); rrect(x, 3.5, 8.5, 9, 6.5, 3, '#d8cdb8'); break;
  }
  return cv.toDataURL();
}

/** Soft elliptical ground shadow shared by every unit. */
export function shadowBlob(): HTMLCanvasElement {
  let c = cache.get('shadow');
  if (c) return c;
  const [cv, x] = canvas(32, 14);
  const g = x.createRadialGradient(0, 0, 0, 0, 0, 15);
  g.addColorStop(0, 'rgba(0,0,0,0.42)'); g.addColorStop(0.6, 'rgba(0,0,0,0.2)'); g.addColorStop(1, 'rgba(0,0,0,0)');
  x.fillStyle = g; x.translate(16, 7); x.scale(1, 0.42); x.beginPath(); x.arc(0, 0, 15, 0, 6.3); x.fill();
  c = cv;
  cache.set('shadow', c);
  return c;
}
