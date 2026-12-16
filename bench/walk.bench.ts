// Villagers walking to and from work: do they tread one path in single file? Two computer
// economies (attacks off), minutes 5 to 15, sampled every 5 s.
//   KOC_WALK=1 npx vitest run --config vitest.bench.config.ts bench/walk.bench.ts --disable-console-intercept
import { it } from 'vitest';
import { setupMatch } from './selfplay';
import type { Unit } from '../src/core/types';
import { walkTogether, fileShare } from './walk';

const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};

/** Walking villagers (on the way to work or home with a load), and how many walk right behind or beside another one. */
export function walkers(us: Unit[]): { n: number; close: number; nn: number } {
  const w = us.filter((u) => !u.dead && !u.inside && u.type === 'villager' && u.moving && u.order?.t === 'gather' && (u.order.phase === 0 || u.order.phase === 2));
  let close = 0, nn = 0;
  for (const u of w) {
    let bd = 1e9;
    for (const v of w) if (v !== u) bd = Math.min(bd, Math.hypot(u.x - v.x, u.y - v.y));
    if (bd < 0.45) close++;
    nn += Math.min(bd, 3);
  }
  return { n: w.length, close, nn };
}

it.skipIf(!env.KOC_WALK)('villagers walking', () => {
  let n = 0, close = 0, nn = 0, gathered = 0, fp = 0, ff = 0;
  for (const seed of [11, 12, 13]) {
    const g = setupMatch([{ pers: 'balanced', civ: 'english', diff: 'hard' }, { pers: 'economic', civ: 'french', diff: 'hard' }], seed, (g) => { g.s.settings.dev.noAiAttacks = true; });
    for (let t = 1; t <= 15 * 600; t++) {
      g.tick();
      if (t > 3000 && t % 50 === 0) { const r = walkers(g.s.units); n += r.n; close += r.close; nn += r.nn; const q = fileShare(g.s.units); fp += q.pairs; ff += q.inFile; }
    }
    for (const p of g.s.players) gathered += Object.values(p.stats.gathered).reduce((a, b) => a + b, 0);
  }
  const ws = [1, 2, 3, 4, 5].map((sd) => walkTogether(10, 24, sd));
  const m = (f: (r: (typeof ws)[number]) => number) => (ws.reduce((a, r) => a + f(r), 0) / ws.length).toFixed(2);
  console.log(`10 villagers sent together 24 tiles: pairs in single file ${m((r) => r.inFile)}, mean sideways gap ${m((r) => r.lateral)} tiles, 80% at work after ${m((r) => r.arrive)} s`);
  console.log(`walking villagers sampled ${n}: with another within 0.45 tiles ${((100 * close) / Math.max(1, n)).toFixed(1)}%, mean nearest walker ${(nn / Math.max(1, n)).toFixed(2)} tiles, walking pairs in single file ${(ff / Math.max(1, fp)).toFixed(2)} of ${fp} | gathered in 15 min ${(gathered / 6).toFixed(0)} per player`);
});
