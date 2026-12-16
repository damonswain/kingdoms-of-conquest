// Original procedural sprites, drawn once with Canvas primitives and cached.
//
// Units live in atlases: one canvas per (type, colour, rank, tool) holding every animation
// frame for both facings, so a whole army draws from a handful of textures. Soldiers keep
// their faction colour (tunic, shield, caparison) at every rank; veterans add bronze,
// silver or gold helmets, pauldrons, weapon metal, trim, capes and plumes on top.
import { UNITS } from '../config/units';
import { BUILDINGS } from '../config/buildings';
import { CIVS } from '../config/civilizations';
import { RANK_COLORS } from '../config/veterans';

import { type Ctx, S, canvas, shade, line, circ, ell, rrect, poly, hash, masonry } from './materials';
import { BTOP, drawBuilding, type BuildingMeta } from './buildingArt';

export { shade, BTOP };
export type { BuildingMeta };

const cache = new Map<string, HTMLCanvasElement>();

// =====================================================================================
// Units
// =====================================================================================
export const UCELL = 46; // logical size of one atlas cell
export const UFEET = { x: 23, y: 39 }; // where the unit stands inside a cell
/** Frames: 0 idle · 1-4 walk · 5 wind-up · 6 strike · 7 recover · 8 fallen · 9 idle, breathing in. */
export const UFRAMES = 10;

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

interface Pose { leg: number; act: number; bob: number; breath: number }
function poseOf(frame: number): Pose {
  if (frame >= 1 && frame <= 4) { const s = [1, 0.35, -1, -0.35][frame - 1]; return { leg: s, act: 0, bob: frame % 2 ? 0 : -0.7, breath: 0 }; }
  if (frame >= 5 && frame <= 7) return { leg: 0.25, act: frame - 4, bob: frame === 6 ? 0.6 : 0, breath: 0 };
  return { leg: 0, act: 0, bob: 0, breath: frame === 9 ? 0.7 : 0 };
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
  const dk = shade(hc, -0.34), lt = shade(hc, 0.16), mane = kind === 'royal' ? '#cfc6b2' : shade(hc, -0.5);
  const by = (down ? -5 : -13) - pose.breath * 0.4;
  if (!down) {
    // legs: a rolling gait built from the walk cycle, with knees, fetlocks and hooves
    const s = pose.leg;
    const leg = (lx: number, sw: number, far: boolean) => {
      const c = far ? dk : hc, kx = lx + sw * 2.3, ky = -6.4, fx = kx + sw * 2.9 - 0.5;
      line(x, lx, -10.8, kx, ky, c, far ? 2.2 : 2.6); line(x, kx, ky, fx, -1.2, c, far ? 1.7 : 1.9);
      if (!far) line(x, lx - 0.5, -10.4, kx - 0.5, ky, lt, 0.6);
      line(x, fx - 0.9, -0.5, fx + 1.1, -0.5, '#231a14', 2);
    };
    leg(-6.5, -s, true); leg(6.5, s, true); leg(-8.4, s, false); leg(8.4, -s, false);
  }
  // barrel, hindquarters and chest
  ell(x, 0, by, 11.4, 5.5, hc); ell(x, -6.6, by - 1.2, 5.8, 5, hc); ell(x, 7, by - 0.6, 4.8, 5, hc);
  ell(x, 0.5, by + 2.8, 10, 2.6, dk); // belly in shade
  ell(x, -6.6, by - 3.4, 3.6, 1.7, lt); ell(x, 2, by - 3.8, 6, 1.3, lt);
  // neck, head and ears
  poly(x, [5.5, by - 4.6, 10.4, by - 13.4, 14.4, by - 12.2, 13.4, by - 3.6, 9, by + 1.4], hc);
  poly(x, [9.6, by - 2.2, 13.4, by - 3.6, 14, by - 8, 12, by - 5], dk);
  poly(x, [10.2, by - 13.8, 14.6, by - 13.2, 18.6, by - 9.6, 18.4, by - 7.2, 15.6, by - 6.4, 12.2, by - 8.6], hc);
  poly(x, [15.6, by - 6.4, 18.4, by - 7.2, 18.6, by - 9, 16.4, by - 8.2], dk);
  poly(x, [10.6, by - 13.4, 10.2, by - 16.6, 12, by - 14], hc); poly(x, [12.2, by - 13.6, 12.6, by - 16.4, 13.8, by - 13.4], dk);
  circ(x, 15, by - 10.6, 0.7, '#120d0a'); circ(x, 17.8, by - 8.3, 0.4, '#120d0a');
  // mane and tail
  x.strokeStyle = mane; x.lineWidth = 2.1; x.beginPath(); x.moveTo(6.4, by - 5); x.quadraticCurveTo(8, by - 10, 10.8, by - 13.6); x.stroke();
  x.lineWidth = 2.3; x.beginPath(); x.moveTo(-11.6, by - 2.6); x.quadraticCurveTo(-15.5 - pose.leg, by - 1, -15 - pose.leg * 1.6, by + 6); x.stroke();
  x.lineWidth = 1; x.beginPath(); x.moveTo(-12, by - 1.6); x.quadraticCurveTo(-14 - pose.leg, by + 1, -13.2 - pose.leg * 1.6, by + 6.4); x.stroke();
  if (kind === 'war' || kind === 'royal') {
    // caparison in the faction colour, trimmed for higher ranks
    x.fillStyle = color; x.beginPath(); x.moveTo(-10.8, by - 4); x.lineTo(8, by - 4); x.lineTo(9, by + 5.4); x.lineTo(4.4, by + 7.2); x.lineTo(-0.8, by + 5.4); x.lineTo(-6, by + 7.2); x.lineTo(-11.8, by + 5.4); x.closePath(); x.fill();
    x.fillStyle = shade(color, -0.3); x.beginPath(); x.moveTo(-11.5, by + 2); x.lineTo(8.8, by + 2); x.lineTo(9, by + 5.4); x.lineTo(4.4, by + 7.2); x.lineTo(-0.8, by + 5.4); x.lineTo(-6, by + 7.2); x.lineTo(-11.8, by + 5.4); x.closePath(); x.fill();
    x.fillStyle = 'rgba(255,255,255,0.75)'; x.fillRect(-4.6, by - 1.6, 1.3, 4.6); x.fillRect(-6.4, by - 0.1, 4.9, 1.3);
    if (kind === 'royal') { x.fillStyle = '#f3e7b8'; x.fillRect(-10.8, by - 4, 18.8, 1.2); poly(x, [10.6, by - 13.2, 14.6, by - 12, 13.2, by - 5.6, 9.4, by - 2.4], color); x.fillStyle = '#f3e7b8'; x.fillRect(10.4, by - 9, 3.6, 0.9); }
    if (rank >= 2) { x.fillStyle = rc; x.fillRect(-10.8, by - 4, 18.8, 1.3); }
    if (rank >= 3) { x.fillStyle = rc; x.fillRect(-11.6, by + 4.6, 20.4, 0.9); }
  } else {
    rrect(x, -4.6, by - 5.2, 8.8, 5.6, 1.4, kind === 'scout' ? '#6a4d33' : color); x.fillStyle = 'rgba(0,0,0,0.2)'; x.fillRect(-4.6, by - 1.4, 8.8, 1.8);
    if (rank >= 1) { x.fillStyle = rc; x.fillRect(-4.6, by - 5.2, 8.8, 1); }
  }
  // bridle and reins
  line(x, 14.4, by - 12.6, 16.6, by - 7, '#2a211c', 0.7); line(x, 12.4, by - 9.4, 15.6, by - 10.4, '#2a211c', 0.6);
  line(x, 15.8, by - 7.6, 3.5, by - 6.4, '#2a211c', 0.7);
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
  const hipY = by - 10 * k, shY = by - 20.5 * k - pose.breath;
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
    // far leg first and darker, so the stride reads
    line(x, -1.7, hipY, -1.7 - s, by - 1.4, shade(legc, -0.28), 3); line(x, 1.7, hipY, 1.7 + s, by - 1.4, legc, 3);
    line(x, 1.2, hipY + 0.6, 1.2 + s, by - 2, 'rgba(255,255,255,0.22)', 0.7);
    line(x, -1.7 - s, by - 2.2, -1.7 - s, by - 0.9, BOOT, 3.2); line(x, 1.7 + s, by - 2.2, 1.7 + s, by - 0.9, BOOT, 3.2);
    line(x, -1.7 - s - 0.4, by - 0.4, -1.7 - s + 2, by - 0.4, BOOT, 2); line(x, 1.7 + s - 0.4, by - 0.4, 1.7 + s + 2, by - 0.4, BOOT, 2);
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
    x.fillStyle = shade(color, -0.12); x.fillRect(-tw / 2 + lean * 0.5, hipY - 1.3, tw, 2.9); // tunic skirt
    x.fillStyle = '#3a2a1a'; x.fillRect(-tw / 2 + lean * 0.5, hipY - 2.6, tw, 1.4); // belt
    x.fillStyle = rank > 0 ? rc : '#c9a24a'; x.fillRect(-0.9 + lean * 0.5, hipY - 2.8, 1.8, 1.8); // buckle
    if (rank >= 1) { x.fillStyle = rc; x.fillRect(-tw / 2 + lean * 0.5, hipY + 0.9, tw, 0.9); } // hem in the rank metal
    if (rank >= 2) { x.fillStyle = rc; x.fillRect(-tw / 2 + lean * 0.5, shY + 0.6, tw, 1.3); }
    // the side away from the light
    x.fillStyle = 'rgba(0,0,0,0.17)'; x.fillRect(tw * 0.18 + lean * 0.5, shY + 1, tw * 0.32, hipY - shY + 0.6);
    x.fillStyle = 'rgba(255,255,255,0.13)'; x.fillRect(-tw / 2 + lean * 0.5, shY + 1.4, 1.1, hipY - shY - 4);
  }
  // shield on the back arm: always the faction colour, rimmed in the rank metal
  if (L.shield) {
    const sx = tx - 2.6, sy = shY + 7.5, rim = rank > 0 ? rc : '#e9e4d8';
    if (L.shield === 'round') { circ(x, sx, sy, 5, rim); circ(x, sx, sy, 3.9, color); circ(x, sx, sy, 1.3, rank > 0 ? rc : '#c9ced4'); }
    else {
      const w = L.shield === 'heater' ? 5 : 4.4, h = L.shield === 'kite' ? 8 : 6.4;
      poly(x, [sx - w, sy - 5, sx + w, sy - 5, sx + w, sy + 1.2, sx, sy + h, sx - w, sy + 1.2], rim);
      poly(x, [sx - w + 1.1, sy - 3.9, sx + w - 1.1, sy - 3.9, sx + w - 1.1, sy + 0.8, sx, sy + h - 1.7, sx - w + 1.1, sy + 0.8], color);
      x.fillStyle = 'rgba(255,255,255,0.85)'; x.fillRect(sx - 0.55, sy - 3.4, 1.1, h + 0.6); x.fillRect(sx - w + 1.6, sy - 1.6, w * 2 - 3.2, 1.1);
      x.fillStyle = 'rgba(0,0,0,0.18)'; x.beginPath(); x.moveTo(sx, sy - 3.9); x.lineTo(sx + w - 1.1, sy - 3.9); x.lineTo(sx + w - 1.1, sy + 0.8); x.lineTo(sx, sy + h - 1.7); x.fill();
      if (rank > 0) circ(x, sx, sy - 1.1, 1.1, rc);
    }
  }
  // head
  const hcx = lean * 0.7, hcy = shY - 3.5;
  x.fillStyle = shade(SKIN, -0.18); x.fillRect(hcx - 1.4, hcy + 2.6, 2.8, 2); // neck
  circ(x, hcx, hcy, 3.7, SKIN);
  x.fillStyle = 'rgba(120,70,40,0.22)'; x.beginPath(); x.arc(hcx, hcy, 3.7, -0.3, 1.9); x.lineTo(hcx + 0.6, hcy + 0.6); x.fill(); // jaw in shade
  if (L.helm !== 'great') { circ(x, hcx + 1.7, hcy - 0.2, 0.6, '#2a1d14'); if (L.helm !== 'coif') line(x, hcx + 0.8, hcy + 1.9, hcx + 2.4, hcy + 1.8, 'rgba(90,50,30,0.7)', 0.5); }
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
  const armc = L.robe ? '#6f5237' : ac || shade(color, 0.08);
  line(x, tw / 2 - 1.2 + lean * 0.5, shY + 2.2, hx, hy, armc, 2.7);
  line(x, tw / 2 - 1.6 + lean * 0.5, shY + 1.8, (tw / 2 - 1.6 + lean * 0.5 + hx) / 2, (shY + 1.8 + hy) / 2 - 0.5, 'rgba(255,255,255,0.2)', 0.7);
  circ(x, hx, hy, 1.5, SKIN); circ(x, hx + 0.3, hy + 0.4, 0.8, shade(SKIN, -0.15));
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
  // a dark outline around every frame, so a soldier stands out from whatever is behind him
  const outlined = (src: HTMLCanvasElement) => {
    const [sil, sx] = canvas(UCELL * UFRAMES, UCELL * 2);
    sx.setTransform(1, 0, 0, 1, 0, 0);
    sx.drawImage(src, 0, 0);
    sx.globalCompositeOperation = 'source-in'; sx.fillStyle = '#17110b'; sx.fillRect(0, 0, sil.width, sil.height);
    const [o, ox] = canvas(UCELL * UFRAMES, UCELL * 2);
    ox.setTransform(1, 0, 0, 1, 0, 0);
    ox.globalAlpha = 0.6;
    // cell by cell, so the outline of one frame never leaks into the next
    const cell = UCELL * S;
    for (let face = 0; face < 2; face++) for (let f = 0; f < UFRAMES; f++) {
      ox.save(); ox.beginPath(); ox.rect(f * cell, face * cell, cell, cell); ox.clip();
      for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]]) ox.drawImage(sil, f * cell, face * cell, cell, cell, f * cell + dx, face * cell + dy, cell, cell);
      ox.restore();
    }
    ox.globalAlpha = 1; ox.drawImage(src, 0, 0);
    return o;
  };
  c = UNITS[type]?.cls === 'animal' ? cv : outlined(cv);
  if (rank === 3 && glow) {
    // a soft golden halo makes Gold veterans unmistakable in a crowd
    const base = c;
    const [g, gx] = canvas(UCELL * UFRAMES, UCELL * 2);
    gx.setTransform(1, 0, 0, 1, 0, 0);
    gx.shadowColor = 'rgba(255,208,64,0.95)'; gx.shadowBlur = 4 * S;
    gx.drawImage(base, 0, 0);
    gx.shadowBlur = 0; gx.drawImage(base, 0, 0);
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
// Buildings (the drawing itself lives in buildingArt.ts)
// =====================================================================================
const metas = new Map<string, BuildingMeta>();
/** How far a building's shadow canvas reaches past the right-hand edge of its footprint (logical pixels). */
export const SHADOW_PAD = 72;
const SHADOW_SHEAR = 0.6, SHADOW_FLAT = 0.2;

function paint(type: string, civId: string, color: string, variant: string): { cv: HTMLCanvasElement; meta: BuildingMeta; shadow: HTMLCanvasElement } {
  const cfg = BUILDINGS[type];
  const w = cfg.w * 32, h = cfg.h * 32, base = BTOP + h - 3;
  const [ground, g] = canvas(w, h + BTOP);
  const [body, x] = canvas(w, h + BTOP);
  const meta: BuildingMeta = { flags: [], smoke: [], mill: null };
  drawBuilding({ x, g, civ: CIVS[civId] ?? CIVS.english, color, meta, W: w, H: h, base }, type, variant);
  // the cast shadow: the structure's silhouette laid over to the right along the ground
  const [shadow, sx] = canvas(w + SHADOW_PAD, h + BTOP, 1);
  if (!cfg.walkable) {
    sx.save();
    sx.transform(1, 0, -SHADOW_SHEAR, SHADOW_FLAT, SHADOW_SHEAR * base, base * (1 - SHADOW_FLAT));
    sx.drawImage(body, 0, 0, w, h + BTOP);
    sx.restore();
    sx.globalCompositeOperation = 'source-in'; sx.fillStyle = '#0b0d14'; sx.fillRect(0, 0, w + SHADOW_PAD, h + BTOP);
  }
  g.setTransform(1, 0, 0, 1, 0, 0); g.drawImage(body, 0, 0);
  return { cv: ground, meta, shadow };
}

/** The shadow a finished building throws on the ground. Draw it at the sprite's origin, SHADOW_PAD wider, before any building. */
export function buildingShadow(type: string, civId: string, variant = ''): HTMLCanvasElement {
  const key = `bs|${type}|${civId}|${variant}`;
  let c = cache.get(key);
  if (!c) { buildingSprite(type, civId, '#888888', 0, variant); c = cache.get(key)!; }
  return c;
}

/** Building picture. damage: 0 sound · 1 battered · 2 nearly ruined. variant: wall orientation ('h', 'v' or 'x'). */
export function buildingSprite(type: string, civId: string, color: string, damage = 0, variant = ''): HTMLCanvasElement {
  const key = `b|${type}|${civId}|${color}|${damage}|${variant}`;
  let c = cache.get(key);
  if (c) return c;
  if (damage === 0) {
    const { cv, meta, shadow } = paint(type, civId, color, variant || 'h');
    metas.set(`${type}|${civId}`, meta);
    if (!cache.has(`bs|${type}|${civId}|${variant}`)) cache.set(`bs|${type}|${civId}|${variant}`, shadow);
    c = cv;
  } else {
    // scorch marks, cracks and holes, clipped to the building's own shape
    const src = buildingSprite(type, civId, color, 0, variant);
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
    masonry(x, 5, base - 3.5, W - 10, 3.5, '#8f8b82', 2, 3.5); masonry(x, 5, BTOP + 8, W - 10, 3, '#8f8b82', 4, 3); masonry(x, 5, BTOP + 8, 3, H - 12, '#86827a', 6, 3.4); masonry(x, W - 8, BTOP + 8, 3, H - 12, '#86827a', 8, 3.4);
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
export const TREE_W = 64, TREE_H = 88; // logical sprite size
/** Where the trunk meets the ground inside the sprite. */
export const TREE_FOOT = { x: 28, y: 80 };
export const TREE_VARIANTS = 11;

/** Foliage: three tones of overlapping leaf clumps, lit from the upper left, with a shaded underside and leaf speckle. */
function crown(x: Ctx, cx: number, cy: number, rx: number, ry: number, g: string[], seed: number, sw: number) {
  const [tc, t] = canvas(TREE_W, TREE_H);
  const lean = (y: number) => sw * (1 - Math.max(0, Math.min(1, (y - (cy - ry)) / (ry * 2)))) * 1.5;
  const clumps = (n: number, spread: number, r0: number, r1: number, dx: number, dy: number, col: string, k: number) => {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 6.283 + hash(seed + i, k) * 1.4, d = Math.sqrt(hash(i + 3, seed + k)) * spread;
      const by = cy + dy + Math.sin(a) * d * ry;
      circ(t, cx + dx + Math.cos(a) * d * rx + lean(by), by, r0 + hash(seed + i * 3, k + 7) * (r1 - r0), col);
    }
  };
  const rr = Math.max(rx, ry * 0.6); // clump size: tall narrow crowns still need full clumps
  t.fillStyle = g[0]; t.beginPath(); t.ellipse(cx + lean(cy), cy, rx * 0.72, ry * 0.78, 0, 0, 6.3); t.fill();
  clumps(11, 0.74, rr * 0.36, rr * 0.52, 0, 0, g[0], 1);
  // the underside and the right-hand side fall into shade
  t.globalCompositeOperation = 'source-atop';
  t.fillStyle = 'rgba(0,0,0,0.2)'; t.beginPath(); t.ellipse(cx + rx * 0.3, cy + ry * 0.45, rx * 1.1, ry * 0.75, -0.3, 0, 6.3); t.fill();
  clumps(10, 0.62, rr * 0.26, rr * 0.4, -rx * 0.12, -ry * 0.16, g[1], 2);
  clumps(9, 0.5, rr * 0.16, rr * 0.28, -rx * 0.24, -ry * 0.32, g[2], 3);
  // leaves: flecks of shadow between the clumps and of light on top of them
  for (let i = 0; i < 90; i++) {
    const a = hash(seed + i, 21) * 6.283, d = Math.sqrt(hash(i, seed + 23)) * 0.98, px = cx + Math.cos(a) * d * rx, py = cy + Math.sin(a) * d * ry;
    const lit = hash(i, seed + 29) > 0.5 + (px - cx) / (rx * 4) + (py - cy) / (ry * 4);
    t.fillStyle = lit ? 'rgba(214,236,150,0.3)' : 'rgba(12,40,16,0.3)';
    t.beginPath(); t.ellipse(px + lean(py), py, 1.5, 0.9, hash(i, 31) * 3, 0, 6.3); t.fill();
  }
  const hl = t.createRadialGradient(cx - rx * 0.4, cy - ry * 0.5, 0, cx - rx * 0.4, cy - ry * 0.5, rx * 1.1);
  hl.addColorStop(0, 'rgba(255,255,200,0.2)'); hl.addColorStop(1, 'rgba(255,255,200,0)');
  t.fillStyle = hl; t.fillRect(0, 0, TREE_W, TREE_H);
  t.globalCompositeOperation = 'source-over';
  x.drawImage(tc, 0, 0, TREE_W, TREE_H);
}

/** A tree. variant 0-10 (oaks, beech, apple, birch, pines, poplar, golden ash); sway -1/0/1 leans the crown with the wind. */
export function treeSprite(variant: number, sway: number, shadow: boolean): HTMLCanvasElement {
  const key = `t|${variant}|${sway}|${shadow}`;
  let c = cache.get(key);
  if (c) return c;
  const [cv, x] = canvas(TREE_W, TREE_H);
  const v = variant % TREE_VARIANTS;
  const bx = TREE_FOOT.x, by = TREE_FOOT.y, sw = sway;
  const greens = [['#255a26', '#377d33', '#5a9f45'], ['#22522b', '#34763b', '#519a4e'], ['#2f5f22', '#47822e', '#6ea642'], ['#235a34', '#357c47', '#55a05e'], ['#3a5c24', '#56802f', '#7ea044']];
  const trunk = (h: number, w: number, col: string, dk: string) => {
    poly(x, [bx - w - 2.2, by, bx - w * 0.72, by - h * 0.3, bx - w * 0.6, by - h, bx + w * 0.6, by - h, bx + w * 0.72, by - h * 0.3, bx + w + 2.4, by], col);
    poly(x, [bx + w * 0.1, by - h, bx + w * 0.6, by - h, bx + w * 0.72, by - h * 0.3, bx + w + 2.4, by, bx + w * 0.3, by], dk);
    x.strokeStyle = 'rgba(30,18,8,0.35)'; x.lineWidth = 0.5; for (let i = 0; i < 3; i++) { x.beginPath(); x.moveTo(bx - w * 0.4 + i * w * 0.4, by - 1); x.lineTo(bx - w * 0.3 + i * w * 0.34, by - h + 1); x.stroke(); }
    line(x, bx - w * 0.9, by - 0.5, bx - w - 3.6, by + 0.8, col, 1.3); line(x, bx + w, by - 0.5, bx + w + 3.6, by + 0.6, dk, 1.3);
  };
  if (v >= 6 && v <= 8) {
    // conifers: drooping tiers of boughs around a straight stem
    const h = v === 6 ? 56 : v === 7 ? 44 : 66, w0 = v === 8 ? 13 : v === 7 ? 13.5 : 15;
    const g = v === 7 ? ['#1f4d36', '#2c6646', '#3f8358'] : v === 8 ? ['#183f2c', '#235438', '#326e49'] : ['#1b4630', '#28603e', '#3a7c4f'];
    if (shadow) ell(x, bx + 10, by + 1, 16, 4.6, 'rgba(0,0,0,0.24)');
    x.fillStyle = '#4d3520'; x.fillRect(bx - 1.7, by - 11, 3.4, 11); x.fillStyle = 'rgba(0,0,0,0.25)'; x.fillRect(bx + 0.3, by - 11, 1.4, 11);
    const tiers = v === 7 ? 5 : 6;
    for (let i = 0; i < tiers; i++) {
      const t = i / tiers, hw = w0 * (1 - t * 0.8), y0 = by - 7 - t * h * 0.8, y1 = y0 - h * 0.3, lean = sw * (0.5 + t * 1.6), n = Math.max(3, Math.round(hw / 2.6));
      const pts: number[] = [bx + lean, y1, bx - hw, y0 + 1.5];
      for (let k = 0; k <= n * 2; k++) pts.push(bx - hw + (hw * 2 * k) / (n * 2), y0 + (k % 2 ? -1.6 : 2.4) + hash(v * 9 + i, k) * 1.2);
      pts.push(bx + hw, y0 + 1.5);
      poly(x, pts, g[0]);
      poly(x, [bx + lean, y1, bx - hw, y0 + 1.5, bx - hw * 0.25, y0 + 0.5, bx + lean - 0.5, y1 + 3], g[1]);
      poly(x, [bx + lean, y1 + 1, bx - hw * 0.72, y0 - 1.5, bx - hw * 0.5, y0 - 2.4], g[2]);
      poly(x, [bx + lean, y1, bx + hw, y0 + 1.5, bx + hw * 0.3, y0 + 1], 'rgba(0,0,0,0.2)');
      x.fillStyle = 'rgba(0,0,0,0.22)'; x.fillRect(bx - hw * 0.7, y0 + 2.2, hw * 1.5, 1);
      x.strokeStyle = 'rgba(190,225,170,0.22)'; x.lineWidth = 0.5; for (let k = 0; k < 4; k++) { const fx = bx - hw * 0.8 + hash(i, k + v) * hw * 1.1; x.beginPath(); x.moveTo(fx, y0 - 1); x.lineTo(fx + 1.4, y0 - 4.4); x.stroke(); }
    }
  } else if (v === 5) {
    // birch: a pale, banded trunk and a light, airy crown
    if (shadow) ell(x, bx + 9, by + 1, 14, 4.2, 'rgba(0,0,0,0.2)');
    poly(x, [bx - 2.6, by, bx - 1.4, by - 36, bx + 1.4, by - 36, bx + 2.8, by], '#e8e1d0'); x.fillStyle = 'rgba(0,0,0,0.16)'; x.fillRect(bx + 0.4, by - 36, 1.4, 36);
    x.fillStyle = '#34322c'; for (let i = 0; i < 7; i++) x.fillRect(bx - 1.6 + (i % 2) * 1.6, by - 4 - i * 4.6, 1.7, 0.9);
    line(x, bx, by - 28, bx - 6, by - 36, '#d9d2c0', 1.1); line(x, bx, by - 31, bx + 6, by - 38, '#cfc8b6', 1.1);
    crown(x, bx, by - 48, 13, 17, ['#4d8a34', '#74ac48', '#a6cf68'], 55, sw);
  } else if (v === 9) {
    // poplar: tall and narrow
    if (shadow) ell(x, bx + 9, by + 1, 13, 4, 'rgba(0,0,0,0.22)');
    trunk(18, 2.2, '#5b4226', '#3f2d19');
    crown(x, bx, by - 44, 10.5, 28, ['#2a5d2a', '#3f8236', '#62a44a'], 91, sw);
  } else {
    // broadleaf: a flared trunk with a fork, and a broad layered crown
    const golden = v === 10;
    const g = golden ? ['#7a7a24', '#a39a2e', '#cfc24c'] : greens[v % greens.length];
    const big = v === 2 ? 1.14 : v === 3 ? 0.86 : v === 4 ? 0.94 : 1;
    const th = 19 * big, rx = (v === 0 || v === 2 ? 20 : 17) * big, ry = (v === 1 ? 18 : 16) * big;
    if (shadow) ell(x, bx + 12 * big, by + 1.5, 19 * big, 5.6 * big, 'rgba(0,0,0,0.24)');
    trunk(th, 2.9 * big, '#5f4428', '#402d1a');
    line(x, bx - 0.4, by - th + 3, bx - 7 * big, by - th - 7 * big, '#5f4428', 2); line(x, bx + 0.6, by - th + 2, bx + 7 * big, by - th - 8 * big, '#402d1a', 1.9);
    const cy = by - th - ry * 0.72;
    crown(x, bx, cy, rx, ry, g, v * 17 + 3, sw);
    if (v === 4) for (let i = 0; i < 9; i++) { const ax = bx + (hash(i, 77) - 0.5) * rx * 1.5, ay = cy + (hash(77, i) - 0.45) * ry * 1.3; circ(x, ax, ay, 1.35, '#c5302a'); circ(x, ax - 0.4, ay - 0.4, 0.45, '#ff9a8a'); } // an apple tree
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
    // angular lumps with a lit and a shaded face; gold carries bright seams and nuggets, stone shows squared quarry blocks
    const gold = type === 'gold';
    const base = gold ? [126, 108, 76] : [176, 177, 180];
    const c = (f: number) => `rgb(${Math.min(255, Math.round(base[0] * f))},${Math.min(255, Math.round(base[1] * f))},${Math.min(255, Math.round(base[2] * f))})`;
    const lump = (cx: number, by: number, w: number, h: number, k: number) => {
      const j = (n: number) => (hash(variant * 7 + k, n) - 0.5) * w * 0.3;
      const px = cx + j(1) * 0.8, py = by - h;
      poly(x, [cx - w, by, cx - w * 0.8 + j(2), by - h * 0.5, px, py, cx + w * 0.7 + j(3), by - h * 0.55, cx + w, by, cx, by + h * 0.12], c(0.84));
      poly(x, [cx - w, by, cx - w * 0.8 + j(2), by - h * 0.5, px, py, cx - w * 0.1, by - h * 0.3, cx - w * 0.2, by + h * 0.08], c(1.16));
      poly(x, [px, py, cx + w * 0.7 + j(3), by - h * 0.55, cx + w, by, cx, by + h * 0.12, cx - w * 0.1, by - h * 0.3], c(0.6));
      poly(x, [cx - w * 0.8 + j(2), by - h * 0.5, px, py, px - w * 0.08, py + h * 0.22], c(1.34));
      x.strokeStyle = 'rgba(30,26,20,0.4)'; x.lineWidth = 0.6; x.beginPath(); x.moveTo(px, py); x.lineTo(cx - w * 0.1, by - h * 0.3); x.lineTo(cx - w * 0.2, by + h * 0.08); x.stroke();
    };
    const V = variant % 3;
    lump(9 + V, 25, 7.5, 10 + V, 1); lump(23, 26, 8, 11, 2); lump(15.5, 22, 9, 15 + (V === 1 ? 2 : 0), 3); lump(7, 28.5, 4, 5, 4); lump(26.5, 29, 3.6, 4.4, 5);
    if (gold) {
      // seams of ore along the facets, loose nuggets and a few glints
      const seam = (x1: number, y1: number, x2: number, y2: number) => { line(x, x1, y1, x2, y2, '#b8860b', 2.2); line(x, x1, y1 - 0.3, x2, y2 - 0.3, '#f2c531', 1.5); line(x, x1 + 0.4, y1 - 0.7, (x1 + x2) / 2, (y1 + y2) / 2 - 0.7, '#fff2a8', 0.6); };
      seam(10.5, 12.5, 15, 16.5); seam(17, 11, 21, 15); seam(5, 19.5, 9.5, 21.5); seam(21, 19, 26.5, 21.5); seam(12, 20, 16.5, 23);
      for (const [gx, gy, r] of [[8, 26.5, 1.7], [19, 27.5, 1.9], [27, 26.5, 1.4], [13.5, 28.5, 1.3], [23.5, 24.5, 1.2]]) { poly(x, [gx - r, gy, gx - r * 0.2, gy - r * 1.1, gx + r, gy - r * 0.2, gx + r * 0.5, gy + r * 0.8], '#e9b824'); poly(x, [gx - r, gy, gx - r * 0.2, gy - r * 1.1, gx, gy], '#ffe680'); }
      for (const [gx, gy] of [[14, 13.5], [20, 13], [24, 20.5], [8, 20.6]]) { x.fillStyle = '#ffffff'; x.fillRect(gx - 0.3, gy - 1.3, 0.6, 2.6); x.fillRect(gx - 1.3, gy - 0.3, 2.6, 0.6); }
    } else {
      // a couple of dressed blocks lie ready beside the face
      const block = (bx: number, by: number, w: number, h: number) => { poly(x, [bx, by - h, bx + w, by - h, bx + w + 2, by - h - 1.6, bx + 2, by - h - 1.6], '#e2e3e5'); x.fillStyle = '#c3c4c8'; x.fillRect(bx, by - h, w, h); poly(x, [bx + w, by - h, bx + w + 2, by - h - 1.6, bx + w + 2, by - 1.6, bx + w, by], '#8e8f94'); x.strokeStyle = 'rgba(40,40,46,0.35)'; x.lineWidth = 0.5; x.strokeRect(bx + 0.25, by - h + 0.25, w - 0.5, h - 0.5); };
      block(3, 30.5, 7, 4.4); block(19.5, 31, 8, 4.6); block(11.5, 31.5, 6, 3.6);
      x.strokeStyle = 'rgba(255,255,255,0.4)'; x.lineWidth = 0.6; x.beginPath(); x.moveTo(11, 14); x.lineTo(14.5, 9); x.moveTo(20, 18); x.lineTo(24, 16.5); x.stroke();
    }
  } else if (type === 'berries') {
    const g1 = empty ? '#4f6c3c' : '#2f7030', g2 = empty ? '#5f7c48' : '#3f8a3c', g3 = empty ? '#74905a' : '#5fa84c';
    for (const [bx, by, r] of [[16, 21, 9.5], [9, 23.5, 6.4], [23, 24, 6.4], [12, 16.5, 5.6], [20.5, 17, 5.2]]) circ(x, bx, by, r, g1);
    for (const [bx, by, r] of [[14.5, 19.5, 7], [8.5, 22.5, 4.6], [21.5, 22.5, 4.8], [11.5, 15.5, 4.2], [19.5, 16, 3.8]]) circ(x, bx, by, r, g2);
    for (const [bx, by, r] of [[12.5, 17.5, 4], [7.6, 21.4, 2.6], [19, 20.4, 3], [17.6, 14.6, 2.4]]) circ(x, bx, by, r, g3);
    for (let i = 0; i < 26; i++) { const a = hash(i, 5) * 6.3, d = Math.sqrt(hash(5, i)) * 9; x.fillStyle = hash(i, 9) > 0.5 ? 'rgba(210,235,150,0.3)' : 'rgba(10,40,14,0.28)'; x.beginPath(); x.ellipse(16 + Math.cos(a) * d * 1.15, 20.5 + Math.sin(a) * d * 0.8, 1.3, 0.8, a, 0, 6.3); x.fill(); }
    if (!empty) for (const [bx, by] of [[11, 17], [17, 14], [21.5, 19], [14, 23], [20, 25], [9, 23.5], [24.5, 22.5], [16.5, 19.5], [12.6, 20.6], [22.6, 16]]) { circ(x, bx, by + 0.3, 1.9, 'rgba(60,10,20,0.5)'); circ(x, bx, by, 1.7, '#c2233a'); circ(x, bx - 0.5, by - 0.5, 0.55, '#ff9aa6'); }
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
