// Original procedural sprites, drawn once with Canvas primitives and cached.
//
// Units live in atlases: one canvas per (type, colour, rank, tool) holding every animation
// frame for both facings, so a whole army draws from a handful of textures. Soldiers keep
// their faction colour (tunic, shield, caparison) at every rank; veterans add bronze,
// silver or gold helmets, pauldrons, weapon metal, trim, capes and plumes on top.
import { UNITS, unitRadius } from '../config/units';
import { BUILDINGS } from '../config/buildings';
import { CIVS } from '../config/civilizations';
import { RANK_COLORS } from '../config/veterans';

import { type Ctx, S, canvas, shade, mix, line, circ, ell, rrect, poly, hash, masonry } from './materials';
import { BTOP, btop, drawBuilding, constructionSite, fireSpots, ruin, type BuildingMeta } from './buildingArt';

export { shade, BTOP, btop };
export type { BuildingMeta };

const cache = new Map<string, HTMLCanvasElement>();

// =====================================================================================
// Units
// =====================================================================================
//
// A unit's frames are cached as strips: one canvas per (type, colour, rank, strip, tool),
// one row, facing right. Left-facing units use a mirrored copy made the first time a strip is
// drawn facing left (unitStripLeft), so drawing them needs no transform change per unit. Strips are built only when first needed, so
// a soldier who never fights never pays for his attack frames and only villagers have work
// strips.

/** Cell size and where the unit stands inside it (logical pixels). Riders, poles and siege get room for lances, plumes and throwing arms. */
export interface UnitGeom { w: number; h: number; fx: number; fy: number }
// sized to the tightest box around every frame of every rank (tools/atlas-check.js reports it), plus a pixel
const G_FOOT: UnitGeom = { w: 56, h: 53, fx: 27, fy: 44 };
const G_POLE: UnitGeom = { w: 60, h: 56, fx: 28, fy: 45 };
const G_RIDER: UnitGeom = { w: 63, h: 61, fx: 33, fy: 48 };
const G_SIEGE: UnitGeom = { w: 48, h: 44, fx: 19, fy: 35 };
const G_BEAST: UnitGeom = { w: 34, h: 33, fx: 15, fy: 26 };
export function unitGeom(type: string): UnitGeom {
  const cls = UNITS[type]?.cls;
  if (cls === 'animal') return G_BEAST;
  if (cls === 'siege') return G_SIEGE;
  const L = LOOKS[type];
  if (L?.mount) return G_RIDER;
  if (L && (L.weapon === 'pike' || L.weapon === 'spear' || L.weapon === 'greataxe')) return G_POLE;
  return G_FOOT;
}

/**
 * Strips and their frames.
 *  base    0 idle · 1 idle, breathing in · 2-9 walk (eight frames, one full stride)
 *  attack  0 guard · 1 wind-up · 2 strike · 3 follow-through · 4 recover
 *  death   0 hit · 1 knees go · 2 falling · 3 hits the ground · 4 lying
 *  idle    0 weight on one leg, weapon lowered · 1 leaning on the weapon (riders: the horse grazes · the rider slouches)
 *  w:*     villager work cycles, each with its own length and rhythm (WORK)
 */
export const STRIP_FRAMES: Record<string, number> = { base: 10, attack: 5, death: 5, idle: 2, 'w:chop': 6, 'w:mine': 6, 'w:hoe': 6, 'w:build': 4, 'w:pick': 6 };
export const STRIPS = Object.keys(STRIP_FRAMES);
export const WALK0 = 2, WALKN = 8;
/** Work cycles: the tool in hand and how long each frame is held (seconds). */
export const WORK: Record<string, { tool: string; dur: number[] }> = {
  'w:chop': { tool: 'hatchet', dur: [0.2, 0.06, 0.17, 0.1, 0.1, 0.12] }, // sideways swing, a hard bite, wrench free
  'w:mine': { tool: 'pick', dur: [0.15, 0.24, 0.07, 0.28, 0.13, 0.15] }, // slow lift, heavy drop, lever the rock
  'w:hoe': { tool: 'hoe', dur: [0.2, 0.08, 0.2, 0.2, 0.14, 0.2] }, // bent over: chop, drag, drag, step
  'w:build': { tool: 'hammer', dur: [0.15, 0.08, 0.12, 0.1] }, // quick taps
  'w:pick': { tool: 'basket', dur: [0.22, 0.14, 0.2, 0.22, 0.14, 0.2] }, // stoop, pluck, into the basket
};
const WORK_LEN: Record<string, number> = Object.fromEntries(Object.entries(WORK).map(([k, w]) => [k, w.dur.reduce((a, b) => a + b, 0)]));
/** The frame of a work cycle at time t (seconds). */
export function workFrame(strip: string, t: number): number {
  const w = WORK[strip];
  let p = ((t % WORK_LEN[strip]) + WORK_LEN[strip]) % WORK_LEN[strip];
  for (let i = 0; i < w.dur.length; i++) { if (p < w.dur[i]) return i; p -= w.dur[i]; }
  return 0;
}
/** Seconds of cooldown left at which a soldier starts his wind-up (a bow is drawn earlier than a sword is raised). */
export function windupTime(type: string): number {
  const w = LOOKS[type]?.weapon;
  return w === 'bow' || w === 'longbow' ? 0.55 : w === 'crossbow' ? 0.42 : UNITS[type]?.cls === 'siege' ? 0.6 : 0.3;
}

type Helm = 'none' | 'hat' | 'cap' | 'kettle' | 'nasal' | 'great' | 'horned' | 'hood' | 'coif' | 'spangen' | 'bascinet';
/**
 * How a civilization's soldiers differ from another's, keyed by the owner's civ. The unit type
 * (weapon, armour, silhouette) and the faction colour stay dominant; these are the second read:
 * shield shape and emblem, helmet style, hair and beard, and the trim on shield rims and collars.
 */
interface CivLook {
  /** replaces kite and heater shields (round shields stay round) */
  shield?: 'kite' | 'round' | 'heater';
  emblem: 'cross' | 'lily' | 'eagle' | 'quarters';
  trim: string; hair: string; beard: 0 | 1 | 2;
  helm?: Partial<Record<Helm, Helm>>;
}
const CIV_LOOKS: Record<string, CivLook> = {
  english: { emblem: 'cross', trim: '#f1ece0', hair: '#6b4a2c', beard: 0 },
  french: { shield: 'heater', emblem: 'lily', trim: '#e6c35a', hair: '#2e2118', beard: 0, helm: { nasal: 'bascinet', kettle: 'bascinet', coif: 'bascinet' } },
  hre: { emblem: 'eagle', trim: '#1f1b17', hair: '#86653a', beard: 1, helm: { nasal: 'kettle', cap: 'kettle' } },
  vikings: { shield: 'round', emblem: 'quarters', trim: '#8a6a44', hair: '#d8b25a', beard: 2, helm: { nasal: 'spangen', kettle: 'spangen', cap: 'spangen', coif: 'spangen' } },
};
const civLook = (civ: string): CivLook => CIV_LOOKS[civ] ?? CIV_LOOKS.english;

interface Look {
  mount?: 'light' | 'war' | 'royal' | 'scout'; robe?: boolean; big?: boolean;
  weapon: 'sword' | 'long' | 'spear' | 'pike' | 'bow' | 'longbow' | 'crossbow' | 'axe' | 'greataxe' | 'staff' | 'lance' | 'none';
  shield?: 'kite' | 'round' | 'heater';
  armor: 'cloth' | 'leather' | 'mail' | 'plate';
  helm: Helm;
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
const TAU = Math.PI * 2;

// ---- body proportions: a small head, long legs and broad shoulders (about 4.5 heads tall)
const THIGH = 5.8, SHIN = 5.6, ANKLE = 0.9, TORSO = 9.2, UARM = 4.5, FARM = 4.4, HEAD_R = 3.15;
const SHX = 3.5; // shoulder joints sit this far either side of the spine

/** Everything that moves. Hands are in the torso's frame, measured from the middle of the shoulder line. */
interface ManPose {
  la: number; lk: number; ra: number; rk: number; // far / near leg: thigh angle from vertical (+ forward) and knee bend (+ shin back)
  bend: number; // torso tilt about the hips (+ forward)
  hx: number; hy: number; wa: number; wl: number; // weapon hand, weapon angle in the world (0 forward, -PI/2 up) and length scale (foreshortening)
  ox: number; oy: number; two: number; offFront: boolean; // off hand; two > 0 grips the weapon that far behind the main hand
  draw: number; // bow: 0 slack · 1 nocked · 2 full draw · 3 loosed
  slide: number; // spear: share of the shaft behind the hand
  drop: number; breath: number; sway: number; // crouch, chest rise, cape swing
  rot: number; dx: number; dy: number; // whole-body roll about the heels, then a shift (falls)
  glow: boolean; noWeapon: boolean; seat: boolean;
}
const pose0 = (): ManPose => ({ la: -0.07, lk: 0.08, ra: 0.07, rk: 0.08, bend: 0, hx: 3.6, hy: 8.6, wa: -1.2, wl: 1, ox: -3.8, oy: 8.4, two: 0, offFront: false, draw: 0, slide: 0.42, drop: 0, breath: 0, sway: 0, rot: 0, dx: 0, dy: 0, glow: false, noWeapon: false, seat: false });

function weaponOf(L: Look, tool: string) { return tool || L.weapon; }

/** How each weapon is carried at rest. */
function carry(P: ManPose, wk: string, L: Look) {
  switch (wk) {
    case 'sword': case 'long': case 'axe': P.hx = 4.4; P.hy = 7.8; P.wa = -1.2; break;
    case 'greataxe': P.hx = 5; P.hy = 9.8; P.wa = -0.88; P.two = 0; break; // held low and forward, blade clear of his face
    case 'spear': case 'huntspear': P.hx = 4.6; P.hy = 6.2; P.wa = -1.5; break;
    case 'pike': P.hx = 4.2; P.hy = 5.6; P.wa = -1.52; P.slide = 0.3; break;
    case 'lance': P.hx = 4.4; P.hy = 6; P.wa = -0.95; P.slide = 0.32; break;
    case 'bow': case 'longbow': P.hx = 5; P.hy = 7.4; P.wa = 0; break;
    case 'crossbow': P.hx = 4.4; P.hy = 7; P.wa = -0.55; P.two = 3.4; break;
    case 'staff': P.hx = 5.2; P.hy = 6.2; P.wa = -1.57; break;
    case 'hatchet': case 'pick': case 'hammer': case 'hoe': P.hx = 3.8; P.hy = 4.6; P.wa = -2.2; break; // tool on the shoulder
    case 'basket': P.ox = -3.4; P.oy = 9; break;
    default: P.hx = 3.6; P.hy = 8.6;
  }
  if (L.shield) { P.ox = -3.9; P.oy = 6.8; }
}

/** One frame of the eight-frame stride: thighs swing, the knee folds in the swing phase and the hips ride highest as the legs pass. */
function walk(P: ManPose, f: number, wk: string) {
  const t = (f / WALKN) * TAU, s = Math.sin(t), c = Math.cos(t);
  P.ra = 0.46 * s + 0.04; P.rk = 0.1 + 1.0 * Math.max(0, c) ** 1.4;
  P.la = -0.46 * s + 0.04; P.lk = 0.1 + 1.0 * Math.max(0, -c) ** 1.4;
  P.bend = 0.07;
  P.sway = 1.2 + 0.8 * Math.abs(s);
  const free = !['bow', 'longbow'].includes(wk) && P.two === 0;
  if (free) { P.ox += 2.3 * s; P.oy -= 0.6 * Math.abs(s); }
  P.hx -= (wk === 'none' ? 2.3 : 0.9) * s;
  if (wk !== 'none') P.wa += 0.06 * s;
}

/** Attack frames per weapon family: guard, wind-up, strike, follow-through, recover. */
function attack(P: ManPose, f: number, wk: string, L: Look) {
  const lunge = f === 2 || f === 3;
  if (!P.seat) { P.ra = lunge ? 0.44 : 0.26; P.rk = lunge ? 0.28 : 0.12; P.la = lunge ? -0.36 : -0.24; P.lk = 0.06; }
  const set = (hx: number, hy: number, wa: number, bend: number) => { P.hx = hx; P.hy = hy; P.wa = wa; P.bend = bend; };
  switch (wk) {
    case 'sword': case 'long': case 'axe': case 'none': case 'hatchet': case 'pick': case 'hammer': case 'hoe': case 'basket':
      [[5.6, 4.4, -0.85, 0.05], [1.2, -3.6, -2.65, -0.16], [8.6, 4, -0.05, 0.26], [7, 9, 0.8, 0.3], [5.6, 6.8, -0.45, 0.12]].forEach((v, i) => { if (i === f) set(v[0], v[1], v[2], v[3]); });
      if (L.shield) { P.ox = f === 1 ? -2.4 : -3.2 + (lunge ? 1.4 : 0.6); P.oy = 5.6; }
      else if (wk === 'none') { P.ox = -1.5; P.oy = 5; }
      break;
    case 'greataxe':
      [[4.6, 3, -1.6, 0.04], [-1.2, -4.6, -2.85, -0.2], [8.2, 3, -0.1, 0.3], [6.4, 10, 0.95, 0.38], [5, 6, -0.6, 0.14]].forEach((v, i) => { if (i === f) set(v[0], v[1], v[2], v[3]); });
      P.two = 4.2; break;
    case 'spear': case 'pike': case 'huntspear': {
      const pk = wk === 'pike';
      [[3.4, 4.6, -0.12, 0.06, 0.5], [-0.6, 4.2, -0.17, -0.12, 0.62], [8.8, 4.4, -0.04, 0.3, 0.3], [8.2, 5, 0.02, 0.28, 0.28], [4.6, 4.8, -0.1, 0.1, 0.45]].forEach((v, i) => { if (i === f) { set(v[0], v[1], v[2], v[3]); P.slide = v[4]; } });
      if (pk) P.two = 5.2; else if (L.shield) { P.ox = -3 + (lunge ? 1.2 : 0); P.oy = 5.8; }
      break;
    }
    case 'lance':
      [[4.2, 5, -0.12, 0.04, 0.4], [2, 4, -0.26, -0.12, 0.46], [8.2, 5, -0.03, 0.26, 0.3], [7.2, 5.6, 0.08, 0.22, 0.3], [5, 5, -0.22, 0.08, 0.38]].forEach((v, i) => { if (i === f) { set(v[0], v[1], v[2], v[3]); P.slide = v[4]; } });
      P.ox = -2.8; P.oy = 5.6; break;
    case 'bow': case 'longbow': {
      // the bow hand points at the target; the string hand comes back to the cheek, then flies off at the loose
      P.hx = 8.2; P.hy = 3.2; P.wa = 0; P.offFront = true; P.bend = f === 1 ? -0.06 : 0;
      if (!P.seat) { P.ra = 0.22; P.rk = 0.1; P.la = -0.24; P.lk = 0.05; }
      if (f === 0) { P.draw = 1; P.ox = 3.6; P.oy = 3.2; }
      else if (f === 1) { P.draw = 2; P.ox = -0.6; P.oy = 2.6; }
      else if (f === 2) { P.draw = 3; P.ox = -2.6; P.oy = 1.2; }
      else if (f === 3) { P.draw = 3; P.ox = -2.4; P.oy = 2.6; P.hx = 8; P.hy = 3.8; }
      else { P.draw = 0; P.hx = 6; P.hy = 6.2; P.ox = -2.6; P.oy = 6.6; P.offFront = false; }
      break;
    }
    case 'crossbow':
      [[5.2, 3, -0.04, 0.04], [5.4, 3, -0.03, 0.08], [3.8, 2.2, -0.28, -0.08], [4.4, 2.6, -0.14, -0.02], [4.6, 7.2, 0.62, 0.16]].forEach((v, i) => { if (i === f) set(v[0], v[1], v[2], v[3]); });
      P.two = 3.6; P.draw = f <= 1 ? 1 : 0;
      if (!P.seat) { P.ra = 0.24; P.rk = 0.12; P.la = -0.22; P.lk = 0.06; }
      break;
    case 'staff':
      [[6, 3.4, -1.45, 0.04], [6.2, -0.6, -1.5, -0.06], [6.4, -3.2, -1.55, -0.1], [6.2, -2.6, -1.55, -0.08], [5.6, 4, -1.5, 0.02]].forEach((v, i) => { if (i === f) set(v[0], v[1], v[2], v[3]); });
      P.glow = f === 2 || f === 3; P.ox = 3; P.oy = 4.4;
      if (!P.seat) { P.ra = 0.12; P.la = -0.1; }
      break;
  }
}

/** Standing easy: the weight on one hip, or leaning on the weapon. */
function idle(P: ManPose, f: number, wk: string, L: Look) {
  P.breath = 0.3;
  if (!P.seat) {
    if (f === 0) { P.la = 0.2; P.lk = 0.42; P.ra = -0.04; P.rk = 0.04; P.bend = -0.04; }
    else { P.la = -0.12; P.lk = 0.1; P.ra = 0.14; P.rk = 0.12; P.bend = 0.08; }
  }
  if (f === 0) { // the weapon hand drops and the weapon tips forward a little
    P.hy += 1.4; P.hx += 0.4;
    if (wk !== 'bow' && wk !== 'longbow' && wk !== 'none' && wk !== 'basket') P.wa += 0.22;
    if (P.two === 0 && !P.offFront) { P.oy += 1; P.ox += 0.6; }
    return;
  }
  switch (wk) {
    case 'spear': case 'pike': case 'staff': case 'huntspear': // butt on the ground, both hands up the shaft
      P.hx = 4.6; P.hy = 7.4; P.wa = -1.57; P.slide = wk === 'pike' ? 0.55 : wk === 'huntspear' ? 0.92 : 0.78; P.ox = 4.2; P.oy = 9.4; P.offFront = true; break;
    case 'lance': P.hx = 4.6; P.hy = 6.4; P.wa = -1.15; break;
    case 'sword': case 'long': case 'axe': case 'greataxe': case 'hatchet': case 'pick': case 'hammer': case 'hoe': // point down in front, hands on the pommel
      P.hx = 5.4; P.hy = 7.4; P.wa = 1.5; P.two = 0; P.ox = 5; P.oy = 7.2; P.offFront = true; break;
    case 'bow': case 'longbow': P.hx = 5.6; P.hy = 9.4; P.wa = 0; break; // the bow hangs at his side
    case 'crossbow': P.hx = 4.4; P.hy = 8.6; P.wa = 1.1; P.two = 0; break; // held muzzle down
    default: P.hx = 2.6; P.hy = 9.6; P.ox = -2.4; P.oy = 9.6; // hands clasped in front
  }
  if (L.shield) { P.ox = -3.9; P.oy = 7.6; P.offFront = false; } // the shield stays on its arm
}

/** Carrying a load home ('c:wood' …): the arms hold it instead of swinging; it bobs with the stride. */
function haul(P: ManPose, wk: string, f: number) {
  const bob = f >= 0 ? Math.abs(Math.sin((f / WALKN) * TAU)) * 0.5 : 0;
  P.two = 0;
  if (wk === 'c:wood') { P.hx = 3.6; P.hy = -1 - bob; P.ox = -3.4; P.oy = -0.6 - bob; P.offFront = false; } // logs on the shoulders, steadied front and back
  else if (wk === 'c:gold') { P.hx = -0.6; P.hy = 0.6 - bob; P.ox = -3.6; P.oy = 7.6; } // a sack over the shoulder, held by its neck
  else { P.hx = 5.4; P.hy = 7.4 - bob; P.ox = 4.6; P.oy = 7.8 - bob; P.offFront = true; } // a block of stone or a basket of food in both arms
}

/** The load itself, in the torso's frame (shoulder line at shY); back loads go behind the body, the rest in front. */
function load(x: Ctx, wk: string, shY: number, P: ManPose, back: boolean) {
  if (wk === 'c:gold') {
    if (!back) return;
    ell(x, -5, shY + 1.2, 4, 3.7, '#9a7d52'); ell(x, -5.6, shY + 0.2, 2.4, 1.5, '#b39467'); x.fillStyle = 'rgba(0,0,0,0.18)'; x.fillRect(-6.4, shY + 2.6, 4.4, 1);
    circ(x, -3.8, shY - 2, 1.2, '#f2c531'); circ(x, -5.8, shY - 1.6, 1.1, '#f6d24a'); circ(x, -4.8, shY - 2.6, 0.55, '#fff2a8');
    line(x, -2.4, shY - 1, P.hx, P.hy + shY, '#6e5638', 0.9);
    return;
  }
  if (wk === 'c:wood') { // three logs across the shoulders behind his head, cut ends showing
    if (!back) return;
    for (let i = 0; i < 3; i++) {
      const yy = shY - 0.2 - i * 1.6, x0 = -8.4 + i * 0.7, x1 = 7.6 - i * 0.5;
      line(x, x0, yy + 0.6, x1, yy - 0.6, i % 2 ? '#8a6238' : '#74502c', 2);
      circ(x, x1, yy - 0.6, 1.1, '#d9b47c'); circ(x, x1, yy - 0.6, 0.45, '#b48a56');
    }
    return;
  }
  if (back) return;
  const cx = (P.hx + P.ox) / 2 + 0.6, cy = shY + (P.hy + P.oy) / 2 - 0.4;
  x.save(); x.translate(cx, cy); x.scale(1.35, 1.35);
  if (wk === 'c:stone') { poly(x, [-3.4, 2.4, -3, -2, 0.4, -3, 3.4, -1.4, 3.2, 2.6], '#9a9b9f'); poly(x, [-3, -2, 0.4, -3, 3.4, -1.4, 0, -0.6], '#c3c4c7'); line(x, 0, -0.6, 0.4, 2.4, 'rgba(0,0,0,0.25)', 0.5); }
  else { rrect(x, -3.4, -1.4, 6.8, 4.4, 1.6, '#b08a57'); line(x, -3, 0.4, 3, 0.4, '#8a6238', 0.6); circ(x, -1.6, -1.4, 1.2, '#c8372d'); circ(x, 0.6, -1.8, 1.2, '#d9a441'); circ(x, 2, -1.2, 1.1, '#7fa84a'); }
  x.restore();
}

/** Villager work frames (WORK). */
function work(P: ManPose, strip: string, f: number) {
  const S6 = (rows: number[][]) => { const v = rows[f]; P.hx = v[0]; P.hy = v[1]; P.wa = v[2]; P.bend = v[3]; if (v.length > 4) P.wl = v[4]; };
  P.ra = 0.24; P.rk = 0.12; P.la = -0.24; P.lk = 0.08;
  switch (strip) {
    case 'w:chop': // a level swing from behind the shoulder into the trunk in front
      S6([[-4.4, 4.2, 3.1, -0.1, 1], [1.4, 4.6, -1.0, 0.04, 0.55], [7.6, 4.8, 0, 0.2, 1], [7, 5.2, 0.06, 0.17, 1], [1.6, 4.6, -2.3, 0.04, 0.6], [-3.4, 3.6, 2.85, -0.06, 0.9]]);
      P.two = 2.6; break;
    case 'w:mine': // the pick goes up over the head and comes down into the rock at his feet
      S6([[1.4, -2, -2.05, -0.08], [-1.2, -6, -2.75, -0.2], [6.2, 8.2, 0.95, 0.45], [5.2, 9, 1.12, 0.46], [4.4, 5, 0.3, 0.24], [3.2, 0, -1.25, 0.02]]);
      P.two = 3.4;
      if (f === 1) { P.ra = 0.1; P.la = -0.12; P.rk = 0.04; P.lk = 0.04; }
      if (f === 2 || f === 3) { P.drop = 1.6; P.rk = 0.5; P.lk = 0.45; P.ra = 0.42; }
      break;
    case 'w:hoe': // bent over, short strokes: chop the soil, drag it back, step on
      S6([[5.4, 4.2, -0.9, 0.26], [7.2, 8.2, 1.1, 0.46], [4.6, 9.2, 1.3, 0.5], [2.4, 9.2, 1.45, 0.46], [4.2, 6.2, 0.25, 0.36], [5.2, 5, -0.5, 0.28]]);
      P.two = 3.2; P.drop = 0.8; P.rk = 0.3; P.lk = 0.25;
      if (f === 5) { P.ra = 0.36; P.la = -0.1; }
      break;
    case 'w:build': // crouched, quick hammer taps while the other hand holds the work
      S6([[4.4, 1, -2.0, 0.22], [7.2, 6.2, -0.1, 0.28], [5.2, 2.6, -1.55, 0.24], [7.2, 6.2, -0.1, 0.28]]);
      P.ox = 7.6; P.oy = 7.4; P.offFront = true; P.drop = 2.6; P.ra = 0.62; P.rk = 1.35; P.la = -0.05; P.lk = 1.2;
      break;
    case 'w:pick': // stooping to the bush; each handful goes into the basket at the hip
      S6([[8.2, 8.2, 0, 0.55], [7.2, 6.8, 0, 0.55], [1.2, 9.2, 0, 0.44], [7.8, 10, 0, 0.62], [6.8, 9, 0, 0.6], [1.2, 9.6, 0, 0.47]]);
      P.ox = -2.4; P.oy = 9.6; P.drop = 0.8; P.rk = 0.35; P.lk = 0.3;
      break;
  }
}

/** Falling backwards: knocked back, the knees go, he topples and lies still. */
function death(P: ManPose, f: number) {
  P.noWeapon = f >= 3;
  if (f === 0) { P.bend = -0.28; P.hx = 6.4; P.hy = -1.4; P.wa = -2.1; P.ox = -6.4; P.oy = 2; P.ra = 0.18; P.la = -0.14; }
  else if (f === 1) { P.bend = -0.12; P.drop = 0.4; P.ra = 0.62; P.rk = 1.3; P.la = 0.42; P.lk = 1.1; P.rot = -0.3; P.dx = 1.5; P.hx = 6; P.hy = 1; P.wa = -1.6; P.ox = -5.6; P.oy = 3.6; }
  else if (f === 2) { P.bend = -0.06; P.drop = 2; P.ra = 0.4; P.rk = 0.7; P.la = 0.3; P.lk = 0.5; P.rot = -0.92; P.dx = 5; P.hx = 5.4; P.hy = -2; P.wa = -1.1; P.ox = -5; P.oy = -1.2; }
  else { P.rot = f === 3 ? -1.55 : -1.49; P.dx = 12.5; P.dy = f === 3 ? -0.6 : 0; P.bend = 0; P.ra = 0.12; P.rk = 0.1; P.la = 0.05; P.lk = 0.1; P.hx = 3.6; P.hy = 9.4; P.ox = -4.2; P.oy = -1.6; }
}

function poseFor(L: Look, wk: string, strip: string, f: number, mounted: boolean): ManPose {
  const P = pose0();
  P.seat = mounted;
  carry(P, wk, L);
  if (strip === 'base') { if (f >= WALK0) { if (!mounted) walk(P, f - WALK0, wk); else P.sway = 1.6; } else P.breath = f === 1 ? 0.6 : 0; }
  else if (strip === 'attack') attack(P, f, wk, L);
  else if (strip === 'idle') idle(P, f, wk, L);
  if (wk.startsWith('c:')) haul(P, wk, strip === 'base' && f >= WALK0 ? f - WALK0 : -1);
  else if (strip === 'death') { if (!mounted || f >= 3) { P.seat = false; death(P, f); } else { P.bend = [-0.35, 0.4, 0.1][f]; P.hx = 6; P.hy = -1; P.wa = -2; P.ox = -5; P.oy = 1; } }
  else work(P, strip, f);
  return P;
}

function legPts(hx: number, hy: number, a: number, k: number): number[] {
  const kx = hx + Math.sin(a) * THIGH, ky = hy + Math.cos(a) * THIGH, b = a - k;
  return [hx, hy, kx, ky, kx + Math.sin(b) * SHIN, ky + Math.cos(b) * SHIN];
}
/** Elbow of a two-bone arm; the elbow bends down and back from the reach. */
function elbow(sx: number, sy: number, hx: number, hy: number): [number, number] {
  const dx = hx - sx, dy = hy - sy, d = Math.hypot(dx, dy) || 0.01;
  if (d >= UARM + FARM - 0.05) return [sx + (dx * UARM) / d, sy + (dy * UARM) / d];
  const a = Math.atan2(dy, dx) + Math.acos(Math.max(-1, Math.min(1, (UARM * UARM + d * d - FARM * FARM) / (2 * UARM * d))));
  return [sx + Math.cos(a) * UARM, sy + Math.sin(a) * UARM];
}

/** Weapons and tools, held in the hand at (hx, hy) and pointing along angle a. */
function weapon(x: Ctx, kind: string, hx: number, hy: number, a: number, metal: string, P: ManPose) {
  const c = Math.cos(a), s = Math.sin(a), nx = -s, ny = c, wl = P.wl;
  switch (kind) {
    case 'sword': case 'long': {
      const len = (kind === 'long' ? 13 : 10.5) * wl;
      line(x, hx - c * 1.8, hy - s * 1.8, hx + c * 1.2, hy + s * 1.2, '#5a4326', 1.5); // grip
      line(x, hx + c * 1.4, hy + s * 1.4, hx + c * len, hy + s * len, metal, 1.8);
      line(x, hx + c * 1.8, hy + s * 1.8, hx + c * len * 0.6, hy + s * len * 0.6, 'rgba(255,255,255,0.4)', 0.6);
      line(x, hx + c * 1.3 - nx * 2.2, hy + s * 1.3 - ny * 2.2, hx + c * 1.3 + nx * 2.2, hy + s * 1.3 + ny * 2.2, '#6a5030', 1.4);
      circ(x, hx - c * 2.2, hy - s * 2.2, 0.9, '#c9a24a');
      break;
    }
    case 'axe': case 'greataxe': case 'hatchet': case 'pick': case 'hoe': case 'hammer': {
      const len = (kind === 'greataxe' ? 13 : kind === 'hoe' ? 11 : kind === 'hammer' ? 7 : kind === 'pick' ? 9.5 : 8.6) * wl;
      line(x, hx - c * 2.2, hy - s * 2.2, hx + c * len, hy + s * len, WOOD, kind === 'greataxe' ? 1.8 : 1.45);
      const tx = hx + c * len, ty = hy + s * len;
      if (kind === 'pick') { x.strokeStyle = '#8d9299'; x.lineWidth = 1.6; x.beginPath(); x.moveTo(tx - nx * 4.4 - c * 1.6, ty - ny * 4.4 - s * 1.6); x.quadraticCurveTo(tx + c * 0.8, ty + s * 0.8, tx + nx * 4.4 - c * 1.6, ty + ny * 4.4 - s * 1.6); x.stroke(); }
      else if (kind === 'hoe') { line(x, tx, ty, tx + nx * 3.6 - c * 1, ty + ny * 3.6 - s * 1, '#8d9299', 1.9); }
      else if (kind === 'hammer') { x.save(); x.translate(tx, ty); x.rotate(a); rrect(x, -1.6, -2.6, 3.4, 5.2, 0.8, '#7d7f84'); x.fillStyle = 'rgba(255,255,255,0.3)'; x.fillRect(-1.4, -2.4, 1, 4.8); x.restore(); }
      else {
        const k = kind === 'greataxe' ? 1.35 : kind === 'hatchet' ? 0.85 : 1;
        poly(x, [tx - c * 2.2 * k, ty - s * 2.2 * k, tx + nx * 4.6 * k - c * 3.4 * k, ty + ny * 4.6 * k - s * 3.4 * k, tx + nx * 5.2 * k + c * 1.4 * k, ty + ny * 5.2 * k + s * 1.4 * k, tx + c * 1.1 * k, ty + s * 1.1 * k], kind === 'hatchet' ? '#9aa0a7' : metal);
        line(x, tx + nx * 4.8 * k - c * 3 * k, ty + ny * 4.8 * k - s * 3 * k, tx + nx * 5.2 * k + c * 1.2 * k, ty + ny * 5.2 * k + s * 1.2 * k, 'rgba(255,255,255,0.5)', 0.6);
        if (kind === 'greataxe') poly(x, [tx - c * 2.2, ty - s * 2.2, tx - nx * 5.6 - c * 4, ty - ny * 5.6 - s * 4, tx - nx * 6.2 + c * 1.8, ty - ny * 6.2 + s * 1.8, tx + c * 1.1, ty + s * 1.1], metal);
      }
      break;
    }
    case 'spear': case 'pike': case 'lance': case 'huntspear': {
      const len = kind === 'pike' ? 23 : kind === 'lance' ? 20 : kind === 'huntspear' ? 13 : 16, back = len * P.slide;
      const bx = hx - c * back, by = hy - s * back, tx = hx + c * (len - back), ty = hy + s * (len - back);
      line(x, bx, by, tx, ty, kind === 'lance' ? '#8a6238' : WOOD, kind === 'lance' ? 1.8 : 1.35);
      if (kind === 'lance') { line(x, hx + c * 1.4 - nx * 1.6, hy + s * 1.4 - ny * 1.6, hx + c * 1.4 + nx * 1.6, hy + s * 1.4 + ny * 1.6, metal, 1.3); poly(x, [tx - c * 2, ty - s * 2, tx - c * 7.5 + nx * 3.6, ty - s * 7.5 + ny * 3.6, tx - c * 6.5, ty - s * 6.5], 'rgba(255,255,255,0.85)'); }
      poly(x, [tx + c * 3.8, ty + s * 3.8, tx + nx * 1.3, ty + ny * 1.3, tx - nx * 1.3, ty - ny * 1.3], metal);
      break;
    }
    case 'bow': case 'longbow': {
      const r = kind === 'longbow' ? 9.4 : 7, bend = P.draw === 2 ? 1.0 : 1.12;
      const cx = hx - r * 0.72, s1 = Math.sin(bend) * r, ex = cx + Math.cos(bend) * r;
      x.strokeStyle = kind === 'longbow' ? '#8a6238' : WOOD; x.lineWidth = 1.5; x.beginPath(); x.arc(cx, hy, r, -bend, bend); x.stroke();
      const str = '#e8e2d2';
      if (P.draw === 1 || P.draw === 2) {
        line(x, ex, hy - s1, P.ox, P.oy, str, 0.55); line(x, ex, hy + s1, P.ox, P.oy, str, 0.55);
        line(x, P.ox, P.oy, hx + 2.6, hy + (P.oy - hy) * 0.1, '#d8c9a8', 0.85);
        poly(x, [hx + 4.4, hy, hx + 2.4, hy - 1.1, hx + 2.4, hy + 1.1], metal);
        line(x, P.ox - 0.4, P.oy - 0.6, P.ox + 1.6, P.oy - 0.4, '#f3ead8', 0.9);
      } else line(x, ex, hy - s1, ex + (P.draw === 3 ? -0.8 : 0), hy + s1, str, 0.55);
      break;
    }
    case 'crossbow': {
      line(x, hx - c * 3.4, hy - s * 3.4, hx + c * 7.6, hy + s * 7.6, WOOD, 2);
      line(x, hx + c * 6 - nx * 4.8, hy + s * 6 - ny * 4.8, hx + c * 6 + nx * 4.8, hy + s * 6 + ny * 4.8, metal, 1.4);
      if (P.draw === 1) { line(x, hx + c * 6 - nx * 4.6, hy + s * 6 - ny * 4.6, hx + c * 1.4, hy + s * 1.4, '#e8e2d2', 0.5); line(x, hx + c * 6 + nx * 4.6, hy + s * 6 + ny * 4.6, hx + c * 1.4, hy + s * 1.4, '#e8e2d2', 0.5); line(x, hx + c * 1.4, hy + s * 1.4, hx + c * 8.4, hy + s * 8.4, '#4a3826', 0.9); }
      break;
    }
    case 'staff': {
      line(x, hx - c * 11, hy - s * 11, hx + c * 12.5, hy + s * 12.5, WOOD, 1.4);
      const tx = hx + c * 10, ty = hy + s * 10;
      line(x, tx - nx * 2.2, ty - ny * 2.2, tx + nx * 2.2, ty + ny * 2.2, '#d9c36a', 1.3); line(x, hx + c * 13.4, hy + s * 13.4, hx + c * 6.6, hy + s * 6.6, '#d9c36a', 1.3);
      if (P.glow) { const g = x.createRadialGradient(tx, ty, 0, tx, ty, 8); g.addColorStop(0, 'rgba(180,255,170,0.9)'); g.addColorStop(1, 'rgba(180,255,170,0)'); x.fillStyle = g; x.beginPath(); x.arc(tx, ty, 8, 0, 6.3); x.fill(); }
      break;
    }
  }
}

/** Horse pose: gait phase (radians, or -1 standing), pitch, legs folded (0-1) and lying on its side. */
interface HorsePose { t: number; pitch: number; fold: number; lie: boolean; breath: number; graze?: boolean }

/** Returns the saddle point so the rider rides with the horse. */
function drawHorse(x: Ctx, kind: string, color: string, rank: number, rc: string, H: HorsePose, C: CivLook): [number, number] {
  const hc = kind === 'scout' ? '#9a7850' : kind === 'royal' ? '#ece6d8' : kind === 'war' ? '#3f3632' : '#6f4e35';
  const dk = shade(hc, -0.34), lt = shade(hc, 0.16), mane = kind === 'royal' ? '#cfc6b2' : shade(hc, -0.5);
  const UL = 5.4, LL = 5.8;
  // legs: hind far, hind near, fore far, fore near; a gallop puts the hinds down together, then the fores
  const legs: [number, number, boolean, boolean][] = [[-7, 0, true, false], [-8.6, 0.13, false, false], [7, 0.5, true, true], [8.6, 0.63, false, true]];
  const geo = legs.map(([lx, off, far, fore]) => {
    let a = 0, k = 0;
    if (H.t >= 0) { const ph = H.t + off * TAU, sn = Math.sin(ph), cs = Math.cos(ph); a = (fore ? 0.62 : 0.5) * sn + (fore ? 0.08 : -0.06); k = (fore ? 1.25 : -0.9) * Math.max(0, cs) ** 1.2; }
    else { a = fore ? 0.05 : -0.04; k = fore ? 0 : -0.15; }
    if (H.fold > 0) { a = a * (1 - H.fold) + (fore ? 1.25 : -1.2) * H.fold; k = k * (1 - H.fold) + (fore ? 2.5 : -2.4) * H.fold; }
    const kx = Math.sin(a) * UL, ky = Math.cos(a) * UL, b = a - k;
    return { lx, far, fore, kx, ky, fx: kx + Math.sin(b) * LL, fy: ky + Math.cos(b) * LL };
  });
  const drop = Math.max(...geo.map((g) => g.fy));
  const by = H.lie ? -4.4 : -drop - 3 - H.breath * 0.3; // the barrel's centre
  const p = H.pitch;
  const hipY = (lx: number) => by + 2.6 + lx * p;
  const leg = (g: (typeof geo)[number]) => {
    const c = g.far ? dk : hc, hy = hipY(g.lx);
    if (H.lie) { // on its side: legs stretched out towards the viewer
      const sx = g.lx, sy = by + 3; const ex = sx + (g.fore ? 4 : -3) + (g.far ? 1 : 0), ey = sy + 5.5 + (g.far ? -1.5 : 0);
      line(x, sx, sy, ex, ey, c, 2.2); line(x, ex, ey, ex + (g.fore ? 4.5 : 3.6), ey + 1, c, 1.7); line(x, ex + (g.fore ? 4.5 : 3.6), ey + 0.6, ex + (g.fore ? 5.4 : 4.6), ey + 1.6, '#231a14', 1.8);
      return;
    }
    line(x, g.lx, hy, g.lx + g.kx, hy + g.ky, c, g.far ? 2.3 : 2.7);
    line(x, g.lx + g.kx, hy + g.ky, g.lx + g.fx, hy + g.fy, c, g.far ? 1.6 : 1.8);
    if (!g.far) line(x, g.lx - 0.5, hy + 0.4, g.lx + g.kx - 0.5, hy + g.ky, lt, 0.6);
    const hx = g.lx + g.fx, hfy = hy + g.fy;
    line(x, hx - 0.9, hfy + 0.4, hx + 1.1, hfy + 0.4, '#231a14', 1.9);
  };
  if (!H.lie) for (const g of geo) if (g.far) leg(g);
  x.save();
  x.translate(0, by); x.rotate(p); // body, neck and head pitch together
  if (H.lie) x.scale(1.04, 0.86); // fallen on its side
  const nb = H.t >= 0 ? Math.sin(H.t + 1.4) * 0.9 : 0; // the head nods with the stride
  // barrel, hindquarters and chest
  ell(x, 0, 0, 11.4, 5.4, hc); ell(x, -6.6, -1.2, 5.8, 5, hc); ell(x, 7, -0.6, 4.8, 5, hc);
  ell(x, 0.5, 2.8, 10, 2.5, dk); // belly in shade
  ell(x, -6.6, -3.4, 3.6, 1.6, lt); ell(x, 2, -3.8, 6, 1.2, lt);
  // neck, head and ears
  x.save(); x.translate(7, -2); x.rotate(nb * 0.06 + (H.lie ? 0.95 : H.graze ? 0.62 : 0)); x.translate(-7, 2);
  poly(x, [5.5, -4.6, 10.4, -13.4, 14.4, -12.2, 13.4, -3.6, 9, 1.4], hc);
  poly(x, [9.6, -2.2, 13.4, -3.6, 14, -8, 12, -5], dk);
  poly(x, [10.2, -13.8, 14.6, -13.2, 18.6, -9.6, 18.4, -7.2, 15.6, -6.4, 12.2, -8.6], hc);
  poly(x, [15.6, -6.4, 18.4, -7.2, 18.6, -9, 16.4, -8.2], dk);
  poly(x, [10.6, -13.4, 10.2, -16.6, 12, -14], hc); poly(x, [12.2, -13.6, 12.6, -16.4, 13.8, -13.4], dk);
  circ(x, 15, -10.6, 0.7, '#120d0a'); circ(x, 17.8, -8.3, 0.4, '#120d0a');
  x.strokeStyle = mane; x.lineWidth = 2.1; x.beginPath(); x.moveTo(6.4, -5); x.quadraticCurveTo(8, -10, 10.8, -13.6); x.stroke();
  if (kind === 'royal') { poly(x, [10.6, -13.2, 14.6, -12, 13.2, -5.6, 9.4, -2.4], color); x.fillStyle = '#f3e7b8'; x.fillRect(10.4, -9, 3.6, 0.9); }
  line(x, 14.4, -12.6, 16.6, -7, '#2a211c', 0.7); line(x, 12.4, -9.4, 15.6, -10.4, '#2a211c', 0.6); // bridle
  x.restore();
  // tail streams out at the gallop
  const tl = H.t >= 0 ? 2.2 + Math.sin(H.t) * 0.8 : 0;
  x.strokeStyle = mane; x.lineWidth = 2.3; x.beginPath(); x.moveTo(-11.6, -2.6); x.quadraticCurveTo(-15.5 - tl, -1 - tl * 0.6, -15 - tl * 1.6, 6 - tl * 1.6); x.stroke();
  x.lineWidth = 1; x.beginPath(); x.moveTo(-12, -1.6); x.quadraticCurveTo(-14 - tl, 1 - tl * 0.5, -13.2 - tl * 1.6, 6.4 - tl * 1.4); x.stroke();
  if (kind === 'war' || kind === 'royal') {
    // caparison in the faction colour, trimmed for higher ranks; it swings a little with the stride
    const sw = H.t >= 0 ? Math.sin(H.t) * 0.8 : 0;
    x.fillStyle = color; x.beginPath(); x.moveTo(-10.8, -4); x.lineTo(8, -4); x.lineTo(9 + sw, 5.4); x.lineTo(4.4 + sw, 7.2); x.lineTo(-0.8 + sw, 5.4); x.lineTo(-6 + sw, 7.2); x.lineTo(-11.8 + sw, 5.4); x.closePath(); x.fill();
    x.fillStyle = shade(color, -0.3); x.beginPath(); x.moveTo(-11.5, 2); x.lineTo(8.8, 2); x.lineTo(9 + sw, 5.4); x.lineTo(4.4 + sw, 7.2); x.lineTo(-0.8 + sw, 5.4); x.lineTo(-6 + sw, 7.2); x.lineTo(-11.8 + sw, 5.4); x.closePath(); x.fill();
    // the civilization's device on the flank
    if (C.emblem === 'lily' || C.emblem === 'eagle') { x.save(); x.translate(-4, 0.8); x.scale(0.62, 0.62); emblem(x, C.emblem, 4, 6); x.restore(); }
    else { x.fillStyle = C.emblem === 'cross' ? 'rgba(255,255,255,0.75)' : C.trim; x.fillRect(-4.6, -1.6, 1.3, 4.6); x.fillRect(-6.4, -0.1, 4.9, 1.3); }
    if (kind === 'royal') { x.fillStyle = '#f3e7b8'; x.fillRect(-10.8, -4, 18.8, 1.2); }
    if (rank >= 2) { x.fillStyle = rc; x.fillRect(-10.8, -4, 18.8, 1.3); }
    if (rank >= 3) { x.fillStyle = rc; x.fillRect(-11.6, 4.6, 20.4, 0.9); }
  } else {
    rrect(x, -4.6, -5.2, 8.8, 5.6, 1.4, kind === 'scout' ? '#6a4d33' : color); x.fillStyle = 'rgba(0,0,0,0.2)'; x.fillRect(-4.6, -1.4, 8.8, 1.8);
    if (rank >= 1) { x.fillStyle = rc; x.fillRect(-4.6, -5.2, 8.8, 1); }
  }
  line(x, 15.8 + 0, -7.6, 3.5, -6.4, '#2a211c', 0.7); // reins
  x.restore();
  for (const g of geo) if (!g.far || H.lie) leg(g);
  // the saddle, carried round by the pitch
  return [-0.5 * Math.cos(p) + 5 * Math.sin(p), by - 0.5 * Math.sin(p) - 5 * Math.cos(p)];
}

function drawMan(x: Ctx, type: string, color: string, rank: number, P: ManPose, tool: string, civ = '') {
  const C = civLook(civ), L0 = LOOKS[type] ?? LOOKS.militia;
  const L: Look = { ...L0, helm: C.helm?.[L0.helm] ?? L0.helm, shield: L0.shield && L0.shield !== 'round' && C.shield ? C.shield : L0.shield };
  const rc = rank > 0 ? RANK_COLORS[rank] : '';
  const metal = rank > 0 ? shade(rc, 0.12) : '#cfd4da';
  const dark = shade(color, -0.36);
  const ac = ARMOR_COL[L.armor];
  const wk = weaponOf(L, tool);
  x.save();
  if (P.dx || P.dy) x.translate(P.dx, P.dy);
  if (P.rot) x.rotate(P.rot);
  if (L.big) x.scale(1.08, 1.08);
  // ---- legs (world frame); the hips sit where the planted foot reaches the ground
  let hipY: number;
  const legc = L.armor === 'plate' ? '#9aa0a7' : L.armor === 'mail' ? '#70757c' : '#4a3b2c';
  const far = legPts(-1.5, 0, P.la, P.lk), near = legPts(1.5, 0, P.ra, P.rk);
  if (P.seat) hipY = 0;
  else hipY = -Math.max(far[5], near[5]) - ANKLE + P.drop;
  const drawLeg = (pt: number[], col: string, front: boolean) => {
    const [a, b, c, d, e, f] = pt.map((v, i) => (i % 2 ? v + hipY : v));
    if (L.robe) return;
    line(x, a, b, c, d, col, 2.7); line(x, c, d, e, f, col, 2.3);
    if (front) line(x, a + 0.5, b + 0.6, c + 0.4, d, 'rgba(255,255,255,0.2)', 0.6);
    // boot: the last part of the shin, and the foot pointing forward
    const t = 0.62; line(x, c + (e - c) * t, d + (f - d) * t, e, f, BOOT, 2.5);
    const fa = Math.atan2(f - d, e - c) - 1.57; line(x, e - 0.3, f + 0.2, e + Math.cos(fa) * 2.1, f + 0.2 + Math.sin(fa) * 2.1, BOOT, 1.9);
  };
  if (P.seat) {
    // astride: thigh forward along the horse's flank, shin hanging down to the stirrup
    const pt = legPts(1, 0, 1.25, 1.42);
    const [a, b, c, d, e, f] = pt;
    line(x, a, b, c, d, ac || '#4a3b2c', 2.7); line(x, c, d, e, f, ac || '#4a3b2c', 2.3); line(x, c + (e - c) * 0.55, d + (f - d) * 0.55, e, f, BOOT, 2.4); line(x, e, f + 0.2, e + 1.8, f + 0.3, BOOT, 1.8);
  }
  // ---- everything above the hips leans with the torso
  x.save();
  x.translate(0, hipY); x.rotate(P.bend);
  const shY = -TORSO - P.breath;
  const sF = [-SHX, shY + 1.2], sN = [SHX, shY + 1.2];
  const oH = [P.ox, shY + P.oy], wH = [P.hx, shY + P.hy];
  const wa = P.wa - P.bend; // weapon angles are given in the world; the arms live in the torso's frame
  if (P.two > 0) { oH[0] = wH[0] - Math.cos(wa) * P.two; oH[1] = wH[1] - Math.sin(wa) * P.two; }
  // cape for silver and gold veterans
  if (rank >= 2 && !L.robe) {
    x.fillStyle = rank === 3 ? shade(color, -0.12) : dark; x.beginPath(); x.moveTo(-4.4, shY + 0.8); x.quadraticCurveTo(-8 - P.sway, -3, -6.2 - P.sway * 1.6, 2.4); x.lineTo(-1.6, 1); x.closePath(); x.fill();
    line(x, -6.2 - P.sway * 1.6, 2.4, -1.6, 1, rc, rank === 3 ? 1 : 0.8); // hem in the rank metal
    line(x, -4.4, shY + 0.8, -6.2 - P.sway * 1.6, 2.4, shade(rc, -0.1), 0.6);
  }
  if (wk.startsWith('c:')) load(x, wk, shY, P, true);
  if (L.quiver) { line(x, -3.6, shY + 1, -5.4, -1.2, '#5a3f24', 2.4); line(x, -3.6, shY - 0.4, -2.8, shY - 2.6, '#e9e2cf', 0.7); line(x, -4.4, shY, -4.6, shY - 2.4, '#e9e2cf', 0.7); }
  x.restore();
  if (!P.seat) drawLeg(far, shade(legc, -0.28), false);
  x.save(); x.translate(0, hipY); x.rotate(P.bend);
  // far arm (behind the body unless it reaches across, as for a bow string or a hammered peg)
  const arm = (s: number[], h: number[], col: string, w: number) => { const [ex, ey] = elbow(s[0], s[1], h[0], h[1]); line(x, s[0], s[1], ex, ey, col, w); line(x, ex, ey, h[0], h[1], col, w * 0.88); circ(x, h[0], h[1], 1.25, SKIN); };
  const offCol = L.robe ? '#5e452e' : ac ? shade(ac, -0.15) : shade(color, -0.2);
  if (!P.offFront && P.two === 0) arm(sF, oH, offCol, 2.3);
  x.restore();
  if (!P.seat) drawLeg(near, legc, true);
  x.save(); x.translate(0, hipY); x.rotate(P.bend);
  // ---- torso: broad at the shoulders, narrow at the waist
  const top = shY + 0.4;
  if (L.robe) {
    poly(x, [-4.8, top, 4.8, top, 5.4 + P.ra * 2, -hipY - 1, -5.4 + P.la * 2, -hipY - 1], '#6f5237');
    poly(x, [1.6, top, 4.8, top, 5.4 + P.ra * 2, -hipY - 1, 2, -hipY - 1], 'rgba(0,0,0,0.16)');
    x.fillStyle = color; x.fillRect(-1, top + 0.4, 2, -hipY - top - 2.4); // faction stole
    line(x, -4, -1.4, 4, -1.4, '#d8cba6', 0.8);
    line(x, -1.6, -hipY - 0.6, 1.8, -hipY - 0.6, BOOT, 1.5);
    if (rank > 0) { x.fillStyle = rc; x.fillRect(-4.8, top + 0.2, 9.6, 1.1); }
  } else {
    const body = (col: string, y1: number) => { poly(x, [-5.1, top + 0.9, -4.3, top, 4.3, top, 5.1, top + 0.9, 3.9 + (y1 / shY) * 1.2, y1, -3.9 - (y1 / shY) * 1.2, y1], col); };
    body(color, 0.6);
    // tunic skirt over the thighs
    poly(x, [-4.1, -1.6, 4.1, -1.6, 4.6 + P.ra * 1.5, 2.6, -4.6 + P.la * 1.5, 2.6], shade(color, -0.12));
    if (ac) {
      body(ac, shY * 0.42);
      if (L.armor === 'mail') { x.fillStyle = 'rgba(255,255,255,0.2)'; for (let i = 0; i < 3; i++) x.fillRect(-4, top + 1.4 + i * 1.7, 8, 0.55); }
      if (L.armor === 'plate') { x.fillStyle = 'rgba(255,255,255,0.35)'; x.fillRect(-3.6, top + 1.1, 1.3, 3.6); }
      x.fillStyle = color; x.fillRect(-1.5, top + 1.4, 3, -shY * 0.58 - 1.6); // a tabard panel keeps the faction colour readable over armour
    }
    if (type === 'villager') { x.fillStyle = '#b89a6a'; x.fillRect(-2.3, top + 3.2, 4.6, -top - 3.4); }
    if (L.fur) { x.fillStyle = '#5a4634'; x.beginPath(); x.ellipse(0, top + 1, 5.8, 2.3, 0, 0, 6.3); x.fill(); }
    if (rank < 2) { x.fillStyle = C.trim; x.fillRect(-3.2, top + 0.1, 6.4, 0.8); } // the collar in the civilization's trim
    x.fillStyle = '#3a2a1a'; x.fillRect(-4.1, -2.6, 8.2, 1.3); // belt
    x.fillStyle = rank > 0 ? rc : '#c9a24a'; x.fillRect(-0.8, -2.8, 1.6, 1.7); // buckle
    if (rank >= 1) { x.fillStyle = rc; x.fillRect(-4.5, 1.8, 9, 0.8); } // hem in the rank metal
    if (rank >= 2) { x.fillStyle = rc; x.fillRect(-4.6, top + 0.5, 9.2, 1.2); }
    // the side away from the light, and a lit edge
    poly(x, [1.6, top + 0.2, 4.3, top, 5.1, top + 0.9, 3.9, -1.4, 1.2, -1.4], 'rgba(0,0,0,0.17)');
    x.fillStyle = 'rgba(255,255,255,0.13)'; x.fillRect(-4.3, top + 1.4, 1, -top - 4);
  }
  // shield on the off arm: always the faction colour, rimmed in the rank metal
  if (L.shield && P.two === 0 && !P.noWeapon) {
    const sx = oH[0] - 0.6, sy = oH[1] + 0.6, rim = rank > 0 ? rc : C.trim;
    x.save(); x.translate(sx, sy); x.scale(0.9, 0.9);
    if (L.shield === 'round') {
      const big = C.emblem === 'quarters' ? 5.6 : 5; // the broad painted shield of the north
      circ(x, 0, 0, big, rim); circ(x, 0, 0, big - 1.1, color);
      if (C.emblem === 'quarters') { x.fillStyle = shade(color, -0.42); x.beginPath(); x.moveTo(0, 0); x.arc(0, 0, big - 1.1, -1.57, 0); x.closePath(); x.moveTo(0, 0); x.arc(0, 0, big - 1.1, 1.57, 3.14); x.closePath(); x.fill(); }
      circ(x, 0, 0, 1.4, rank > 0 ? rc : '#c9ced4');
      x.fillStyle = 'rgba(0,0,0,0.18)'; x.beginPath(); x.arc(0, 0, big - 1.1, -1.2, 1.6); x.fill();
    } else {
      const w = L.shield === 'heater' ? 5 : 4.4, h = L.shield === 'kite' ? 8 : 6.4;
      if (C.shield === 'heater') { // a rounded heater with curved sides
        x.fillStyle = rim; x.beginPath(); x.moveTo(-w, -5); x.lineTo(w, -5); x.lineTo(w, 0); x.quadraticCurveTo(w, h - 2, 0, h); x.quadraticCurveTo(-w, h - 2, -w, 0); x.closePath(); x.fill();
        x.fillStyle = color; x.beginPath(); x.moveTo(-w + 1.1, -3.9); x.lineTo(w - 1.1, -3.9); x.lineTo(w - 1.1, 0); x.quadraticCurveTo(w - 1.1, h - 3, 0, h - 1.5); x.quadraticCurveTo(-w + 1.1, h - 3, -w + 1.1, 0); x.closePath(); x.fill();
      } else {
        poly(x, [-w, -5, w, -5, w, 1.2, 0, h, -w, 1.2], rim);
        poly(x, [-w + 1.1, -3.9, w - 1.1, -3.9, w - 1.1, 0.8, 0, h - 1.7, -w + 1.1, 0.8], color);
      }
      emblem(x, C.emblem, w, h);
      x.fillStyle = 'rgba(0,0,0,0.18)'; x.beginPath(); x.moveTo(0, -3.9); x.lineTo(w - 1.1, -3.9); x.lineTo(w - 1.1, 0.8); x.lineTo(0, h - 1.7); x.fill();
      if (rank > 0) circ(x, 0, C.emblem === 'cross' ? -1.1 : -2.8, 1.1, rc);
    }
    x.restore();
  }
  // ---- head (the helmets are drawn at the old head size and scaled down)
  const hcx = 0.5, hcy = shY - 3.9;
  x.fillStyle = shade(SKIN, -0.18); x.fillRect(hcx - 1.2, hcy + 2, 2.4, 2.2); // neck
  x.save(); x.translate(hcx, hcy); x.scale(HEAD_R / 3.7, HEAD_R / 3.7);
  helm(x, L, color, rank, rc, type, C);
  x.restore();
  // pauldrons mark every veteran
  if (rank > 0 && !L.robe) { circ(x, -4.3, shY + 1.4, 2.3, rc); circ(x, 4.3, shY + 1.4, 2.3, rc); circ(x, -4.7, shY + 0.8, 0.8, shade(rc, 0.55)); }
  // ---- weapon arm and weapon
  const armc = L.robe ? '#6f5237' : ac || shade(color, 0.08);
  if (P.noWeapon) { arm(sN, wH, armc, 2.5); }
  else {
    if (wk.startsWith('c:')) load(x, wk, shY, { ...P, hx: P.hx, hy: P.hy, ox: P.ox, oy: P.oy }, false);
    else if (wk !== 'none' && wk !== 'basket') weapon(x, wk, wH[0], wH[1], wa, metal, { ...P, ox: oH[0], oy: oH[1] });
    if (P.two > 0) arm(sF, oH, offCol, 2.3);
    arm(sN, wH, armc, 2.5);
    line(x, sN[0] - 0.3, sN[1] - 0.4, (sN[0] + wH[0]) / 2, (sN[1] + wH[1]) / 2 - 0.6, 'rgba(255,255,255,0.18)', 0.6);
    if (P.offFront) arm(sF, oH, offCol, 2.3);
    if (wk === 'basket') { const bx = oH[0], by2 = oH[1]; rrect(x, bx - 3.2, by2 - 0.6, 6.4, 4.6, 1.6, '#b08a57'); line(x, bx - 2.6, by2 + 1, bx + 2.6, by2 + 1, '#8a6238', 0.6); circ(x, bx - 1, by2 - 0.4, 1, '#c2233a'); circ(x, bx + 1, by2 - 0.6, 1, '#c2233a'); }
  }
  if (rank > 0 && L.robe) { x.strokeStyle = rc; x.lineWidth = 0.9; x.strokeRect(-4.2, shY + 0.6, 8.4, 0.9); }
  x.restore();
  x.restore();
  // a dropped weapon lies on the ground beside the body
  if (P.noWeapon && wk !== 'none' && wk !== 'basket') {
    const sP: ManPose = { ...P, slide: 0.3, draw: 0, wl: 1 };
    if (wk === 'bow' || wk === 'longbow') { x.save(); x.translate(2, 1.4); x.rotate(-1.57); x.scale(1, 0.6); weapon(x, wk, 0, 0, 0, metal, sP); x.restore(); }
    else weapon(x, wk, 1, 1.2, wk === 'staff' ? 0 : -0.12, metal, sP);
  }
}

/** Head and helmet, centred on the origin at the old head size (radius 3.7). */
function helm(x: Ctx, L: Look, color: string, rank: number, rc: string, type: string, C: CivLook) {
  const open = L.helm !== 'great' && L.helm !== 'hood' && L.helm !== 'coif' && L.helm !== 'bascinet';
  if (open && C.beard === 2) { x.fillStyle = C.hair; x.beginPath(); x.ellipse(-2.6, 2, 1.9, 3.4, 0.25, 0, 6.3); x.fill(); } // long hair down the back
  circ(x, 0, 0, 3.7, SKIN);
  x.fillStyle = 'rgba(120,70,40,0.22)'; x.beginPath(); x.arc(0, 0, 3.7, -0.3, 1.9); x.lineTo(0.6, 0.6); x.fill(); // jaw in shade
  if (L.helm !== 'great') { circ(x, 1.7, -0.2, 0.6, '#2a1d14'); if (L.helm !== 'coif') line(x, 0.8, 1.9, 2.4, 1.8, 'rgba(90,50,30,0.7)', 0.5); }
  const helmCol = rank > 0 ? rc : L.armor === 'plate' ? '#b3b9c1' : '#8f959c';
  switch (L.helm) {
    case 'none': x.fillStyle = '#5b4630'; x.beginPath(); x.arc(0, -0.4, 3.8, 3.5, 5.9); x.fill(); circ(x, 0, -2.9, 1.7, SKIN); break;
    case 'hat': x.fillStyle = '#5b3d24'; x.beginPath(); x.arc(0, -0.7, 3.8, 3.25, 6.15); x.fill(); x.fillStyle = '#c9a85c'; x.beginPath(); x.ellipse(0, -3.1, 5.6, 1.5, 0, 0, 6.3); x.fill(); rrect(x, -2.6, -5.6, 5.2, 3, 1.4, '#d8b96a'); break;
    case 'hood': x.fillStyle = rank > 0 ? shade(rc, -0.2) : shade(color, -0.28); x.beginPath(); x.arc(-0.4, -0.5, 4.3, 2.5, 6.7); x.lineTo(-3.9, 3.6); x.closePath(); x.fill(); break;
    case 'cap': x.fillStyle = rank > 0 ? rc : '#6b5137'; x.beginPath(); x.arc(0, -0.9, 4, 3.14, 6.28); x.fill(); break;
    case 'coif': x.fillStyle = helmCol; x.beginPath(); x.arc(-0.2, -0.3, 4.2, 2.3, 6.9); x.fill(); circ(x, 1.2, 0.3, 2.3, SKIN); circ(x, 1.8, 0, 0.55, '#2a1d14'); break;
    case 'kettle': x.fillStyle = helmCol; x.beginPath(); x.arc(0, -1.2, 3.7, 3.14, 6.28); x.fill(); x.beginPath(); x.ellipse(0, -1.2, 5.9, 1.5, 0, 0, 6.3); x.fill(); x.fillStyle = 'rgba(255,255,255,0.3)'; x.fillRect(-2.4, -4.2, 1.3, 2); break;
    case 'nasal': x.fillStyle = helmCol; x.beginPath(); x.arc(0, -0.6, 4.1, 3.0, 6.42); x.fill(); x.fillRect(1.5, -1.2, 1.1, 3.8); x.fillStyle = 'rgba(255,255,255,0.3)'; x.fillRect(-2.6, -3.9, 1.3, 2.2); break;
    case 'great': rrect(x, -4.2, -4.7, 8.4, 8.7, 2.1, helmCol); x.fillStyle = '#1e2227'; x.fillRect(-0.4, -1.8, 4.3, 1.2); x.fillStyle = 'rgba(255,255,255,0.32)'; x.fillRect(-3.1, -3.6, 1.4, 5.6); x.fillStyle = 'rgba(0,0,0,0.25)'; x.fillRect(1.2, -0.2, 0.8, 3.6); break;
    case 'spangen': // a ribbed dome with spectacle guards round the eyes
      x.fillStyle = helmCol; x.beginPath(); x.arc(0, -0.5, 4, 3.0, 6.42); x.fill();
      x.strokeStyle = helmCol; x.lineWidth = 0.9; x.beginPath(); x.arc(1.7, -0.1, 1.1, 0, 6.3); x.stroke(); x.fillRect(2.7, -1.2, 0.9, 2.6);
      line(x, 0, -4.4, 0.6, -0.9, 'rgba(0,0,0,0.25)', 0.6); x.fillStyle = 'rgba(255,255,255,0.3)'; x.fillRect(-2.5, -3.6, 1.2, 2); break;
    case 'bascinet': // a pointed dome over a mail hood that frames the face
      x.fillStyle = shade(helmCol, -0.12); x.beginPath(); x.arc(-0.2, 0.2, 4.3, 1.6, 7.2); x.fill(); circ(x, 1.3, 0.4, 2.3, SKIN); circ(x, 1.8, 0, 0.55, '#2a1d14');
      x.fillStyle = helmCol; x.beginPath(); x.moveTo(-3.9, -1); x.quadraticCurveTo(-3.4, -4.6, 0.6, -6.6); x.quadraticCurveTo(3.4, -4.2, 3.9, -1.2); x.closePath(); x.fill();
      x.fillStyle = 'rgba(255,255,255,0.3)'; x.fillRect(-2.4, -3.8, 1.1, 2.4); break;
    case 'horned': x.fillStyle = rank > 0 ? rc : '#80868d'; x.beginPath(); x.arc(0, -0.6, 4.1, 3.14, 6.28); x.fill(); x.strokeStyle = '#ece5d2'; x.lineWidth = 1.6; x.beginPath(); x.moveTo(-3.6, -2.2); x.quadraticCurveTo(-7.4, -3.4, -6.2, -7.4); x.stroke(); x.beginPath(); x.moveTo(3.6, -2.2); x.quadraticCurveTo(7.4, -3.4, 6.2, -7.4); x.stroke(); line(x, -1.6, 2.2, 2.6, 3.6, '#8a5a34', 2.2); break;
  }
  if (open && C.beard === 2) poly(x, [-0.4, 1.4, 3.6, 1.3, 3.2, 3.6, 1.4, 5.6, -0.6, 3.6], C.hair); // a full beard
  else if (open && C.beard === 1) { poly(x, [0.6, 2.2, 3.4, 1.8, 2.8, 3.8, 1.2, 4], C.hair); }
  else if (open && L.helm !== 'none' && L.helm !== 'hat') { x.fillStyle = C.hair; x.fillRect(-3.6, 0.2, 1.4, 1.8); } // hair below the helmet's rim
  if (rank > 0 && (L.helm === 'none' || L.helm === 'hood' || L.helm === 'hat')) { x.strokeStyle = rc; x.lineWidth = 1.3; x.beginPath(); x.arc(0, -0.2, 4, 3.5, 5.9); x.stroke(); }
  // plume and crest
  if (rank === 3 || type === 'royalKnight') {
    x.fillStyle = rank === 3 ? '#fff3b0' : color; x.beginPath(); x.moveTo(-1, -4.2); x.quadraticCurveTo(-6, -12.5, 2.8, -10.5); x.quadraticCurveTo(-0.4, -8.6, 1.1, -4.2); x.closePath(); x.fill();
    if (rank === 3) circ(x, -0.6, -9, 1.3, color);
  } else if (rank === 2 && !['hood', 'none', 'hat'].includes(L.helm)) {
    // a white horsehair crest sweeping back: silver reads apart from plain steel at a glance
    x.fillStyle = '#f4f6f8'; x.beginPath(); x.moveTo(1.2, -4.3); x.quadraticCurveTo(0.4, -9.2, -4.6, -8.4); x.quadraticCurveTo(-1.6, -7.2, -1.4, -4.1); x.closePath(); x.fill();
    line(x, 1, -4.6, -3.6, -8.2, '#b9c0c9', 0.5);
  }
}

/** The device on a kite or heater shield (w, h: the shield's half width and point). */
function emblem(x: Ctx, kind: CivLook['emblem'], w: number, h: number) {
  if (kind === 'lily') { // a gold lily: three petals on a band
    const c = '#f2d36b';
    x.fillStyle = c; x.beginPath(); x.ellipse(0, -1.2, 0.9, 2.2, 0, 0, 6.3); x.fill();
    x.beginPath(); x.ellipse(-1.9, -0.6, 0.7, 1.6, -0.7, 0, 6.3); x.fill(); x.beginPath(); x.ellipse(1.9, -0.6, 0.7, 1.6, 0.7, 0, 6.3); x.fill();
    x.fillRect(-2.2, 0.6, 4.4, 0.8); x.beginPath(); x.ellipse(0, 2.2, 0.7, 1.1, 0, 0, 6.3); x.fill();
  } else if (kind === 'eagle') { // a black eagle, wings spread
    poly(x, [0, -3.2, 0.9, -1.6, 3.6, -2.6, 2.6, 0.4, 0.9, 0.6, 1.4, 3, 0, 2.2, -1.4, 3, -0.9, 0.6, -2.6, 0.4, -3.6, -2.6, -0.9, -1.6], '#1f1b17');
    circ(x, 0, -2.6, 0.75, '#1f1b17');
  } else { // a white cross
    x.fillStyle = 'rgba(255,255,255,0.85)'; x.fillRect(-0.55, -3.4, 1.1, h + 0.6); x.fillRect(-w + 1.6, -1.6, w * 2 - 3.2, 1.1);
  }
}

/** A rider and his horse. */
function drawRider(x: Ctx, type: string, color: string, rank: number, strip: string, f: number, tool: string, civ: string) {
  const L = LOOKS[type];
  const rc = rank > 0 ? RANK_COLORS[rank] : '';
  const H: HorsePose = { t: -1, pitch: 0, fold: 0, lie: false, breath: 0 };
  if (strip === 'base') { if (f >= WALK0) { H.t = ((f - WALK0) / WALKN) * TAU; H.pitch = Math.sin(H.t + 0.6) * 0.05; } else H.breath = f === 1 ? 1 : 0; }
  else if (strip === 'attack') H.pitch = [0, -0.05, 0.04, 0.03, 0][f];
  else if (strip === 'idle') { H.graze = f === 0; H.breath = 0.5; }
  else if (strip === 'death') { H.pitch = [-0.14, 0.16, 0.05, 0, 0][f]; H.fold = [0, 0.55, 1, 0, 0][f]; H.lie = f >= 3; }
  const P = poseFor(L, weaponOf(L, tool), strip, f, true);
  const [sx, sy] = drawHorse(x, L.mount!, color, rank, rc, H, civLook(civ));
  x.save();
  if (strip === 'death' && f >= 3) { x.translate(4, 5); } // thrown clear, lying in front of the horse
  else if (strip === 'death' && f === 2) { x.translate(sx - 3, sy + 6); P.seat = false; P.noWeapon = true; P.rot = -1.0; P.drop = 2; P.ra = 0.5; P.rk = 0.9; P.la = 0.3; P.lk = 0.6; }
  else { x.translate(sx, sy); if (strip === 'death' && f === 1) x.rotate(0.22); }
  drawMan(x, type, color, rank, P, tool, civ);
  x.restore();
}

function drawSiege(x: Ctx, type: string, color: string, rank: number, strip: string, f: number) {
  const wood = '#7d5935', dk = '#4f371f', lt = '#9a7446';
  const rc = rank > 0 ? RANK_COLORS[rank] : '';
  const atk = strip === 'attack' ? f : -1, dying = strip === 'death' ? f : -1;
  const roll = strip === 'base' && f >= WALK0 ? ((f - WALK0) / WALKN) * (Math.PI / 2) : 0;
  const bounce = strip === 'base' && f >= WALK0 ? ((f - WALK0) % 2 ? -0.4 : 0) : atk === 2 ? -0.7 : 0;
  const wheel = (wx: number, gone = false) => {
    if (gone) { ell(x, wx + 3, -1.2, 4.2, 1.4, dk); ell(x, wx + 3, -1.4, 2.8, 0.9, lt); return; }
    circ(x, wx, -3.8, 3.9, dk); circ(x, wx, -3.8, 2.6, lt); circ(x, wx, -3.8, 1, dk);
    for (let i = 0; i < 4; i++) line(x, wx, -3.8, wx + Math.cos(roll + i * 1.57) * 3.4, -3.8 + Math.sin(roll + i * 1.57) * 3.4, dk, 0.8);
  };
  x.save();
  x.translate(0, bounce);
  if (dying >= 0) { x.translate(-10, 0); x.rotate([0.04, 0.1, 0.18, 0.22, 0.22][dying]); x.translate(10, [0, 0, 0.5, 1.8, 2][dying]); }
  if (type === 'ram') {
    const push = atk >= 0 ? [0, -4, 6, 4, 1][atk] : 0;
    line(x, -10 + push, -8.5, 17 + push, -8.5, dk, 3.6); // the ram itself
    circ(x, 18 + push, -8.5, 2.8, rank > 0 ? rc : '#8d9299');
    if (dying < 3) {
      poly(x, [-14, -4, -11, -19, 11, -19, 14, -4], wood); // sloped frame
      poly(x, [-12.2, -10, -11, -19, 11, -19, 12.2, -10], color); // hide roof in the faction colour
      x.strokeStyle = shade(color, -0.3); x.lineWidth = 0.8; for (let i = -8; i <= 8; i += 4) { x.beginPath(); x.moveTo(i, -19); x.lineTo(i * 1.1, -10); x.stroke(); }
      x.fillStyle = rank > 0 ? rc : dk; x.fillRect(-12.6, -10.6, 25.2, 1.5);
      line(x, -11, -19, 11, -19, lt, 1.4);
    } else {
      // the frame has collapsed: a heap of timber under the torn hide
      poly(x, [-15, -3, -9, -12, 6, -13, 15, -3], wood); poly(x, [-12, -7, -6, -13, 8, -12, 12, -6], color);
      line(x, -13, -10, 9, -15, lt, 1.4); line(x, -6, -14, 13, -8, dk, 1.4);
    }
    wheel(-9); wheel(9, dying >= 2);
  } else {
    rrect(x, -14, -8, 28, 5.4, 1.4, wood);
    x.fillStyle = color; x.fillRect(-14, -8, 28, 1.7);
    if (dying < 3) { line(x, -7, -8, -1, -21, dk, 2.3); line(x, 6, -8, -1, -21, dk, 2.3); line(x, -9, -13, 8, -13, dk, 1.4); }
    else { line(x, -7, -8, 3, -16, dk, 2.3); line(x, 6, -8, 12, -11, dk, 2.3); }
    // throwing arm: cocked back with a stone, whipped forward at the release, swung back empty
    const a = atk >= 0 ? [2.6, 2.85, 1.35, 0.95, 2.1][atk] : dying >= 3 ? 3.0 : 2.6;
    const px = dying >= 3 ? 3 : -1, py = dying >= 3 ? -16 : -21;
    const ex = px + Math.cos(a) * 15, ey = py - Math.sin(a) * 11;
    line(x, px - Math.cos(a) * 5, py + Math.sin(a) * 4, ex, ey, lt, 2.2);
    rrect(x, px - Math.cos(a) * 5 - 2.2, py + Math.sin(a) * 4 - 1, 4.4, 4.4, 1, '#55514c'); // counterweight
    if (atk < 2 && dying < 0) circ(x, ex, ey - 1.6, 2.3, '#6a6660');
    if (rank > 0) { x.fillStyle = rc; x.fillRect(-14, -4.2, 28, 1.4); }
    wheel(-9.5); wheel(9.5, dying >= 2);
  }
  x.restore();
  if (dying >= 3) { x.globalCompositeOperation = 'source-atop'; x.fillStyle = 'rgba(30,20,12,0.35)'; x.fillRect(-40, -40, 80, 60); x.globalCompositeOperation = 'source-over'; }
}

function drawAnimal(x: Ctx, type: string, strip: string, f: number) {
  const walking = strip === 'base' && f >= WALK0, t = walking ? ((f - WALK0) / WALKN) * TAU : 0;
  const lunge = strip === 'attack' ? [0, -1.5, 2.6, 1.6, 0.5][f] : 0;
  const dying = strip === 'death' ? f : -1;
  x.save();
  if (dying >= 0) { x.translate([0, 1, 3, 4, 4][dying], [0, 0.5, 1.5, 2.5, 2.5][dying]); x.rotate([0.1, 0.35, 0.9, 1.45, 1.5][dying] * -0.35); }
  x.translate(lunge, walking ? -Math.abs(Math.sin(t)) * 0.6 : 0);
  // four legs in a walking sequence: hind, fore, hind, fore
  const legs = (pts: [number, number][], top: number, col: string, w: number) => { for (const [lx, off] of pts) { const sw = walking ? Math.sin(t + off * TAU) * 1.9 : 0; line(x, lx, top, lx + sw, dying >= 3 ? top + 3 : -0.2, col, w); } };
  if (type === 'deer') {
    const c = '#b3804d', d = '#84593a';
    legs([[-5, 0], [-3, 0.5], [4, 0.25], [6, 0.75]], -7, d, 1.35);
    ell(x, 0.5, -9.6, 7.6, 3.9, c); ell(x, -1, -8.4, 5, 2, '#d3a877');
    const graze = strip === 'base' && f === 1 ? 4 : 0;
    poly(x, [5, -10.5, 8.2, -18.5 + graze, 11.8, -17.6 + graze, 11.2, -14.4 + graze, 8.8, -13.6 + graze, 7.8, -8], c);
    circ(x, 10.6, -16.6 + graze, 0.6, '#16110d');
    line(x, 8.6, -18.6 + graze, 7, -23 + graze, '#ece2c8', 1); line(x, 7.6, -21 + graze, 5.6, -22.4 + graze, '#ece2c8', 0.9); line(x, 9.8, -18.4 + graze, 11.4, -22.8 + graze, '#ece2c8', 1); line(x, 10.8, -21 + graze, 12.8, -21.8 + graze, '#ece2c8', 0.9);
    circ(x, -7, -10.8, 1.5, '#f3ead8');
  } else {
    const c = '#4c3d36', d = '#2c2320';
    legs([[-6, 0], [-3, 0.5], [4, 0.25], [7, 0.75]], -5, d, 1.9);
    ell(x, 0, -8, 9.8, 5.4, c); ell(x, 9, -7.4, 4.4, 3.7, c, 0.2);
    poly(x, [-7, -12.4, 0, -15.2, 8, -12], d);
    line(x, 11.6, -6, 13.8, -8.2, '#f1ead9', 1.4); circ(x, 10.2, -8.4, 0.6, '#f3d9c9');
    line(x, -9.6, -9, -11.6, -11.4, d, 1.1);
  }
  x.restore();
}

function drawUnitFrame(x: Ctx, type: string, color: string, rank: number, strip: string, f: number, tool: string, civ = '') {
  const cls = UNITS[type]?.cls;
  if (cls === 'animal') drawAnimal(x, type, strip, f);
  else if (cls === 'siege') drawSiege(x, type, color, rank, strip, f);
  else if (LOOKS[type]?.mount) drawRider(x, type, color, rank, strip, f, tool, civ);
  else { const L = LOOKS[type] ?? LOOKS.militia; drawMan(x, type, color, rank, poseFor(L, weaponOf(L, tool), strip, f, false), tool, civ); }
}

/**
 * One strip of a unit's frames, facing right (mirror it for left). Built on first use.
 * strip: 'base' | 'attack' | 'death' | a work strip ('w:chop' …). tool: what a villager holds.
 */
export function unitStrip(type: string, color: string, rank: number, strip: string, tool = '', glow = true, civ = ''): HTMLCanvasElement {
  const key = `us|${type}|${color}|${rank}|${strip}|${tool}|${glow && rank === 3}|${civ}`;
  const c = stripGet(key);
  if (c) return c;
  const t0 = performance.now(), b = buildStrip(type, color, rank, strip, tool, glow, civ);
  buildMs += performance.now() - t0; buildMax = Math.max(buildMax, buildMs);
  return stripPut(key, b);
}

// ---- strip memory
//
// Every (type, colour, rank, strip, tool, civ) is a canvas of its own, and a long game with
// four players meets hundreds of them. Strips remember when they were last drawn (game time);
// once a second (unitStripTick) those not drawn for STRIP_IDLE seconds are dropped, but only while
// the total is over STRIP_BUDGET, so a small game keeps everything and nothing on screen is
// ever dropped. Over STRIP_HARD the idle time shrinks to STRIP_IDLE_HARD. A dropped strip is
// simply rebuilt if its unit comes back into view.
interface StripEntry { c: HTMLCanvasElement; used: number; bytes: number }
const strips = new Map<string, StripEntry>();
/** The key each strip canvas is stored under (its mirror lives at key + '|M'). */
const stripKey = new WeakMap<HTMLCanvasElement, string>();
export const STRIP_BUDGET = 32 << 20, STRIP_HARD = 160 << 20, STRIP_IDLE = 60, STRIP_IDLE_HARD = 8;
let stripBytes = 0, stripClock = 0, lastSweep = 0, stripBuilt = 0, stripDropped = 0;
function stripGet(key: string): HTMLCanvasElement | undefined {
  const e = strips.get(key);
  if (!e) return undefined;
  e.used = stripClock;
  return e.c;
}
function stripPut(key: string, c: HTMLCanvasElement): HTMLCanvasElement {
  const bytes = c.width * c.height * 4, old = strips.get(key);
  if (old) stripBytes -= old.bytes;
  strips.set(key, { c, used: stripClock, bytes });
  stripKey.set(c, key);
  stripBytes += bytes; stripBuilt++;
  return c;
}
/**
 * Called once per drawn frame with the game time (seconds), so a paused game drops nothing;
 * drops strips that have gone unused. Returns how many were dropped.
 */
export function unitStripTick(now: number): number {
  buildMs = 0;
  if (now < stripClock - 1) { for (const e of strips.values()) e.used = now; lastSweep = now; } // a new or loaded game: time starts again
  stripClock = now;
  if (now - lastSweep < 1) return 0;
  lastSweep = now;
  if (stripBytes <= STRIP_BUDGET) return 0;
  const idle = stripBytes > STRIP_HARD ? STRIP_IDLE_HARD : STRIP_IDLE;
  let n = 0;
  for (const [k, e] of strips) {
    if (now - e.used <= idle) continue;
    strips.delete(k); stripBytes -= e.bytes; n++;
    if (stripBytes <= STRIP_BUDGET * 0.8) break;
  }
  stripDropped += n;
  return n;
}
/** Strip memory figures (developer panel and playtests). */
export function unitStripStats() { const m = buildMax; buildMax = 0; return { bytes: stripBytes, count: strips.size, built: stripBuilt, dropped: stripDropped, worstBuildMs: +m.toFixed(1) }; }
function buildStrip(type: string, color: string, rank: number, strip: string, tool: string, glow: boolean, civ: string): HTMLCanvasElement {
  let c: HTMLCanvasElement;
  const G = unitGeom(type), n = STRIP_FRAMES[strip] ?? 1;
  const tl = strip.startsWith('w:') ? WORK[strip].tool : tool;
  const [cv, x] = canvas(G.w * n, G.h);
  for (let f = 0; f < n; f++) {
    x.save();
    x.beginPath(); x.rect(f * G.w, 0, G.w, G.h); x.clip();
    x.translate(f * G.w + G.fx, G.fy);
    drawUnitFrame(x, type, color, rank, strip, f, tl, civ);
    x.restore();
  }
  c = UNITS[type]?.cls === 'animal' ? cv : outline(cv, G, n);
  if (rank === 3 && glow) {
    // a soft golden halo makes Gold veterans unmistakable in a crowd
    const base = c;
    const [g, gx] = canvas(G.w * n, G.h);
    gx.setTransform(1, 0, 0, 1, 0, 0);
    gx.shadowColor = 'rgba(255,208,64,0.95)'; gx.shadowBlur = 4 * S;
    gx.drawImage(base, 0, 0);
    gx.shadowBlur = 0; gx.drawImage(base, 0, 0);
    c = g;
  }
  return c;
}

/** Where a unit's ground shadow lies, in logical pixels from its feet (the renderer draws the same rectangle). */
export function unitShadowRect(type: string): [number, number, number, number] {
  const r = unitRadius(type) * 32;
  return [-r * 1.35, -r * 0.66, r * 3.6, r * 1.5];
}
const shadowFits = new Map<string, boolean>();
/**
 * A strip with the ground shadow already under every frame, facing right or left (the shadow
 * falls to the right either way). Drawing a unit is then one image instead of two. Both
 * facings are made together; the plain strip is not kept unless something else asked for it.
 * Null when the shadow does not fit inside the unit's cell (siege engines, animals).
 */
export function unitStripShadowed(type: string, color: string, rank: number, strip: string, tool: string, glow: boolean, left: boolean, civ = ''): HTMLCanvasElement | null {
  const key = `uss|${type}|${color}|${rank}|${strip}|${tool}|${glow && rank === 3}|${civ}`;
  let c = stripGet(key + (left ? 'L' : 'R'));
  if (c) return c;
  const G = unitGeom(type), [sx, sy, sw, sh] = unitShadowRect(type);
  let fits = shadowFits.get(type);
  if (fits === undefined) {
    fits = UNITS[type]?.cls !== 'animal' && UNITS[type]?.cls !== 'siege' && G.fx + sx >= 0 && G.fx + sx + sw <= G.w && G.w - G.fx + sx >= 0 && G.w - G.fx + sx + sw <= G.w && G.fy + sy >= 0 && G.fy + sy + sh <= G.h;
    shadowFits.set(type, fits);
  }
  if (!fits) return null;
  // this frame has spent its building time: stand in with a strip of the same soldier already
  // at hand (first frame only, see stripStandIn), and build this one in a later frame
  const fam = `${type}|${color}|${civ}|${left ? 'L' : 'R'}`;
  stripStandIn = false;
  if (buildMs > BUILD_MS) { const si = standIns.get(fam); if (si) { stripStandIn = true; return si; } }
  const t0 = performance.now();
  const plain = strips.get(`us|${type}|${color}|${rank}|${strip}|${tool}|${glow && rank === 3}|${civ}`)?.c ?? buildStrip(type, color, rank, strip, tool, glow, civ);
  const n = Math.round(plain.width / (G.w * S)), blob = shadowBlob();
  for (const lf of [false, true]) {
    const [cv, x] = canvas(G.w * n, G.h);
    const foot = lf ? G.w - G.fx : G.fx;
    for (let f = 0; f < n; f++) x.drawImage(blob, f * G.w + foot + sx, G.fy + sy, sw, sh);
    x.setTransform(1, 0, 0, 1, 0, 0);
    if (lf) { const cw = G.w * S; for (let f = 0; f < n; f++) { x.setTransform(-1, 0, 0, 1, (2 * f + 1) * cw, 0); x.drawImage(plain, f * cw, 0, cw, plain.height, f * cw, 0, cw, plain.height); } }
    else x.drawImage(plain, 0, 0);
    stripPut(key + (lf ? 'L' : 'R'), cv);
    if (lf === left) c = cv;
    const fk = `${type}|${color}|${civ}|${lf ? 'L' : 'R'}`;
    if (strip === 'base' && !standIns.has(fk)) { const [one, ox] = canvas(G.w, G.h); ox.setTransform(1, 0, 0, 1, 0, 0); ox.drawImage(cv, 0, 0, G.w * S, G.h * S, 0, 0, G.w * S, G.h * S); standIns.set(fk, one); }
  }
  buildMs += performance.now() - t0; buildMax = Math.max(buildMax, buildMs);
  return c!;
}
/** Set by unitStripShadowed when it returned a stand-in: draw its frame 0 (standing) this frame. */
export let stripStandIn = false;
/**
 * One standing frame of each soldier (type, colour, civ, facing; about 47 KB each, never
 * dropped), lent while his own strip waits to be built, so coming back to an army whose strips
 * were let go spreads the rebuilding over a few frames instead of stalling one.
 */
const standIns = new Map<string, HTMLCanvasElement>();
/** Milliseconds of strip building per frame before the rest wait for later frames (when a stand-in exists). */
const BUILD_MS = 4;
let buildMs = 0, buildMax = 0;
/**
 * The same strip facing left: every frame flipped inside its own cell, so the unit stands at
 * (w - fx, fy). Made on first use; drawing it needs no transform change per unit.
 */
export function unitStripLeft(c: HTMLCanvasElement, type: string): HTMLCanvasElement {
  const key = (stripKey.get(c) ?? '?') + '|M';
  let m = stripGet(key);
  if (m && m.width === c.width) return m;
  const G = unitGeom(type), cw = G.w * S, n = Math.round(c.width / cw);
  m = document.createElement('canvas'); m.width = c.width; m.height = c.height;
  const x = m.getContext('2d')!;
  for (let f = 0; f < n; f++) { x.setTransform(-1, 0, 0, 1, (2 * f + 1) * cw, 0); x.drawImage(c, f * cw, 0, cw, c.height, f * cw, 0, cw, c.height); }
  if (stripKey.has(c)) stripPut(key, m);
  return m;
}
/** Bytes held by unit strips built so far (for the developer panel and the playtest). */
export function unitStripBytes(): number { return stripBytes; }

/**
 * A thin dark edge so a soldier stands out from the ground: firmer on the shaded lower right,
 * faint on the lit upper left, instead of an even sticker outline.
 */
function outline(src: HTMLCanvasElement, G: UnitGeom, n: number): HTMLCanvasElement {
  const [sil, sx] = canvas(G.w * n, G.h);
  sx.setTransform(1, 0, 0, 1, 0, 0);
  sx.drawImage(src, 0, 0);
  sx.globalCompositeOperation = 'source-in'; sx.fillStyle = '#17110b'; sx.fillRect(0, 0, sil.width, sil.height);
  const [o, ox] = canvas(G.w * n, G.h);
  ox.setTransform(1, 0, 0, 1, 0, 0);
  const cw = G.w * S, ch = G.h * S;
  for (let f = 0; f < n; f++) {
    ox.save(); ox.beginPath(); ox.rect(f * cw, 0, cw, ch); ox.clip();
    for (const [dx, dy, a] of [[1, 0, 0.5], [0, 1, 0.55], [1, 1, 0.4], [-1, 0, 0.26], [0, -1, 0.22]]) { ox.globalAlpha = a; ox.drawImage(sil, f * cw, 0, cw, ch, f * cw + dx, dy, cw, ch); }
    ox.restore();
  }
  ox.globalAlpha = 1; ox.drawImage(src, 0, 0);
  return o;
}

/** A standing, right-facing picture of a unit for the HUD. */
export function unitPortrait(type: string, color: string, rank: number, civ = ''): HTMLCanvasElement {
  const key = `up|${type}|${color}|${rank}|${civ}`;
  let c = cache.get(key);
  if (c) return c;
  const [cv, x] = canvas(40, 40);
  const cls = UNITS[type]?.cls, mounted = !!LOOKS[type]?.mount;
  if (mounted) { x.translate(17, 38.5); x.scale(0.72, 0.72); }
  else if (cls === 'siege' || cls === 'animal') { x.translate(19, 33); x.scale(0.95, 0.95); }
  else { const k = LOOKS[type]?.big ? 0.9 : 1.04; x.translate(18, 38.5); x.scale(k, k); }
  drawUnitFrame(x, type, color, rank, 'base', 0, '', civ);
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
/** How far this building type's shadow canvas reaches past its footprint: enough for the shadow of its highest point. */
export function shadowPad(type: string): number { const cfg = BUILDINGS[type]; return Math.max(SHADOW_PAD, Math.ceil(SHADOW_SHEAR * (btop(type) + cfg.h * 32))); }

function paint(type: string, civId: string, color: string, variant: string, age: number): { cv: HTMLCanvasElement; meta: BuildingMeta; shadow: HTMLCanvasElement } {
  const cfg = BUILDINGS[type], BTOP = btop(type);
  const w = cfg.w * 32, h = cfg.h * 32, base = BTOP + h - 3;
  const [ground, g] = canvas(w, h + BTOP);
  const [body, x] = canvas(w, h + BTOP);
  const meta: BuildingMeta = { flags: [], smoke: [], mill: null, plan: [] };
  drawBuilding({ x, g, civ: CIVS[civId] ?? CIVS.english, color, meta, W: w, H: h, base, age, top: BTOP }, type, variant);
  meta.fire = fireSpots(meta.plan ?? []);
  // the cast shadow: the structure's silhouette laid over to the right along the ground
  const pad = shadowPad(type);
  const [shadow, sx] = canvas(w + pad, h + BTOP, 1);
  if (!cfg.walkable) {
    sx.save();
    sx.transform(1, 0, -SHADOW_SHEAR, SHADOW_FLAT, SHADOW_SHEAR * base, base * (1 - SHADOW_FLAT));
    sx.drawImage(body, 0, 0, w, h + BTOP);
    sx.restore();
    sx.globalCompositeOperation = 'source-in'; sx.fillStyle = '#0b0d14'; sx.fillRect(0, 0, w + pad, h + BTOP);
  }
  g.setTransform(1, 0, 0, 1, 0, 0); g.drawImage(body, 0, 0);
  return { cv: ground, meta, shadow };
}

/** The shadow a finished building throws on the ground. Draw it at the sprite's origin, `shadowPad(type)` wider, before any building. */
export function buildingShadow(type: string, civId: string, variant = '', age = 2): HTMLCanvasElement {
  const key = `bs|${type}|${civId}|${variant}|${age}`;
  let c = cache.get(key);
  if (!c) { buildingSprite(type, civId, '#888888', 0, variant, age); c = cache.get(key)!; }
  return c;
}

/**
 * Building picture. damage: 0 sound · 1 battered · 2 nearly ruined. variant: wall orientation ('h', 'v' or 'x')
 * or farm layout. age: the owner's age (0 Dark, 1 Feudal, 2 Castle); buildings are rebuilt in the style of each age.
 */
export function buildingSprite(type: string, civId: string, color: string, damage = 0, variant = '', age = 2): HTMLCanvasElement {
  age = BUILDINGS[type].walkable ? 2 : Math.max(0, Math.min(2, age | 0)); // fields look the same in every age
  const key = `b|${type}|${civId}|${color}|${damage}|${variant}|${age}`;
  let c = cache.get(key);
  if (c) return c;
  if (damage === 0) {
    const { cv, meta, shadow } = paint(type, civId, color, variant || 'h', age);
    metas.set(`${type}|${civId}|${variant}|${age}`, meta);
    if (!cache.has(`bs|${type}|${civId}|${variant}|${age}`)) cache.set(`bs|${type}|${civId}|${variant}|${age}`, shadow);
    c = cv;
  } else {
    // scorch marks, cracks and holes, clipped to the building's own shape
    const src = buildingSprite(type, civId, color, 0, variant, age);
    const W = src.width / S, H = src.height / S, BTOP = btop(type);
    const [d, x] = canvas(W, H);
    x.drawImage(src, 0, 0, W, H);
    if (!BUILDINGS[type].walkable) {
      // soot and cracks where the fires are, clipped to the building's own shape; when nearly
      // ruined, roofs broken open to the charred rafters
      const spots = buildingMeta(type, civId, age, variant).fire ?? [];
      x.globalCompositeOperation = 'source-atop';
      const n = damage === 1 ? Math.min(2, spots.length) : spots.length;
      for (let i = 0; i < n + (damage === 1 ? 3 : 8); i++) {
        const [px, py] = i < n ? spots[i] : [hash(i, type.length) * W, BTOP * 0.5 + hash(type.length, i + 3) * (H - BTOP * 0.5)];
        const r = (i < n ? 7 : 4) + hash(i, 7) * (damage === 1 ? 5 : 9);
        const g = x.createRadialGradient(px, py, 0, px, py - r * 0.3, r); g.addColorStop(0, `rgba(20,14,10,${damage === 1 ? 0.6 : 0.85})`); g.addColorStop(1, 'rgba(20,14,10,0)');
        x.fillStyle = g; x.fillRect(px - r, py - r * 1.4, r * 2, r * 2.4);
        x.strokeStyle = 'rgba(15,10,8,0.7)'; x.lineWidth = 0.8; x.beginPath(); x.moveTo(px, py);
        let cx = px, cy = py; for (let k = 0; k < 4; k++) { cx += (hash(i * 7 + k, 1) - 0.5) * 9; cy += hash(k, i * 5 + 2) * 6; x.lineTo(cx, cy); } x.stroke();
      }
      if (damage === 2) for (let i = 0; i < Math.min(3, spots.length); i++) {
        const [px, py] = spots[i], rw = 4 + hash(i, 2) * 3, rh = 2.6 + hash(2, i) * 2;
        x.fillStyle = 'rgba(22,14,8,0.92)'; x.beginPath(); x.ellipse(px, py, rw, rh, hash(i, i) - 0.5, 0, 6.3); x.fill();
        for (let k = -1; k <= 1; k++) line(x, px + k * 2.6 - 1.5, py + rh * 0.8, px + k * 2.6 + 1.5, py - rh * 0.8, '#3b2a1a', 0.9);
      }
    }
    c = d;
  }
  cache.set(key, c);
  return c;
}
/**
 * Drop the cached pictures of one civilization's buildings in one age (after its owner has
 * advanced), so the cache holds only the ages in play. Returns how many were dropped.
 */
export function forgetBuildingAge(civId: string, age: number): number {
  let n = 0;
  for (const k of [...cache.keys()]) {
    const f = k.split('|');
    if ((f[0] === 'b' || f[0] === 'bs' || f[0] === 'c' || f[0] === 'r') && f[2] === civId && f[f.length - 1] === String(age) && !(f[0] === 'b' && BUILDINGS[f[1]]?.walkable)) { cache.delete(k); n++; }
  }
  for (const k of [...metas.keys()]) { const f = k.split('|'); if (f[1] === civId && f[3] === String(age)) metas.delete(k); }
  return n;
}
/** Where a building's flags, chimneys and windmill sails sit (logical sprite pixels). */
export function buildingMeta(type: string, civId: string, age = 2, variant = ''): BuildingMeta {
  if (BUILDINGS[type].walkable) age = 2;
  let m = metas.get(`${type}|${civId}|${variant}|${age}`);
  if (!m) { buildingSprite(type, civId, '#888888', 0, variant, age); m = metas.get(`${type}|${civId}|${variant}|${age}`)!; }
  return m;
}

/** What is left of a building after it falls (same frame as its sprite). */
export function ruinSprite(type: string, civId: string, age = 2, variant = ''): HTMLCanvasElement {
  const key = `r|${type}|${civId}|${variant}|${age}`;
  let c = cache.get(key);
  if (c) return c;
  const cfg = BUILDINGS[type], BTOP = btop(type), W = cfg.w * 32, H = cfg.h * 32;
  const [cv, x] = canvas(W, H + BTOP);
  ruin(x, buildingSprite(type, civId, '#777777', 0, variant, age), buildingMeta(type, civId, age, variant).plan ?? [], W, H, BTOP, type.length * 13 + W);
  cache.set(key, cv);
  return cv;
}
/** Construction stages: 0 marked-out foundation · 1 frame and scaffolding · 2 walls up, roof going on. */
export function constructionSprite(type: string, civId: string, color: string, stage: number, age = 2, variant = ''): HTMLCanvasElement {
  const key = `c|${type}|${civId}|${color}|${stage}|${variant}|${age}`;
  let c = cache.get(key);
  if (c) return c;
  const cfg = BUILDINGS[type], BTOP = btop(type);
  const W = cfg.w * 32, H = cfg.h * 32, base = BTOP + H - 3;
  const [cv, x] = canvas(W, H + BTOP);
  const full = buildingSprite(type, civId, color, 0, variant, age);
  if (cfg.wall || cfg.walkable) {
    // walls and fields simply rise out of the ground
    const f = [0.3, 0.6, 0.85][stage];
    x.globalAlpha = 0.25; x.drawImage(full, 0, 0, W, H + BTOP); x.globalAlpha = 1;
    x.save(); x.beginPath(); x.rect(0, BTOP + H - (H + BTOP * 0.4) * f, W, (H + BTOP) * f); x.clip(); x.drawImage(full, 0, 0, W, H + BTOP); x.restore();
  } else {
    // a building site following the plan of the building itself
    const meta = buildingMeta(type, civId, age, variant);
    constructionSite(x, full, meta.plan ?? [], stage, W, H, BTOP, type.length * 7 + (variant.charCodeAt(1) || 0));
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

/**
 * A tree. variant 0-10 (oaks, beech, apple, birch, pines, poplar, golden ash); sway -1/0/1 leans
 * the crown with the wind; deep 1 is a tree well inside a wood, darker and duller, in the shade
 * of its neighbours.
 */
export function treeSprite(variant: number, sway: number, shadow: boolean, deep = 0): HTMLCanvasElement {
  const key = `t|${variant}|${sway}|${shadow}|${deep}`;
  let c = cache.get(key);
  if (c) return c;
  const [cv, x] = canvas(TREE_W, TREE_H);
  const v = variant % TREE_VARIANTS;
  const bx = TREE_FOOT.x, by = TREE_FOOT.y, sw = sway;
  const greens = [['#255a26', '#377d33', '#5a9f45'], ['#22522b', '#34763b', '#519a4e'], ['#2f5f22', '#47822e', '#6ea642'], ['#235a34', '#357c47', '#55a05e'], ['#3a5c24', '#56802f', '#7ea044']];
  // inside a wood: darker, a little bluer and duller, the highlights kept so crowns still read
  const dk = (g: string[]) => deep ? [mix(g[0], '#121e17', 0.5), mix(g[1], '#18261d', 0.42), mix(g[2], '#2e3e2a', 0.4)] : g;
  const trunk = (h: number, w: number, col: string, dk: string) => {
    poly(x, [bx - w - 2.2, by, bx - w * 0.72, by - h * 0.3, bx - w * 0.6, by - h, bx + w * 0.6, by - h, bx + w * 0.72, by - h * 0.3, bx + w + 2.4, by], col);
    poly(x, [bx + w * 0.1, by - h, bx + w * 0.6, by - h, bx + w * 0.72, by - h * 0.3, bx + w + 2.4, by, bx + w * 0.3, by], dk);
    x.strokeStyle = 'rgba(30,18,8,0.35)'; x.lineWidth = 0.5; for (let i = 0; i < 3; i++) { x.beginPath(); x.moveTo(bx - w * 0.4 + i * w * 0.4, by - 1); x.lineTo(bx - w * 0.3 + i * w * 0.34, by - h + 1); x.stroke(); }
    line(x, bx - w * 0.9, by - 0.5, bx - w - 3.6, by + 0.8, col, 1.3); line(x, bx + w, by - 0.5, bx + w + 3.6, by + 0.6, dk, 1.3);
  };
  if (v >= 6 && v <= 8) {
    // conifers: drooping tiers of boughs around a straight stem
    const h = v === 6 ? 54 : v === 7 ? 44 : 62, w0 = v === 8 ? 16.5 : v === 7 ? 15 : 18.5;
    // spruce, fir and pine: grey-greens, not emerald, and each with its own ragged tiers
    const g = dk(v === 7 ? ['#2c4a3a', '#3c604b', '#56785e'] : v === 8 ? ['#24392e', '#33503f', '#4a6a52'] : ['#2a4434', '#3a5a44', '#527456']);
    if (shadow) ell(x, bx + 10, by + 1, 16, 4.6, 'rgba(0,0,0,0.24)');
    x.fillStyle = '#4d3520'; x.fillRect(bx - 1.7, by - 11, 3.4, 11); x.fillStyle = 'rgba(0,0,0,0.25)'; x.fillRect(bx + 0.3, by - 11, 1.4, 11);
    const tiers = v === 7 ? 5 : 6;
    for (let i = 0; i < tiers; i++) {
      const t = i / tiers, rag = 0.82 + hash(v * 13 + i, 5) * 0.32, hw = w0 * (1 - t * 0.8) * rag, y0 = by - 7 - t * h * 0.8 + (hash(i, v * 7) - 0.5) * 2.4, y1 = y0 - h * 0.3, lean = sw * (0.5 + t * 1.6), n = Math.max(3, Math.round(hw / 2.6));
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
    crown(x, bx, by - 48, 13, 17, dk(['#4d8a34', '#74ac48', '#a6cf68']), 55, sw);
  } else if (v === 9) {
    // poplar: tall and narrow
    if (shadow) ell(x, bx + 9, by + 1, 13, 4, 'rgba(0,0,0,0.22)');
    trunk(18, 2.2, '#5b4226', '#3f2d19');
    crown(x, bx, by - 44, 10.5, 28, dk(['#2a5d2a', '#3f8236', '#62a44a']), 91, sw);
  } else {
    // broadleaf: a flared trunk with a fork, and a broad layered crown
    const golden = v === 10;
    const g = dk(golden ? ['#7a7a24', '#a39a2e', '#cfc24c'] : greens[v % greens.length]);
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
/** Undergrowth at the margin of a wood: 0 hazel bush, 1 bracken, 2 a young spruce. */
export function shrubSprite(kind: number, shadow: boolean): HTMLCanvasElement {
  const key = `sh|${kind}|${shadow}`;
  let c = cache.get(key);
  if (c) return c;
  const [cv, x] = canvas(32, 32);
  if (shadow) ell(x, 18, 27, 9, 2.6, 'rgba(0,0,0,0.22)');
  if (kind === 0) {
    for (const [bx, by, r, col] of [[16, 22, 7, '#2f5a2a'], [10.5, 24, 5, '#2a5226'], [21.5, 24, 5.2, '#2a5226'], [13, 18.5, 4.6, '#3d6e32'], [19, 18, 4.2, '#3d6e32'], [14, 16.5, 3, '#56883f'], [18.5, 16, 2.2, '#6a9a4a']] as [number, number, number, string][]) circ(x, bx, by, r, col);
    for (let i = 0; i < 14; i++) { const a = hash(i, 3) * 6.3, d = Math.sqrt(hash(3, i)) * 7; x.fillStyle = hash(i, 9) > 0.5 ? 'rgba(200,230,140,0.3)' : 'rgba(10,30,12,0.3)'; x.fillRect(16 + Math.cos(a) * d * 1.2, 21 + Math.sin(a) * d * 0.8, 1.4, 0.9); }
  } else if (kind === 1) {
    for (let k = 0; k < 9; k++) {
      const a = Math.PI * (1.05 + k * 0.11), len = 8 + hash(k, 11) * 4, ex = 16 + Math.cos(a) * len * 1.1, ey = 26 + Math.sin(a) * len;
      x.strokeStyle = k < 4 ? '#6f8f3e' : k < 7 ? '#55763a' : '#8c8a44'; x.lineWidth = 1.3; x.beginPath(); x.moveTo(16, 26); x.quadraticCurveTo((16 + ex) / 2, (26 + ey) / 2 - 3, ex, ey); x.stroke();
      for (let j = 1; j < 4; j++) { const t = j / 4, px = 16 + (ex - 16) * t, py = 26 + (ey - 26) * t - 1.5 * Math.sin(t * Math.PI); line(x, px, py, px - 1.6, py + 1.4, x.strokeStyle as string, 0.7); }
    }
  } else {
    x.fillStyle = '#4d3520'; x.fillRect(15.3, 22, 1.6, 5);
    for (let i = 0; i < 4; i++) { const t = i / 4, hw = 7.5 * (1 - t * 0.75), y0 = 24 - t * 16; poly(x, [16, y0 - 7, 16 - hw, y0 + 1, 16 + hw, y0 + 1], i % 2 ? '#2f4a38' : '#2a4434'); poly(x, [16, y0 - 7, 16 - hw, y0 + 1, 16 - hw * 0.2, y0 + 0.4], '#46644e'); poly(x, [16, y0 - 7, 16 + hw, y0 + 1, 16 + hw * 0.3, y0 + 0.6], 'rgba(0,0,0,0.2)'); }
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
  if (kind === 2) { if (shadow) ell(x, 17.5, 23, 6, 2.6, 'rgba(0,0,0,0.22)'); for (let i = 0; i < 5; i++) ell(x, 9 + hash(i, 21) * 14, 22 + hash(21, i) * 6, 1.6, 1, i % 2 ? '#c9a877' : '#b08a5a'); poly(x, [11.5, 23, 12.4, 17.6, 19.6, 17.6, 20.5, 23], '#5a3f24'); ell(x, 16, 17.6, 3.7, 2, '#e0c08a'); x.strokeStyle = '#a8865a'; x.lineWidth = 0.6; x.beginPath(); x.ellipse(16, 17.6, 2, 1, 0, 0, 6.3); x.stroke(); line(x, 12, 22.6, 10, 24.4, '#5a3f24', 1.2); }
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
