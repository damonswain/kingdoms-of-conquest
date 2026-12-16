// Battle pace: in equal battles of 20, 60 and 150 a side, how long soldiers stand idle within
// 6 tiles of an enemy (not striking, not walking), by class, and how fast the armies wear down.
//   KOC_PACE=1 npx vitest run --config vitest.bench.config.ts bench/pace.bench.ts --disable-console-intercept
import { it } from 'vitest';
import { pace } from './spacing';

const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};

it.skipIf(!env.KOC_PACE)('battle pace', () => {
  for (const n of [20, 60, 150]) {
    const r = pace(n);
    const cls = Object.entries(r.share).map(([c, v]) => `${c} ${(v * 100).toFixed(0)}%`).join(', ');
    console.log(`${String(n).padStart(3)} a side: idle near the enemy ${(r.all * 100).toFixed(0)}% (melee ${(r.melee * 100).toFixed(0)}%; ${cls}) | alive at 15 s ${r.alive15}/${2 * n} | a side down to 10% at ${r.end || '>90'} s`);
  }
});
