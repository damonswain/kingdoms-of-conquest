// A mixed army (8 swordsmen, 6 knights, 6 crossbowmen, 2 rams) ordered 48 tiles across open ground.
//   KOC_MARCH=1 npx vitest run --config vitest.bench.config.ts bench/march.bench.ts --disable-console-intercept
import { it } from 'vitest';
import { march, type March } from './march';

const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};

it.skipIf(!env.KOC_MARCH)('group march', () => {
  for (const [name, attack] of [['move', false], ['attack-move', true]] as const) {
    const rs: March[] = [0, 1, 2, 3, 4].map((s) => march(attack, 22, 48, s));
    const m = (f: (r: March) => number) => (rs.reduce((a, r) => a + f(r), 0) / rs.length).toFixed(2);
    console.log(`${name.padEnd(12)} together when the first arrives ${m((r) => r.together)} | first ${m((r) => r.first)} s, 90% ${m((r) => r.span)} s later | start ${m((r) => r.start)} s | slot error ${m((r) => r.slotErr)} | melee ahead of ranged ${m((r) => r.ranks)} | facing ${m((r) => r.facing)}`);
  }
});
