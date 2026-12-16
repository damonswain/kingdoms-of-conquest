// The Game object: serialisable state plus derived caches (never saved) and the fixed-step tick.
import { W, H, N, TICK, RES, type GameState, type Unit, type Building, type ResNode, type GEvent, type Cost, type Res, type Player } from './types';
import { buildMap, isLand, isWalkable, type GameMap } from '../maps/terrain';
import { BUILDINGS } from '../config/buildings';
import { nextRand } from './rng';
import { Pathfinder } from '../pathfinding/pathfinder';
import { computeMods, type Mods } from './mods';
import type { UStats } from '../entities/stats';
import { updateUnits } from '../systems/units';
import { updateBuildings } from '../systems/buildings';
import { updateProjectiles } from '../combat/combat';
import { updateRegen } from '../resources/regen';
import { updateFog } from '../systems/fog';
import { updateAI } from '../ai/ai';
import { updateDiplomacy } from '../diplomacy/diplomacy';
import { checkVictory } from '../systems/victory';
import { updateAutomation } from '../automation/index';

const CS = 2; // unit grid cell size in tiles
const GW = W / CS;
const BCS = 8; // building grid cell size
const BGW = W / BCS;

export class Game {
  s: GameState;
  map: GameMap;
  blocked = new Uint8Array(N);
  gateOwner = new Int8Array(N).fill(-1);
  tileB = new Int32Array(N); // building id per tile
  tileNode = new Int32Array(N); // resource node id per tile
  units = new Map<number, Unit>();
  buildings = new Map<number, Building>();
  nodes = new Map<number, ResNode>();
  mods: Mods[] = [];
  statCache = new Map<string, UStats>();
  /** The human player's visible tiles (the same array as `s.visible`). */
  visible: Uint8Array = new Uint8Array(N);
  fogVersion = 0;
  events: GEvent[] = [];
  dirty: number[] = []; // tiles whose terrain rendering changed
  paths: Pathfinder;
  private cellStart = new Int32Array(GW * GW + 1);
  private cellFill = new Int32Array(GW * GW);
  private cellUnits: Unit[] = [];
  private bgrid: number[][] = [];
  /** Timing of the last tick in ms (for the developer overlay / benchmarks). */
  lastTickMs = 0;
  allyCache: boolean[][] = [];
  /** Completed houses per player as of the start of this tick (gives the optional gather bonus). */
  houses: number[] = [];
  /** Where and when the human player was last attacked, and by whom (kept in the save). */
  get alarm(): { x: number; y: number; t: number; by: number } | null { return this.s.alarm ?? null; }
  set alarm(a: { x: number; y: number; t: number; by: number } | null) { this.s.alarm = a; }

  constructor(state: GameState) {
    this.s = state;
    this.map = buildMap();
    this.paths = new Pathfinder(this);
    this.rebuild(true);
  }

  /**
   * Rebuild every derived cache from the serialisable state (after creation or load).
   * `loading` keeps the fog the state was saved with, so the game carries on exactly as it would have.
   */
  rebuild(loading = false) {
    const s = this.s, t = this.map.terrain;
    this.units.clear(); this.buildings.clear(); this.nodes.clear();
    this.gateOwner.fill(-1); this.tileB.fill(0); this.tileNode.fill(0);
    for (let i = 0; i < N; i++) this.blocked[i] = !isWalkable(t[i]) || s.treeKind[i] === 1 ? 1 : 0;
    this.bgrid = [];
    for (let i = 0; i < BGW * BGW; i++) this.bgrid.push([]);
    for (const u of s.units) this.units.set(u.id, u);
    for (const b of s.buildings) { this.buildings.set(b.id, b); this.stampBuilding(b, true); }
    for (const n of s.nodes) { this.nodes.set(n.id, n); this.stampNode(n, true); }
    this.refreshDiplo();
    this.mods = s.players.map((p) => computeMods(p));
    this.statCache.clear();
    this.countHouses();
    this.rebuildGrid();
    const keep = loading && s.visible?.length === N;
    if (!(s.visible?.length === N)) s.visible = new Uint8Array(N);
    this.visible = s.visible;
    if (!keep) updateFog(this);
  }
  /** Drop units and buildings that no longer exist from the control groups (they are saved, so they must not grow for ever). */
  pruneGroups() {
    const gs = this.s.groups, has = (id: number) => this.units.has(id) || this.buildings.has(id);
    for (let i = 0; i < gs.length; i++) { const l = gs[i]; if (l && l.some((id) => !has(id))) gs[i] = l.filter(has); }
  }
  /** Recount completed houses (cheap; done every tick so a loaded save sees the same number). */
  countHouses() {
    const h = this.s.players.map(() => 0);
    for (const b of this.s.buildings) if (b.type === 'house' && b.progress >= 1 && !b.dead && b.owner >= 0) h[b.owner]++;
    this.houses = h;
  }

  // ------------------------------------------------------------------ helpers
  rand(): number { const [v, st] = nextRand(this.s.rng); this.s.rng = st; return v; }
  randInt(lo: number, hi: number): number { return lo + Math.floor(this.rand() * (hi - lo + 1)); }
  newId(): number { return this.s.nextId++; }
  player(id: number): Player { return this.s.players[id]; }
  get human(): Player { return this.s.players[0]; }
  get time(): number { return this.s.time; }

  refreshDiplo() {
    const n = this.s.players.length;
    this.allyCache = [];
    for (let a = 0; a < n; a++) { this.allyCache.push([]); for (let b = 0; b < n; b++) this.allyCache[a].push(a === b || this.s.diplo[a][b] === 'ally'); }
  }
  hostile(a: number, b: number): boolean { return a >= 0 && b >= 0 && a !== b && this.s.diplo[a][b] === 'war'; }
  allied(a: number, b: number): boolean { return a >= 0 && b >= 0 && this.allyCache[a][b]; }

  note(msg: string, kind = 'info', x?: number, y?: number) { this.push({ t: 'note', msg, kind, x, y }); }
  /** A message that repeats at most once every `gap` game seconds (not saved). */
  private noted = new Map<string, number>();
  noteOnce(key: string, msg: string, kind = 'info', x?: number, y?: number, gap = 45) {
    const last = this.noted.get(key);
    if (last !== undefined && this.s.time >= last && this.s.time - last < gap) return;
    this.noted.set(key, this.s.time);
    this.note(msg, kind, x, y);
  }
  push(e: GEvent) { this.events.push(e); if (this.events.length > 400) this.events.splice(0, 200); }
  sfx(name: string, x: number, y: number) { this.push({ t: 'sfx', name, x, y }); }

  canAfford(p: Player, c: Cost): boolean { for (const r of RES) if ((c[r] ?? 0) > p.res[r] + 1e-6) return false; return true; }
  pay(p: Player, c: Cost) { for (const r of RES) { const v = c[r] ?? 0; p.res[r] -= v; p.stats.spent[r] += v; } }
  refund(p: Player, c: Cost) { for (const r of RES) { const v = c[r] ?? 0; p.res[r] += v; p.stats.spent[r] -= v; } }
  gain(p: Player, r: Res, v: number) { p.res[r] += v; p.stats.gathered[r] += v; }

  inMap(x: number, y: number): boolean { return x >= 0 && y >= 0 && x < W && y < H; }
  /** Can a unit of `owner` stand at this world position? */
  canStand(x: number, y: number, owner: number): boolean {
    if (x < 0 || y < 0 || x >= W || y >= H) return false;
    const i = (y | 0) * W + (x | 0);
    if (this.blocked[i]) return false;
    const go = this.gateOwner[i];
    return go < 0 || (owner >= 0 && this.allyCache[owner][go]);
  }
  passable(i: number, owner: number): boolean {
    if (this.blocked[i]) return false;
    const go = this.gateOwner[i];
    return go < 0 || (owner >= 0 && this.allyCache[owner][go]);
  }

  /** Nearest standable tile centre to (x,y), searching outward in rings. */
  nearestFree(x: number, y: number, owner: number, maxR = 12): { x: number; y: number } | null {
    const tx = x | 0, ty = y | 0;
    for (let r = 0; r <= maxR; r++) {
      let best: { x: number; y: number } | null = null, bd = 1e9;
      for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const cx = tx + dx, cy = ty + dy;
        if (cx < 0 || cy < 0 || cx >= W || cy >= H || !this.passable(cy * W + cx, owner)) continue;
        const d = (cx + 0.5 - x) ** 2 + (cy + 0.5 - y) ** 2;
        if (d < bd) { bd = d; best = { x: cx + 0.5, y: cy + 0.5 }; }
      }
      if (best) return best;
    }
    return null;
  }

  // ------------------------------------------------------------------ tile stamping
  stampBuilding(b: Building, add: boolean) {
    const cfg = BUILDINGS[b.type];
    for (let y = b.y; y < b.y + b.h; y++) for (let x = b.x; x < b.x + b.w; x++) {
      const i = y * W + x;
      this.tileB[i] = add ? b.id : 0;
      if (cfg.gate) this.gateOwner[i] = add ? b.owner : -1;
      else if (!cfg.walkable) this.blocked[i] = add ? 1 : 0;
    }
    const cells = this.bcells(b);
    for (const c of cells) {
      const arr = this.bgrid[c];
      const k = arr.indexOf(b.id);
      if (add && k < 0) arr.push(b.id);
      if (!add && k >= 0) arr.splice(k, 1);
    }
  }
  private bcells(b: Building): number[] {
    const out: number[] = [];
    const y1 = ((b.y + b.h - 1) / BCS) | 0, x1 = ((b.x + b.w - 1) / BCS) | 0;
    for (let cy = (b.y / BCS) | 0; cy <= y1; cy++)
      for (let cx = (b.x / BCS) | 0; cx <= x1; cx++) out.push(cy * BGW + cx);
    return out;
  }
  stampNode(n: ResNode, add: boolean) {
    const i = n.y * W + n.x;
    this.tileNode[i] = add ? n.id : 0;
    if (n.type === 'gold' || n.type === 'stone') this.blocked[i] = add ? 1 : 0;
  }
  setTree(i: number, kind: number, wood: number) {
    this.s.treeKind[i] = kind;
    this.s.treeWood[i] = wood;
    this.blocked[i] = kind === 1 || !isWalkable(this.map.terrain[i]) || (this.tileB[i] !== 0 && this.blockedByBuilding(i)) ? 1 : 0;
    this.dirty.push(i);
  }
  private blockedByBuilding(i: number): boolean {
    const b = this.buildings.get(this.tileB[i]);
    if (!b) return false;
    const c = BUILDINGS[b.type];
    return !c.gate && !c.walkable;
  }

  /** Buildable ground: land, no tree, no building, no resource node. */
  tileBuildable(x: number, y: number): boolean {
    if (x < 1 || y < 1 || x >= W - 1 || y >= H - 1) return false;
    const i = y * W + x;
    return isLand(this.map.terrain[i]) && this.s.treeKind[i] !== 1 && this.tileB[i] === 0 && this.tileNode[i] === 0;
  }

  // ------------------------------------------------------------------ spatial queries
  rebuildGrid() {
    // Units on the field, bucketed by cell: cellUnits[cellStart[c] .. cellStart[c + 1]) are the
    // units in cell c, highest index first (the order forNear has always visited them in).
    const units = this.s.units, start = this.cellStart, fillAt = this.cellFill, cu = this.cellUnits;
    start.fill(0);
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      if (u.dead || u.inside) continue;
      start[((u.y / CS) | 0) * GW + ((u.x / CS) | 0) + 1]++;
    }
    for (let c = 0; c < GW * GW; c++) { start[c + 1] += start[c]; fillAt[c] = start[c]; }
    for (let i = units.length - 1; i >= 0; i--) {
      const u = units[i];
      if (u.dead || u.inside) continue;
      cu[fillAt[((u.y / CS) | 0) * GW + ((u.x / CS) | 0)]++] = u;
    }
    cu.length = start[GW * GW];
  }
  /** Calls fn for every unit on the field within r tiles (approximately; fn must distance-check). */
  forNear(x: number, y: number, r: number, fn: (u: Unit) => void) {
    const start = this.cellStart, cu = this.cellUnits;
    const x0 = Math.max(0, ((x - r) / CS) | 0), x1 = Math.min(GW - 1, ((x + r) / CS) | 0);
    const y0 = Math.max(0, ((y - r) / CS) | 0), y1 = Math.min(GW - 1, ((y + r) / CS) | 0);
    for (let cy = y0; cy <= y1; cy++) {
      const row = cy * GW;
      for (let k = start[row + x0], e = start[row + x1 + 1]; k < e; k++) {
        const u = cu[k];
        if (!u.dead && !u.inside) fn(u);
      }
    }
  }
  unitsNear(x: number, y: number, r: number): Unit[] {
    const out: Unit[] = [];
    const r2 = r * r;
    this.forNear(x, y, r, (u) => { if ((u.x - x) ** 2 + (u.y - y) ** 2 <= r2) out.push(u); });
    return out;
  }
  buildingsNear(x: number, y: number, r: number): Building[] {
    const out: Building[] = [];
    const x0 = Math.max(0, ((x - r) / BCS) | 0), x1 = Math.min(BGW - 1, ((x + r) / BCS) | 0);
    const y0 = Math.max(0, ((y - r) / BCS) | 0), y1 = Math.min(BGW - 1, ((y + r) / BCS) | 0);
    for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) {
      for (const id of this.bgrid[cy * BGW + cx]) {
        const b = this.buildings.get(id);
        if (b && !b.dead && distRect(x, y, b) <= r && !out.includes(b)) out.push(b);
      }
    }
    return out;
  }
  /** True when any building lies within r tiles of the point. */
  nearBuilding(x: number, y: number, r: number): boolean { return this.buildingsNear(x, y, r).length > 0; }

  // ------------------------------------------------------------------ the tick
  tick() {
    const t0 = performance.now();
    const s = this.s;
    s.tick++;
    s.time += TICK;
    this.paths.newTick();
    this.countHouses();
    this.rebuildGrid();
    updateAI(this);
    updateAutomation(this);
    updateUnits(this, TICK);
    updateBuildings(this, TICK);
    updateProjectiles(this, TICK);
    if (s.tick % 10 === 0) updateRegen(this, TICK * 10);
    if (s.tick % 4 === 0) updateFog(this);
    if (s.tick % 20 === 0) { updateDiplomacy(this, TICK * 20); checkVictory(this); }
    // remove the dead
    let anyDead = false;
    for (const u of s.units) if (u.dead) { anyDead = true; break; }
    if (anyDead) {
      s.units = s.units.filter((u) => { if (u.dead) this.units.delete(u.id); return !u.dead; });
      this.rebuildGrid();
      this.pruneGroups();
    }
    if (s.time >= s.nextAutosave) { s.nextAutosave = s.time + 300; this.push({ t: 'autosave' }); }
    this.lastTickMs = performance.now() - t0;
  }
}

/** Distance from a point to a building's footprint (0 when inside). */
/** Is the unit standing on a tile that touches the rectangle? (The pathfinder's reach-1 goal.) */
export function touching(u: { x: number; y: number }, b: { x: number; y: number; w: number; h: number }): boolean {
  const tx = u.x | 0, ty = u.y | 0;
  return tx >= b.x - 1 && tx <= b.x + b.w && ty >= b.y - 1 && ty <= b.y + b.h;
}

export function distRect(x: number, y: number, b: { x: number; y: number; w: number; h: number }): number {
  const dx = Math.max(b.x - x, 0, x - (b.x + b.w));
  const dy = Math.max(b.y - y, 0, y - (b.y + b.h));
  return Math.hypot(dx, dy);
}
export const dist = (ax: number, ay: number, bx: number, by: number) => Math.hypot(ax - bx, ay - by);
export { W, H, N };
