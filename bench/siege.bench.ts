// A computer army against a walled town with a castle full of archers, over several seeds.
//   KOC_SIEGE=1 npx vitest run --config vitest.bench.config.ts bench/siege.bench.ts --disable-console-intercept
// KOC_SIEGE=log prints the first seed minute by minute. KOC_SEEDS=n (default 5).
import { it } from 'vitest';
import { siegeScenario, type SiegeOpts, type SiegeResult } from './siege';

const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
const SEEDS = Number(env.KOC_SEEDS ?? 5);

it.skipIf(!env.KOC_SIEGE)('siege', () => {
  const cases: [string, SiegeOpts][] = [
    ['walls + castle(20 archers), army 24 + 3 rams + 2 catapults', {}],
    ['walls + castle(20 archers), army 24, no siege', { rams: 0, catapults: 0 }],
    ['open town + castle(20 archers), army 24 + 3 rams + 2 catapults', { walls: false }],
  ];
  for (const [name, o] of cases) {
    const rs: SiegeResult[] = [];
    for (let k = 0; k < SEEDS; k++) {
      const r = siegeScenario({ ...o, seed: Number(env.KOC_SEED0 ?? 31337) + k * 97, log: env.KOC_SIEGE === 'log' && k === 0 });
      if (r.log.length) console.log(r.log.join('\n'));
      rs.push(r);
    }
    const m = (f: (r: SiegeResult) => number) => (rs.reduce((a, r) => a + f(r), 0) / rs.length).toFixed(1);
    console.log(`${name}: lost ${m((r) => r.lost)}/${rs[0].armyStart} (to strongholds ${m((r) => r.lostToForts)}, siege ${m((r) => r.lostSiege)}) | walls down ${m((r) => r.wallsLost)}/${m((r) => r.walls)} first breach ${rs.map((r) => (r.firstBreach < 0 ? '-' : (r.firstBreach / 60).toFixed(1))).join(',')} | castle down ${rs.filter((r) => r.castleDead).length}/${rs.length} (${rs.map((r) => (r.castleDead ? "x" : r.retreats ? "r" : "o")).join("")}) hp ${m((r) => r.castleHp)} | TC down ${rs.filter((r) => r.tcDead).length} | buildings lost ${m((r) => r.buildingsLost)} | retreats ${m((r) => r.retreats)}`);
  }
}, 3_600_000);
