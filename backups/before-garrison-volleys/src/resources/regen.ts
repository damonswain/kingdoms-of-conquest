// Renewable resources: tree regrowth and spread, new gold / stone deposits, wildlife and berries.
// Everything runs on GAME time, so it follows the game speed and pauses with the game.
import type { Game } from '../core/game';
import { W, H, N } from '../core/types';
import { REGEN } from '../config/regen';
import { ECONOMY } from '../config/economy';
import { MAP } from '../config/map';
import { isLand, T_GRASS } from '../maps/terrain';
import { spawnNode, spawnUnit } from '../entities/factory';

function tileOccupied(g: Game, i: number): boolean {
  if (g.tileB[i] || g.tileNode[i]) return true;
  const x = (i % W) + 0.5, y = ((i / W) | 0) + 0.5;
  let occ = false;
  g.forNear(x, y, 1, (u) => { if (Math.abs(u.x - x) < 0.8 && Math.abs(u.y - y) < 0.8) occ = true; });
  return occ;
}

/** A free land tile far from settlements, in the requested quadrant (0..3) or anywhere (-1). */
export function findWildSpot(g: Game, quadrant: number, clearance = REGEN.settlementClearance): { x: number; y: number } | null {
  for (let tries = 0; tries < 60; tries++) {
    let x = g.randInt(6, W - 7), y = g.randInt(6, H - 7);
    if (quadrant >= 0) { x = (x >> 1) + (quadrant & 1 ? W / 2 : 0); y = (y >> 1) + (quadrant & 2 ? H / 2 : 0); }
    const i = y * W + x;
    if (g.map.terrain[i] !== T_GRASS || g.blocked[i] || g.tileB[i] || g.tileNode[i]) continue;
    // must be reachable: at least 5 of the 8 neighbours open
    let open = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (!g.blocked[i + dy * W + dx]) open++;
    if (open < 6) continue;
    if (g.nearBuilding(x, y, clearance)) continue;
    let nearNode = false;
    for (const n of g.s.nodes) if (Math.abs(n.x - x) < 5 && Math.abs(n.y - y) < 5) { nearNode = true; break; }
    if (nearNode) continue;
    return { x, y };
  }
  return null;
}

/** Place a cluster of `count` nodes growing outward from a seed tile. Returns how many were placed. */
export function placeCluster(g: Game, type: 'gold' | 'stone' | 'berries', x: number, y: number, count: number, amount: number): number {
  let placed = 0, cx = x, cy = y;
  for (let tries = 0; tries < count * 12 && placed < count; tries++) {
    const i = cy * W + cx;
    if (cx > 1 && cy > 1 && cx < W - 2 && cy < H - 2 && isLand(g.map.terrain[i]) && !g.blocked[i] && !g.tileB[i] && !g.tileNode[i] && g.s.treeKind[i] !== 1) {
      spawnNode(g, type, cx, cy, amount);
      placed++;
    }
    cx = x + g.randInt(-1, 1) + (placed > 2 ? g.randInt(-1, 1) : 0);
    cy = y + g.randInt(-1, 1) + (placed > 2 ? g.randInt(-1, 1) : 0);
  }
  return placed;
}

function quadrantOf(x: number, y: number): number { return (x >= W / 2 ? 1 : 0) + (y >= H / 2 ? 2 : 0); }

/** Spawn a deposit in the quadrant that currently has the least of that resource (fairness). */
export function spawnDeposit(g: Game, type: 'gold' | 'stone'): boolean {
  const totals = [0, 0, 0, 0];
  for (const n of g.s.nodes) if (n.type === type) totals[quadrantOf(n.x, n.y)] += n.amount;
  const order = [0, 1, 2, 3].sort((a, b) => totals[a] - totals[b] || a - b);
  for (const q of order) {
    const spot = findWildSpot(g, q);
    if (!spot) continue;
    const n = placeCluster(g, type, spot.x, spot.y, type === 'gold' ? 4 : 3, type === 'gold' ? ECONOMY.goldNode : ECONOMY.stoneNode);
    if (n > 0) {
      if (g.s.settings.mode !== 'battlefield' && g.s.explored[spot.y * W + spot.x]) g.note(`A new ${type} deposit has been discovered.`, 'info', spot.x, spot.y);
      return true;
    }
  }
  return false;
}

export function spawnAnimals(g: Game, type: 'deer' | 'boar', count: number, quadrant = -1): boolean {
  const spot = findWildSpot(g, quadrant, REGEN.settlementClearance);
  if (!spot) return false;
  for (let i = 0; i < count; i++) {
    const f = g.nearestFree(spot.x + 0.5 + g.randInt(-2, 2), spot.y + 0.5 + g.randInt(-2, 2), -1, 4);
    if (f) { const a = spawnUnit(g, type, -1, f.x, f.y); a.timer = g.s.time + g.rand() * 8; }
  }
  return true;
}

function interval(g: Game, lo: number, hi: number, speed: number): number { return (lo + g.rand() * (hi - lo)) / speed; }

export function scheduleRegen(g: Game) {
  const r = g.s.settings.regen, t = g.s.time;
  g.s.regenT.gold = r.gold > 0 ? t + interval(g, REGEN.goldIntervalMin, REGEN.goldIntervalMax, r.gold) : 1e12;
  g.s.regenT.stone = r.stone > 0 ? t + interval(g, REGEN.stoneIntervalMin, REGEN.stoneIntervalMax, r.stone) : 1e12;
  g.s.regenT.animals = r.animals > 0 ? t + REGEN.animalInterval / r.animals : 1e12;
}

export function updateRegen(g: Game, dt: number) {
  const s = g.s, r = s.settings.regen, t = s.time;

  // ---- stumps and saplings grow back (never under units, buildings or resource nodes) ----
  if (s.stumps.length) {
    for (let k = s.stumps.length - 1; k >= 0; k--) {
      const i = s.stumps[k];
      const kind = s.treeKind[i];
      if (kind !== 2 && kind !== 3) { s.stumps[k] = s.stumps[s.stumps.length - 1]; s.stumps.pop(); continue; }
      if (t < s.treeRegrow[i]) continue;
      if (tileOccupied(g, i)) { s.treeRegrow[i] = t + 20; continue; }
      g.setTree(i, 1, ECONOMY.treeWood);
      s.stumps[k] = s.stumps[s.stumps.length - 1]; s.stumps.pop();
    }
  }
  if (r.trees > 0) {
    // forests replenish: thinned trees refill and the original woodland slowly spreads back
    const tries = Math.max(1, Math.round((REGEN.forestSpreadPerMin * r.trees * dt) / 60 * 40));
    let sprouted = 0;
    const maxSprout = (REGEN.forestSpreadPerMin * r.trees * dt) / 60;
    for (let k = 0; k < tries; k++) {
      const i = g.randInt(W + 1, N - W - 2);
      if (s.treeKind[i] === 1) { if (s.treeWood[i] < ECONOMY.treeWood) s.treeWood[i] = Math.min(ECONOMY.treeWood, s.treeWood[i] + REGEN.treeRefill * r.trees * 60); continue; }
      if (!g.map.forest[i] || s.treeKind[i] !== 0 || sprouted >= maxSprout + g.rand()) continue;
      if (s.treeKind[i - 1] !== 1 && s.treeKind[i + 1] !== 1 && s.treeKind[i - W] !== 1 && s.treeKind[i + W] !== 1) continue;
      if (tileOccupied(g, i) || g.nearBuilding((i % W) + 0.5, ((i / W) | 0) + 0.5, 3)) continue;
      g.setTree(i, 1, ECONOMY.treeWood);
      sprouted++;
    }
  }

  // ---- gold and stone ----
  s.regenT.tick++;
  if (s.regenT.tick % 5 === 0) {
    let gold = 0, stone = 0;
    for (const n of s.nodes) { if (n.type === 'gold') gold += n.amount; else if (n.type === 'stone') stone += n.amount; }
    if (r.gold > 0 && (gold < REGEN.goldMinTotal || (t >= s.regenT.gold && gold < REGEN.goldMaxTotal))) {
      spawnDeposit(g, 'gold');
      s.regenT.gold = t + interval(g, REGEN.goldIntervalMin, REGEN.goldIntervalMax, r.gold);
    }
    if (r.stone > 0 && (stone < REGEN.stoneMinTotal || (t >= s.regenT.stone && stone < REGEN.stoneMaxTotal))) {
      spawnDeposit(g, 'stone');
      s.regenT.stone = t + interval(g, REGEN.stoneIntervalMin, REGEN.stoneIntervalMax, r.stone);
    }
    // ---- wildlife ----
    if (r.animals > 0 && t >= s.regenT.animals) {
      s.regenT.animals = t + REGEN.animalInterval / r.animals;
      let deer = 0, boar = 0;
      for (const u of s.units) { if (u.type === 'deer') deer++; else if (u.type === 'boar') boar++; }
      if (deer < REGEN.deerTarget) spawnAnimals(g, 'deer', 3);
      if (boar < REGEN.boarTarget) spawnAnimals(g, 'boar', 1);
    }
  }

  // ---- berries ----
  if (r.berries > 0) {
    for (const n of s.nodes) {
      if (n.type !== 'berries' || n.amount >= n.max) continue;
      if (n.amount <= 0 && t < n.regrowAt) continue;
      const was = n.amount;
      n.amount = Math.min(n.max, n.amount + REGEN.berryRate * r.berries * dt);
      if (was <= 0) g.dirty.push(n.y * W + n.x);
      if (n.regrowAt > 0 && n.amount >= n.max * 0.5) n.regrowAt = 0;
    }
  }
}

export { MAP, H };
