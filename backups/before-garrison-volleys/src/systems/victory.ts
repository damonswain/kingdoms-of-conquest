// Elimination, conquest victory and optional sandbox respawning.
import type { Game } from '../core/game';
import type { Player } from '../core/types';
import { killUnit, destroyBuilding } from '../combat/combat';
import { setupBase } from '../core/setup';
import { findWildSpot } from '../resources/regen';

export function eliminate(g: Game, p: Player, surrendered = false) {
  if (!p.alive) return;
  p.alive = false;
  p.diedAt = g.s.time;
  for (const b of g.s.buildings.slice()) if (b.owner === p.id) destroyBuilding(g, b, true);
  for (const u of g.s.units) if (u.owner === p.id && !u.dead) { u.inside = 0; killUnit(g, u, null); }
  g.s.trade = g.s.trade.filter(([a, b]) => a !== p.id && b !== p.id);
  g.note(p.id === 0 ? 'Your kingdom has fallen.' : `${p.name} has ${surrendered ? 'surrendered' : 'been eliminated'}!`, p.id === 0 ? 'bad' : 'war');
}

export function checkVictory(g: Game) {
  const s = g.s;
  if (s.settings.mode === 'battlefield') return;
  const tc = s.players.map(() => 0), vil = s.players.map(() => 0);
  for (const b of s.buildings) if (b.type === 'townCenter') tc[b.owner]++;
  for (const u of s.units) if (u.type === 'villager' && !u.dead && u.owner >= 0) vil[u.owner]++;
  for (const p of s.players) if (p.alive && tc[p.id] === 0 && vil[p.id] === 0) eliminate(g, p);

  if (s.settings.mode === 'sandbox' && s.settings.respawnDefeated) {
    for (const p of s.players) {
      if (p.alive || p.id === 0 || s.time - p.diedAt < s.settings.respawnDelay) continue;
      const spot = g.nearBuilding(p.startX, p.startY, 14) ? findWildSpot(g, -1, 20) : { x: p.startX, y: p.startY };
      if (!spot) continue;
      p.alive = true;
      p.res = { ...s.settings.startRes };
      setupBase(g, p, spot.x, spot.y);
      g.note(`${p.name} has founded a new settlement.`, 'war', spot.x, spot.y);
    }
  }

  if (s.settings.mode !== 'conquest' || s.outcome) return;
  if (!s.players[0].alive) { s.outcome = 'lost'; g.push({ t: 'gameover', won: false }); return; }
  if (s.players.length < 2) return;
  const shared = s.settings.diplomacy.alliedVictory;
  const rivals = s.players.filter((p) => p.id !== 0 && p.alive && !(shared && g.allied(0, p.id)));
  if (rivals.length === 0) { s.outcome = 'won'; g.push({ t: 'gameover', won: true }); }
}
