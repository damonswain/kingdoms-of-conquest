// Creation and removal of units, buildings and resource nodes.
import type { Game } from '../core/game';
import { W, type Unit, type Building, type ResNode, type NodeType } from '../core/types';
import { UNITS } from '../config/units';
import { BUILDINGS } from '../config/buildings';
import { NAMES } from '../config/names';
import { unitStats, buildingMaxHp, rankFor } from './stats';

export function makeName(g: Game, type: string, owner: number, id: number): string {
  const cfg = UNITS[type];
  if (owner < 0) return cfg.name;
  if (!cfg.military || !g.s.settings.veteran.autoNames) return `${cfg.name} ${id}`;
  const pool = NAMES[g.s.players[owner].civ] ?? NAMES.english;
  const f = pool.first[g.randInt(0, pool.first.length - 1)];
  const b = pool.by[g.randInt(0, pool.by.length - 1)];
  return `${f} ${b}`;
}

export function spawnUnit(g: Game, type: string, owner: number, x: number, y: number, kills = 0): Unit {
  const id = g.newId();
  const rank = owner >= 0 && UNITS[type].military ? rankFor(kills, g.s.settings) : 0;
  const u: Unit = {
    id, type, owner, x, y, px: x, py: y, hp: 1, name: makeName(g, type, owner, id), kills, rank, born: g.s.time,
    dmgDealt: 0, dmgTaken: 0, killsByType: {}, order: null, queue: [], stance: UNITS[type].military ? 'aggressive' : 'passive',
    path: null, pi: 0, gk: -1, repathAt: 0, cd: 0, target: 0, hx: x, hy: y, carry: 0, carryKind: null, inside: 0,
    retreating: false, noRetreat: false, autoRetreat: null, face: 1, moving: false, anim: 0, stuck: 0, fx: -100, healT: -100, timer: 0,
  };
  u.hp = unitStats(g, u).maxHp;
  g.s.units.push(u);
  g.units.set(id, u);
  return u;
}

export function canPlace(g: Game, type: string, x: number, y: number, owner: number, needExplored = false): boolean {
  const cfg = BUILDINGS[type];
  for (let ty = y; ty < y + cfg.h; ty++) for (let tx = x; tx < x + cfg.w; tx++) {
    if (!g.tileBuildable(tx, ty)) return false;
    if (needExplored && owner === 0 && g.s.settings.fog && !g.s.explored[ty * W + tx]) return false;
  }
  return true;
}

/** Create a building (no cost handling — see commands.placeBuilding). */
export function spawnBuilding(g: Game, type: string, owner: number, x: number, y: number, complete: boolean): Building {
  const cfg = BUILDINGS[type];
  const b: Building = {
    id: g.newId(), type, owner, x, y, w: cfg.w, h: cfg.h, hp: 1, progress: complete ? 1 : 0, queue: [],
    rallyX: -1, rallyY: -1, rallyId: 0, garrison: [], autoRelease: g.s.settings.healing.autoRelease, cd: 0, target: 0,
    food: 0, seen: 0, repairAcc: 0, lastHit: -100,
  };
  if (complete) b.hp = buildingMaxHp(g, b);
  g.s.buildings.push(b);
  g.buildings.set(b.id, b);
  g.stampBuilding(b, true);
  // stumps / saplings under the footprint are cleared
  for (let ty = y; ty < y + cfg.h; ty++) for (let tx = x; tx < x + cfg.w; tx++) {
    const i = ty * W + tx;
    if (g.s.treeKind[i]) { g.s.treeKind[i] = 0; g.s.treeWood[i] = 0; g.dirty.push(i); }
  }
  return b;
}

export function spawnNode(g: Game, type: NodeType, x: number, y: number, amount: number): ResNode {
  const n: ResNode = { id: g.newId(), type, x, y, amount, max: amount, regrowAt: 0 };
  g.s.nodes.push(n);
  g.nodes.set(n.id, n);
  g.stampNode(n, true);
  return n;
}

export function removeNode(g: Game, n: ResNode) {
  g.stampNode(n, false);
  g.nodes.delete(n.id);
  const k = g.s.nodes.indexOf(n);
  if (k >= 0) g.s.nodes.splice(k, 1);
}
