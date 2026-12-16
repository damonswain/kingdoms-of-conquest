// A siege scenario: a computer army attacks a walled town held by a castle full of archers.
// Used by bench/siege.bench.ts and tests/siege.test.ts.
import { createGame } from '../src/core/setup';
import { defaultSettings } from '../src/config/gameDefaults';
import { spawnUnit, canPlace } from '../src/entities/factory';
import { placeBuilding } from '../src/core/commands';
import { enterGarrison } from '../src/healing/garrison';
import { BUILDINGS } from '../src/config/buildings';
import { UNITS } from '../src/config/units';
import type { Game } from '../src/core/game';
import type { Unit, Building } from '../src/core/types';

export interface SiegeOpts { seed?: number; minutes?: number; archers?: number; walls?: boolean; rams?: number; catapults?: number; soldiers?: number; difficulty?: string; log?: boolean }
export interface SiegeResult {
  lost: number; lostToForts: number; lostSiege: number; armyStart: number;
  walls: number; wallsLost: number; firstBreach: number;
  castleHp: number; castleDead: boolean; tcDead: boolean; buildingsLost: number;
  retreats: number; defenderLosses: number; log: string[];
}

/** Find a legal spot for a building near (x,y), nearest first. */
function near(g: Game, type: string, owner: number, x: number, y: number): { x: number; y: number } {
  for (let r = 0; r < 20; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
    if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
    const px = Math.round(x + dx), py = Math.round(y + dy);
    if (canPlace(g, type, px, py, owner)) return { x: px, y: py };
  }
  throw new Error('no site for ' + type);
}

export function siegeGame(o: SiegeOpts = {}): { g: Game; army: Unit[]; castle: Building; tc: Building } {
  const s = defaultSettings();
  s.players = s.players.slice(0, 2);
  s.players[1].difficulty = o.difficulty ?? 'hard';
  s.players[1].personality = 'balanced';
  s.fog = false;
  s.startAge = 2;
  const g = createGame(s, o.seed ?? 31337);
  const me = g.s.players[0], ai = g.s.players[1];
  const tc = g.s.buildings.find((b) => b.owner === 0 && b.type === 'townCenter')!;
  const hx = tc.x + 2, hy = tc.y + 2;
  const dx = ai.startX - hx, dy = ai.startY - hy, dl = Math.hypot(dx, dy);
  const ux = dx / dl, uy = dy / dl;
  // the castle stands inside the walls on the side facing the enemy
  const cs = near(g, 'castle', 0, hx + ux * 7 - 2, hy + uy * 7 - 2);
  const castle = placeBuilding(g, 0, 'castle', cs.x, cs.y, [], false, true) as Building;
  const archers = o.archers ?? 20;
  for (let i = 0; i < archers; i++) { const u = spawnUnit(g, 'crossbowman', 0, castle.x + 1, castle.y + 5); enterGarrison(g, u, castle); }
  // villagers shelter in the Town Center
  for (const u of g.s.units) if (u.owner === 0 && u.type === 'villager') enterGarrison(g, u, tc);
  if (o.walls ?? true) {
    const R = 14;
    for (let i = -R; i <= R; i++) for (const [x, y] of [[hx + i, hy - R], [hx + i, hy + R], [hx - R, hy + i], [hx + R, hy + i]] as [number, number][]) {
      const gate = Math.abs(x - hx) <= 1 || Math.abs(y - hy) <= 1;
      if (canPlace(g, gate ? 'gate' : 'stoneWall', x, y, 0)) placeBuilding(g, 0, gate ? 'gate' : 'stoneWall', x, y, [], false, true);
    }
  }
  // the attacking army at the computer's rally side, already in the Castle Age
  const army: Unit[] = [];
  const kinds: string[] = [];
  for (let i = 0; i < (o.soldiers ?? 24); i++) kinds.push(['swordsman', 'crossbowman', 'knight', 'pikeman'][i % 4]);
  for (let i = 0; i < (o.rams ?? 3); i++) kinds.push('ram');
  for (let i = 0; i < (o.catapults ?? 2); i++) kinds.push('catapult');
  const ax = ai.startX - ux * 10, ay = ai.startY - uy * 10;
  kinds.forEach((k, i) => {
    const f = g.nearestFree(ax + (i % 6) - 3, ay + ((i / 6) | 0) - 2, 1, 12)!;
    army.push(spawnUnit(g, k, 1, f.x, f.y));
  });
  g.rebuildGrid();
  ai.res = { food: 0, wood: 0, gold: 0, stone: 0 };
  void me;
  const st = g.s.ai[1]!;
  st.mode = 'attack'; st.targetPlayer = 0; st.attackStartSize = army.length; st.march = undefined; st.nextThink = 0;
  return { g, army, castle, tc };
}

export function siegeScenario(o: SiegeOpts = {}): SiegeResult {
  const { g, army, castle, tc } = siegeGame(o);
  const walls0 = g.s.buildings.filter((b) => b.owner === 0 && BUILDINGS[b.type].wall).length;
  const blds0 = g.s.buildings.filter((b) => b.owner === 0 && !BUILDINGS[b.type].wall).length;
  const def0 = g.s.units.filter((u) => u.owner === 0 && UNITS[u.type].military && !u.dead).length;
  const dead = new Set<number>();
  let lostToForts = 0, firstBreach = -1, retreats = 0, lastMode = g.s.ai[1]!.mode;
  const log: string[] = [];
  const T = (o.minutes ?? 8) * 600;
  for (let t = 0; t < T; t++) {
    g.tick();
    for (const u of army) if (u.dead && !dead.has(u.id)) {
      dead.add(u.id);
      // killed within reach of an armed building of the defender
      if (g.s.buildings.some((b) => b.owner === 0 && BUILDINGS[b.type].attack && Math.hypot(u.x - (b.x + b.w / 2), u.y - (b.y + b.h / 2)) < BUILDINGS[b.type].attack!.range + b.w / 2 + 0.5)) lostToForts++;
    }
    const st = g.s.ai[1]!;
    if (st.mode !== lastMode) { if (st.mode === 'retreat') retreats++; lastMode = st.mode; }
    if (firstBreach < 0 && g.s.buildings.filter((b) => b.owner === 0 && BUILDINGS[b.type].wall).length < walls0) firstBreach = g.s.time;
    if (o.log && t % 150 === 0) {
      const live = army.filter((u) => !u.dead);
      const tg: Record<string, number> = {};
      for (const u of live) {
        const id = u.target || (u.order?.t === 'attack' ? u.order.id : 0);
        const b = id ? g.buildings.get(id) : undefined;
        const k = b ? b.type : id ? 'unit' : u.order ? u.order.t : 'idle';
        tg[k] = (tg[k] ?? 0) + 1;
      }
      log.push(`${(g.s.time / 60).toFixed(1)}m alive ${live.length} siege ${live.filter((u) => UNITS[u.type].cls === 'siege').length} castle ${castle.dead ? 'dead' : Math.round(castle.hp)} mode ${st.mode}${st.march ? ' march' : ''} | ${Object.entries(tg).map(([k, v]) => `${k}:${v}`).join(' ')} | ${st.log.slice(-2).join(' ; ')}`);
    }
  }
  const lost = army.filter((u) => u.dead).length;
  return {
    lost, lostToForts, lostSiege: army.filter((u) => u.dead && UNITS[u.type].cls === 'siege').length, armyStart: army.length,
    walls: walls0, wallsLost: walls0 - g.s.buildings.filter((b) => b.owner === 0 && BUILDINGS[b.type].wall).length, firstBreach,
    castleHp: castle.dead ? 0 : castle.hp, castleDead: !!castle.dead, tcDead: !!tc.dead,
    buildingsLost: blds0 - g.s.buildings.filter((b) => b.owner === 0 && !BUILDINGS[b.type].wall).length,
    retreats, defenderLosses: def0 - g.s.units.filter((u) => u.owner === 0 && UNITS[u.type].military && !u.dead).length, log,
  };
}
