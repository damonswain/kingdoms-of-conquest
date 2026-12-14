// Automatic and manual retreat to the nearest stronghold with room.
import { type Game, distRect } from '../core/game';
import type { Unit, Building } from '../core/types';
import { UNITS } from '../config/units';
import { unitStats, garrisonCapacity, isStronghold, type UStats } from '../entities/stats';

/** Nearest friendly stronghold that can still take this unit. */
export function findStronghold(g: Game, u: Unit, exclude = 0): Building | null {
  let best: Building | null = null, bd = 1e9;
  const allied = g.s.settings.healing.alliedStrongholds;
  for (const b of g.s.buildings) {
    if (b.id === exclude || b.progress < 1 || !isStronghold(b.type)) continue;
    if (b.owner !== u.owner && !(allied && g.allied(b.owner, u.owner))) continue;
    if (b.garrison.length >= garrisonCapacity(g, b)) continue;
    const d = distRect(u.x, u.y, b);
    if (d < bd) { bd = d; best = b; }
  }
  return best;
}

/** Send a unit to safety. Returns false when it has nowhere at all to go. */
export function startRetreat(g: Game, u: Unit, exclude = 0): boolean {
  const cls = UNITS[u.type].cls;
  const b = cls === 'siege' ? null : findStronghold(g, u, exclude);
  u.target = 0; u.queue = []; u.path = null;
  u.retreating = true;
  if (b) { u.order = { t: 'garrison', id: b.id }; return true; }
  const p = g.s.players[u.owner];
  if (Math.hypot(p.retreatX - u.x, p.retreatY - u.y) < 3) { u.retreating = false; u.noRetreat = true; return false; }
  u.order = { t: 'move', x: p.retreatX, y: p.retreatY, gx: p.retreatX, gy: p.retreatY };
  return true;
}

/** Does the retreat rule apply to this unit right now? */
export function wantsRetreat(g: Game, u: Unit): boolean {
  const rs = g.s.players[u.owner].retreat;
  return u.autoRetreat ?? (rs.enabled && rs.ranks[u.rank] && rs.types[u.type] !== false);
}

export function checkRetreat(g: Game, u: Unit, st: UStats) {
  const rs = g.s.players[u.owner].retreat;
  const thr = rs.thresholds[u.rank];
  const frac = u.hp / st.maxHp;
  if (u.noRetreat) { if (frac > thr + 0.15) u.noRetreat = false; return; }
  if (u.retreating || frac >= thr || !wantsRetreat(g, u)) return;
  if (startRetreat(g, u) && u.owner === 0 && u.rank > 0) g.note(`${u.name} is retreating to heal.`, 'info', u.x, u.y);
}
