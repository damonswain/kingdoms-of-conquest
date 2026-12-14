// Diplomacy: symmetric relationships, AI opinions, tribute, trade agreements and requests.
import type { Game } from '../core/game';
import { RES, type Diplo, type Res } from '../core/types';
import { UNITS } from '../config/units';
import { PERSONALITIES } from '../config/aiPersonalities';
import { ECONOMY } from '../config/economy';
import { ejectForeign } from '../healing/garrison';

/** Rough military strength of a player (unit cost weighted by veteran rank). */
export function militaryStrength(g: Game, pid: number): number {
  let sum = 0;
  for (const u of g.s.units) {
    if (u.owner !== pid || u.dead) continue;
    const c = UNITS[u.type];
    if (!c.military) continue;
    sum += ((c.cost.food ?? 0) + (c.cost.wood ?? 0) + (c.cost.gold ?? 0) * 1.5) * (1 + u.rank);
  }
  return sum;
}

export function setDiplo(g: Game, a: number, b: number, rel: Diplo, announce = true) {
  if (a === b || g.s.diplo[a][b] === rel) return;
  const was = g.s.diplo[a][b];
  g.s.diplo[a][b] = rel; g.s.diplo[b][a] = rel;
  g.refreshDiplo();
  if (rel !== 'ally') ejectForeign(g);
  if (rel === 'war') g.s.trade = g.s.trade.filter(([x, y]) => !((x === a && y === b) || (x === b && y === a)));
  if (!announce) return;
  const A = g.s.players[a].name, B = g.s.players[b].name;
  if (rel === 'ally') g.note(`${A} and ${B} have formed an alliance.`, 'good');
  else if (rel === 'war') g.note(`${A} has declared war on ${B}!`, 'war');
  else if (was === 'war') g.note(`${A} and ${B} have made peace.`, 'good');
  else g.note(`The alliance between ${A} and ${B} has been broken.`, 'war');
  g.sfx(rel === 'war' ? 'alert' : 'diplomacy', 0, 0);
}

function evalAlliance(g: Game, ai: number, from: number): boolean {
  const st = g.s.ai[ai];
  if (!st) return false;
  let score = st.opinion[from] + PERSONALITIES[g.s.players[ai].personality].friendliness;
  for (const r of g.s.players) if (r.alive && r.id !== ai && r.id !== from && g.hostile(ai, r.id) && g.hostile(from, r.id)) score += 25;
  if (g.hostile(ai, from)) score -= 30;
  if (militaryStrength(g, from) > militaryStrength(g, ai) * 1.5) score += 10;
  return score >= 25;
}

function evalPeace(g: Game, ai: number, from: number): boolean {
  const st = g.s.ai[ai];
  if (!st) return false;
  let score = st.opinion[from] + PERSONALITIES[g.s.players[ai].personality].friendliness;
  score += militaryStrength(g, from) > militaryStrength(g, ai) ? 25 : -15;
  for (const r of g.s.players) if (r.alive && r.id !== ai && r.id !== from && g.hostile(ai, r.id)) { score += 15; break; }
  return score >= 0;
}

const locked = (g: Game) => g.s.settings.diplomacy.locked;

/** Human (or AI) asks `to` for an alliance. Returns true when accepted. */
export function proposeAlliance(g: Game, from: number, to: number): boolean {
  if (locked(g)) { if (from === 0) g.note('Alliances are locked in this game.', 'bad'); return false; }
  const target = g.s.players[to];
  if (!target.alive || g.allied(from, to)) return false;
  if (!target.isAI) { g.push({ t: 'dialog', kind: 'alliance', from }); return false; }
  if (evalAlliance(g, to, from)) { setDiplo(g, from, to, 'ally'); return true; }
  if (from === 0) g.note(`${target.name} declines your offer of alliance.`, 'bad');
  return false;
}

export function proposePeace(g: Game, from: number, to: number): boolean {
  if (locked(g)) { if (from === 0) g.note('Alliances are locked in this game.', 'bad'); return false; }
  const target = g.s.players[to];
  if (!target.alive || !g.hostile(from, to)) return false;
  if (!target.isAI) { g.push({ t: 'dialog', kind: 'peace', from }); return false; }
  if (evalPeace(g, to, from)) { setDiplo(g, from, to, 'neutral'); return true; }
  if (from === 0) g.note(`${target.name} refuses to make peace.`, 'bad');
  return false;
}

export function declareWar(g: Game, from: number, to: number) {
  if (locked(g)) { if (from === 0) g.note('Alliances are locked in this game.', 'bad'); return; }
  const st = g.s.ai[to];
  if (st) st.opinion[from] = Math.max(-100, st.opinion[from] - (g.allied(from, to) ? 60 : 35));
  setDiplo(g, from, to, 'war');
}

export function breakAlliance(g: Game, from: number, to: number) {
  if (locked(g)) { if (from === 0) g.note('Alliances are locked in this game.', 'bad'); return; }
  const st = g.s.ai[to];
  if (st) st.opinion[from] = Math.max(-100, st.opinion[from] - 30);
  setDiplo(g, from, to, 'neutral');
}

/** The human answers an AI offer. */
export function answerOffer(g: Game, kind: 'alliance' | 'peace', from: number, accept: boolean) {
  if (!accept) { g.note(`You rejected the offer from ${g.s.players[from].name}.`, 'info'); return; }
  setDiplo(g, from, 0, kind === 'alliance' ? 'ally' : 'neutral');
}

export function sendResources(g: Game, from: number, to: number, res: Res, amount: number): boolean {
  const a = g.s.players[from], b = g.s.players[to];
  if (!b.alive || a.res[res] < amount || amount <= 0) return false;
  a.res[res] -= amount; b.res[res] += amount;
  const st = g.s.ai[to];
  if (st) st.opinion[from] = Math.min(100, st.opinion[from] + amount / 25);
  if (from === 0) g.note(`You sent ${amount} ${res} to ${b.name}.`, 'good');
  else if (to === 0) g.note(`${a.name} sent you ${amount} ${res}.`, 'good');
  return true;
}

export function requestResources(g: Game, to: number, res: Res): boolean {
  const b = g.s.players[to], st = g.s.ai[to];
  if (!st || !g.allied(0, to)) { g.note('Only allies will consider sending resources.', 'bad'); return false; }
  if (b.res[res] < 600 || st.opinion[0] < -10) { g.note(`${b.name} cannot spare any ${res}.`, 'bad'); return false; }
  st.opinion[0] -= 6;
  b.res[res] -= 200; g.s.players[0].res[res] += 200;
  g.note(`${b.name} sent you 200 ${res}.`, 'good');
  return true;
}

export const hasMarket = (g: Game, pid: number) => g.s.buildings.some((b) => b.owner === pid && b.type === 'market' && b.progress >= 1);
export const tradeIndex = (g: Game, a: number, b: number) => g.s.trade.findIndex(([x, y]) => (x === a && y === b) || (x === b && y === a));

/** Establish or cancel a trade agreement. Both sides need a Market and must not be at war. */
export function toggleTrade(g: Game, a: number, b: number): boolean {
  const k = tradeIndex(g, a, b);
  if (k >= 0) { g.s.trade.splice(k, 1); g.note(`The trade agreement with ${g.s.players[b].name} has ended.`, 'info'); return false; }
  if (!g.s.settings.diplomacy.trading) { g.note('Trading is disabled in this game.', 'bad'); return false; }
  if (g.hostile(a, b)) { g.note('You cannot trade with an enemy.', 'bad'); return false; }
  if (!hasMarket(g, a)) { g.note('You need a Market to trade.', 'bad'); return false; }
  if (!hasMarket(g, b)) { g.note(`${g.s.players[b].name} has no Market yet.`, 'bad'); return false; }
  const st = g.s.ai[b];
  if (st && st.opinion[a] < -20) { g.note(`${g.s.players[b].name} does not trust you enough to trade.`, 'bad'); return false; }
  g.s.trade.push([a, b]);
  g.note(`Trade agreement established with ${g.s.players[b].name}.`, 'good');
  return true;
}

/** Ask an allied AI to attack one of your enemies. */
export function requestHelp(g: Game, to: number, enemy: number): boolean {
  const st = g.s.ai[to];
  if (!st || !g.allied(0, to)) { g.note('Only allies answer calls to arms.', 'bad'); return false; }
  if (!g.hostile(to, enemy)) {
    if (locked(g) || st.opinion[0] < 10) { g.note(`${g.s.players[to].name} will not go to war for you.`, 'bad'); return false; }
    setDiplo(g, to, enemy, 'war');
  }
  st.targetPlayer = enemy; st.helpUntil = g.s.time + 300; st.attackAt = 0;
  g.note(`${g.s.players[to].name} marches against ${g.s.players[enemy].name}.`, 'good');
  return true;
}

/** Market exchange: sell 100 of a resource for gold, or buy 100 with gold. */
export function marketTrade(g: Game, pid: number, res: Res, buy: boolean): boolean {
  const p = g.s.players[pid];
  if (!hasMarket(g, pid) || res === 'gold') return false;
  const price = g.s.prices[res], lot = ECONOMY.marketLot;
  if (buy) {
    const cost = Math.round(price * (1 + ECONOMY.marketFee));
    if (p.res.gold < cost) { if (pid === 0) g.note('Not enough gold.', 'bad'); return false; }
    p.res.gold -= cost; p.res[res] += lot;
    g.s.prices[res] = Math.min(400, price * 1.03);
  } else {
    if (p.res[res] < lot) { if (pid === 0) g.note(`Not enough ${res}.`, 'bad'); return false; }
    p.res[res] -= lot; p.res.gold += Math.round(price * (1 - ECONOMY.marketFee));
    g.s.prices[res] = Math.max(20, price * 0.97);
  }
  return true;
}

let acc = 0;
export function updateDiplomacy(g: Game, dt: number) {
  const s = g.s;
  // trade agreement income
  for (const [a, b] of s.trade) {
    const count = (pid: number) => Math.min(3, s.buildings.filter((x) => x.owner === pid && x.type === 'market' && x.progress >= 1).length);
    const m = Math.min(count(a), count(b));
    const gold = (ECONOMY.tradeGoldPerMinute * m * dt) / 60;
    g.gain(s.players[a], 'gold', gold); g.gain(s.players[b], 'gold', gold);
  }
  // market prices drift back to normal; opinions cool down
  for (const r of ['food', 'wood'] as const) s.prices[r] += (100 - s.prices[r]) * 0.002;
  s.prices.stone += (130 - s.prices.stone) * 0.002;
  for (const st of s.ai) if (st) for (let i = 0; i < st.opinion.length; i++) st.opinion[i] += (0 - st.opinion[i]) * 0.0015 * dt;

  acc += dt;
  if (s.settings.diplomacy.locked || !s.settings.diplomacy.aiAlliances || s.settings.aiAggression <= 0) return;
  for (const p of s.players) {
    const st = s.ai[p.id];
    if (!st || !p.alive || s.time < st.nextDiplo) continue;
    st.nextDiplo = s.time + 40 + g.rand() * 40;
    const mine = militaryStrength(g, p.id) + 1;
    const pers = PERSONALITIES[p.personality];
    for (const q of s.players) {
      if (q.id === p.id || !q.alive) continue;
      const theirs = militaryStrength(g, q.id) + 1;
      if (g.hostile(p.id, q.id)) {
        if (theirs > mine * 1.4) {
          // outmatched: look for a friend who shares this enemy, or sue for peace
          const friend = s.players.find((r) => r.alive && r.id !== p.id && r.id !== q.id && !g.hostile(p.id, r.id) && !g.allied(p.id, r.id) && g.hostile(r.id, q.id));
          if (friend && g.rand() < 0.5) { if (friend.isAI) { if (evalAlliance(g, friend.id, p.id)) setDiplo(g, p.id, friend.id, 'ally'); } else g.push({ t: 'dialog', kind: 'alliance', from: p.id }); return; }
          if (theirs > mine * 2.5 && s.time > 600 && g.rand() < 0.25 && pers.friendliness >= 0) { if (q.isAI) { if (evalPeace(g, q.id, p.id)) setDiplo(g, p.id, q.id, 'neutral'); } else g.push({ t: 'dialog', kind: 'peace', from: p.id }); return; }
        }
      } else if (!g.allied(p.id, q.id)) {
        // neutral neighbours: aggressive kingdoms pick fights with the weak
        if (pers.friendliness < 0 && mine > theirs * 1.3 && s.time > 480 && g.rand() < 0.12 * s.settings.aiAggression && st.opinion[q.id] < 20) { declareWar(g, p.id, q.id); return; }
      }
    }
  }
}

export { RES };
