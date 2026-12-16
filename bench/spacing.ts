// Crowd measurements shared by tests/spacing.test.ts and bench/spacing.bench.ts:
// how tightly units are packed, and the staged scenes they are measured in.
import { createGame } from '../src/core/setup';
import { defaultSettings } from '../src/config/gameDefaults';
import { spawnUnit, spawnBuilding, canPlace } from '../src/entities/factory';
import { orderMove, train } from '../src/core/commands';
import { unitRadius, UNITS } from '../src/config/units';
import { buildingMaxHp } from '../src/entities/stats';
import type { Game } from '../src/core/game';
import type { Unit } from '../src/core/types';

/** Mean distance to the nearest other unit, and the share of units overlapping a neighbour by more than 30% (closer than 70% of the two radii). */
export function crowd(us: Unit[]): { nn: number; overlap: number; n: number } {
  let sum = 0, over = 0;
  for (const u of us) {
    let bd = 1e9, bad = false;
    const ru = unitRadius(u.type);
    for (const v of us) {
      if (v === u) continue;
      const d = Math.hypot(u.x - v.x, u.y - v.y);
      if (d < bd) bd = d;
      if (d < 0.7 * (ru + unitRadius(v.type))) bad = true;
    }
    sum += bd; if (bad) over++;
  }
  return { nn: us.length ? sum / us.length : 0, overlap: us.length ? over / us.length : 0, n: us.length };
}

export function battlefield(): Game {
  const s = defaultSettings();
  s.mode = 'battlefield'; s.players = s.players.slice(0, 2);
  return createGame(s, 99);
}

/** First clear w×h of open ground (no water, trees, buildings or deposits). */
export function clearArea(g: Game, w: number, h: number): { x: number; y: number } {
  for (let y = 16; y < 240 - h; y += 2) for (let x = 16; x < 240 - w; x += 2) {
    let ok = true;
    for (let dy = 0; dy < h && ok; dy++) for (let dx = 0; dx < w; dx++) {
      const i = (y + dy) * 256 + x + dx;
      if (g.map.terrain[i] > 1 || g.s.treeKind[i] || g.tileB[i] || g.tileNode[i]) { ok = false; break; }
    }
    if (ok) return { x, y };
  }
  throw new Error('no clear area');
}

const MIX = ['swordsman', 'spearman', 'archer', 'knight', 'crossbowman', 'lightCavalry'];
const live = (g: Game) => g.s.units.filter((u) => u.owner >= 0 && !u.dead && !u.inside);

/** The playtest's battle scene: 150 a side, both sides attack-move onto the same point. */
export function battleScene(perSide = 150) {
  const g = battlefield(), c = clearArea(g, 30, 24), bx = c.x + 15, by = c.y + 12;
  const ids: number[][] = [[], []];
  for (let s = 0; s < 2; s++) for (let i = 0; i < perSide; i++) {
    const x = bx + (s ? 8 : -8) + ((i % 10) - 5) * 0.7, y = by + (((i / 10) | 0) - 7) * 0.8;
    const f = g.nearestFree(x, y, s, 12) ?? { x, y };
    ids[s].push(spawnUnit(g, MIX[i % 6], s, f.x, f.y, (i % 10) * 12).id);
  }
  orderMove(g, ids[0], bx, by, false, true); orderMove(g, ids[1], bx, by, false, true);
  g.rebuildGrid();
  return { g, bx, by, units: () => live(g) };
}

/** Ranged soldiers should fight from behind the melee: mean distance to the nearest enemy, per kind. */
export function frontLine(g: Game) {
  let mr = 0, mn = 0, rr = 0, rn = 0;
  const us = live(g);
  for (const u of us) {
    let bd = 1e9;
    for (const v of us) if (v.owner !== u.owner) bd = Math.min(bd, Math.hypot(u.x - v.x, u.y - v.y));
    if (bd > 12) continue;
    if (UNITS[u.type].range > 0) { rr += bd; rn++; } else { mr += bd; mn++; }
  }
  return { melee: mn ? mr / mn : 0, ranged: rn ? rr / rn : 0 };
}

/** Sixty soldiers sent to one rally point, as production buildings do. */
export function rallyScene(n = 60) {
  const g = battlefield(), c = clearArea(g, 30, 24);
  const rx = c.x + 22.5, ry = c.y + 12.5;
  const us: Unit[] = [];
  for (let i = 0; i < n; i++) {
    const x = c.x + 3 + (i % 6) * 0.8, y = c.y + 6 + ((i / 6) | 0) * 0.8;
    const u = spawnUnit(g, MIX[i % 6], 0, x, y);
    u.order = { t: 'move', x: rx, y: ry, gx: rx, gy: ry };
    us.push(u);
  }
  g.rebuildGrid();
  return { g, rx, ry, units: () => us.filter((u) => !u.dead) };
}

/** Soldiers trained from a barracks that has no rally point. Returns the building and its soldiers. */
export function doorwayScene(n = 12) {
  const g = battlefield(), c = clearArea(g, 20, 20);
  const b = spawnBuilding(g, 'barracks', 0, c.x + 8, c.y + 6, true);
  b.hp = buildingMaxHp(g, b);
  g.s.settings.trainSpeed = 8;
  for (let i = 0; i < n; i++) train(g, b, i % 2 ? 'spearman' : 'swordsman');
  return { g, b, units: () => live(g).filter((u) => u.owner === 0 && UNITS[u.type].military) };
}

/** Forty soldiers walking through a two-tile gap in a wall. Returns how to count arrivals. */
export function chokeScene(n = 40) {
  const g = battlefield(), c = clearArea(g, 30, 24);
  const wx = c.x + 15;
  for (let y = c.y; y < c.y + 24; y++) {
    if (Math.abs(y - (c.y + 12)) <= 1 && y !== c.y + 11) continue; // gap of two tiles: c.y+12, c.y+13
    if (canPlace(g, 'stoneWall', wx, y, 1)) { const w = spawnBuilding(g, 'stoneWall', 1, wx, y, true); w.hp = buildingMaxHp(g, w); }
  }
  const gx = c.x + 25.5, gy = c.y + 12.5;
  const us: Unit[] = [];
  for (let i = 0; i < n; i++) us.push(spawnUnit(g, MIX[i % 6], 0, c.x + 3 + (i % 8) * 0.8, c.y + 8 + ((i / 8) | 0) * 0.9));
  g.rebuildGrid();
  orderMove(g, us.map((u) => u.id), gx, gy);
  return { g, through: () => us.filter((u) => u.x > wx + 1).length };
}

/** Mean distance moved per tick by units that have nowhere to go (jitter). */
export function jitter(g: Game, us: Unit[], ticks = 20): number {
  let sum = 0, n = 0;
  for (let t = 0; t < ticks; t++) {
    const before = us.map((u) => [u.x, u.y]);
    g.tick();
    us.forEach((u, i) => { if (!u.order && !u.target && !u.dead) { sum += Math.hypot(u.x - before[i][0], u.y - before[i][1]); n++; } });
  }
  return n ? sum / n : 0;
}

/** Idle share near the enemy per class, survivors at 15 s and seconds until a side is down to 10%. */
/** Battle pace (bench/pace.bench.ts, tests/pace.test.ts). */
export function pace(perSide: number, seconds = 90) {
  const { g, units } = battleScene(perSide);
  const near: Record<string, number> = {}, idle: Record<string, number> = {};
  let meleeNear = 0, meleeIdle = 0;
  let alive15 = 0, end = 0;
  // positions over the last second, to tell walking from shuffling on the spot
  const hist = new Map<number, { x: number; y: number }[]>();
  for (let t = 1; t <= seconds * 10; t++) {
    g.tick();
    const us = units();
    for (const u of us) {
      const cls = UNITS[u.type].cls;
      let h = hist.get(u.id);
      if (!h) hist.set(u.id, (h = []));
      h.push({ x: u.x, y: u.y });
      if (h.length > 11) h.shift();
      let close = false;
      g.forNear(u.x, u.y, 6, (v) => { if (!close && v.owner >= 0 && v.owner !== u.owner && !v.dead && Math.hypot(v.x - u.x, v.y - u.y) <= 6) close = true; });
      if (!close || h.length < 11) continue;
      near[cls] = (near[cls] ?? 0) + 1;
      const melee = UNITS[u.type].range <= 0;
      if (melee) meleeNear++;
      const walked = Math.hypot(u.x - h[0].x, u.y - h[0].y);
      // busy: its target is within striking reach, or it covered half a tile in the last second
      const tg = u.target ? g.units.get(u.target) : undefined;
      const st = UNITS[u.type];
      const reach = tg ? (st.range > 0 ? st.range + unitRadius(tg.type) : 0.6 + unitRadius(u.type) + unitRadius(tg.type)) : 0;
      const striking = !!tg && !tg.dead && Math.hypot(tg.x - u.x, tg.y - u.y) <= reach;
      if (!striking && walked < 0.5) { idle[cls] = (idle[cls] ?? 0) + 1; if (melee) meleeIdle++; }
    }
    if (t === 150) alive15 = us.length;
    if (!end) {
      const a = us.filter((u) => u.owner === 0).length, b = us.length - a;
      if (a <= perSide * 0.1 || b <= perSide * 0.1) end = t / 10;
    }
  }
  const share: Record<string, number> = {};
  let ni = 0, nn = 0;
  for (const c of Object.keys(near)) { share[c] = idle[c] / near[c]; ni += idle[c]; nn += near[c]; }
  return { share, all: ni / Math.max(1, nn), melee: meleeIdle / Math.max(1, meleeNear), alive15, end };
}
