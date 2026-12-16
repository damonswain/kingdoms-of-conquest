// Veteran progression: lifetime kills -> Standard / Bronze / Silver / Gold.
import type { Game } from '../core/game';
import type { Unit } from '../core/types';
import { UNITS } from '../config/units';
import { RANK_NAMES } from '../config/veterans';
import { unitStats, rankFor } from '../entities/stats';

/** Change a unit's rank, preserving its current health PERCENTAGE (never a free full heal). */
export function applyRank(g: Game, u: Unit, rank: number, announce: boolean) {
  if (rank === u.rank) return;
  const oldMax = unitStats(g, u).maxHp;
  const pct = Math.min(1, u.hp / oldMax);
  const promoted = rank > u.rank;
  u.rank = rank;
  u.hp = pct * unitStats(g, u).maxHp;
  if (promoted && announce) {
    u.fx = g.s.time;
    g.push({ t: 'fx', kind: 'promo', x: u.x, y: u.y, rank });
    if (u.owner === 0) {
      g.push({ t: 'note', msg: `${u.name} (${UNITS[u.type].name}) has been promoted to ${RANK_NAMES[rank]}!`, kind: 'promo', x: u.x, y: u.y, group: 'promo', rank, who: `${u.name} (${UNITS[u.type].name})` });
      g.sfx('promo', u.x, u.y);
    }
  }
}

/** Award one kill to a soldier and promote it if a threshold was crossed. */
export function addKill(g: Game, killer: Unit, victimType: string) {
  killer.kills++;
  killer.killsByType[victimType] = (killer.killsByType[victimType] ?? 0) + 1;
  const p = g.s.players[killer.owner];
  if (p && killer.kills > p.stats.topKills) p.stats.topKills = killer.kills;
  if (!UNITS[killer.type].military) return;
  if (p && p.isAI && !g.s.settings.veteran.aiRanks) return;
  applyRank(g, killer, rankFor(killer.kills, g.s.settings), true);
}

/** Developer tool: set a lifetime kill count directly (rank follows, up or down). */
export function setKills(g: Game, u: Unit, kills: number) {
  u.kills = Math.max(0, Math.floor(kills));
  if (UNITS[u.type].military) applyRank(g, u, rankFor(u.kills, g.s.settings), true);
}

/** Unit-line upgrade (e.g. Archer -> Crossbowman). Identity, name, kills, rank and history are kept. */
export function convertUnitType(g: Game, u: Unit, type: string) {
  const pct = Math.min(1, u.hp / unitStats(g, u).maxHp);
  u.type = type;
  u.hp = pct * unitStats(g, u).maxHp;
}

/** Kills still needed for the next rank (0 when Gold or progression disabled). */
export function killsToNext(g: Game, u: Unit): number {
  const t = g.s.settings.veteran.thresholds;
  if (!g.s.settings.veteran.enabled || u.rank >= 3) return 0;
  return Math.max(0, t[u.rank] - u.kills);
}
