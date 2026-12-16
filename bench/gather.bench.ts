// Gatherer crowding and throughput: how many villagers work one source and share one tile,
// and how much wood and gold comes in. Skipped unless asked for:
//   KOC_GATHER=1 npx vitest run --config vitest.bench.config.ts bench/gather.bench.ts --disable-console-intercept
import { it } from 'vitest';
import { createGame } from '../src/core/setup';
import { defaultSettings } from '../src/config/gameDefaults';
import { setSystem } from '../src/automation/index';
import { W } from '../src/core/types';

const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};

it.skipIf(!env.KOC_GATHER)('gather', () => {
  const seeds = (env.KOC_GATHER_SEEDS ?? '303,1,2').split(',').map(Number);
  const tot = { all: [0, 0], pw: [0, 0], pg: [0, 0], wood: [0, 0], gold: [0, 0], share: [0, 0], max: [0, 0], src: [0, 0], n: 0 };
  for (const seed of seeds) {
    const s = defaultSettings();
    s.players = s.players.slice(0, 2);
    s.fog = true;
    s.dev.noAiAttacks = true;
    const g = createGame(s, seed);
    g.s.auto.eco.vilTarget = 35;
    setSystem(g, 'eco', true);
    const w0 = [0, 0], g0 = [0, 0], a0 = [0, 0];
    const all = (p: { stats: { gathered: Record<string, number> } }) => Object.values(p.stats.gathered).reduce((x, y) => x + y, 0);
    let samples = 0;
    const ws = [{ wood: 0, gold: 0 }, { wood: 0, gold: 0 }];
    const share = [0, 0], workers = [0, 0], maxOn = [0, 0], perSrc = [0, 0], srcs = [0, 0];
    for (let t = 1; t <= 15 * 600; t++) {
      g.tick();
      if (t === 5 * 600) for (const p of g.s.players) { w0[p.id] = p.stats.gathered.wood; g0[p.id] = p.stats.gathered.gold; a0[p.id] = all(p); }
      if (t > 5 * 600 && t % 10 === 0) for (const u of g.s.units) if (u.owner >= 0 && u.order?.t === 'gather' && (u.order.kind === 'wood' || u.order.kind === 'gold')) ws[u.owner][u.order.kind]++;
      if (t > 5 * 600 && t % 50 === 0) {
        samples++;
        for (const pid of [0, 1]) {
          const tiles = new Map<number, number>(), src = new Map<number, number>();
          for (const u of g.s.units) {
            if (u.owner !== pid || u.dead || u.order?.t !== 'gather' || u.order.phase !== 1 || g.buildings.has(u.order.node)) continue;
            const k = (u.y | 0) * W + (u.x | 0), sk = u.order.ty * W + u.order.tx;
            tiles.set(k, (tiles.get(k) ?? 0) + 1); src.set(sk, (src.get(sk) ?? 0) + 1);
          }
          for (const n of tiles.values()) { workers[pid] += n; if (n > 1) share[pid] += n; }
          let m = 0;
          for (const n of src.values()) { m = Math.max(m, n); perSrc[pid] += n; srcs[pid]++; }
          maxOn[pid] += m;
        }
      }
    }
    const line = [0, 1].map((pid) => {
      const p = g.s.players[pid];
      const wood = (p.stats.gathered.wood - w0[pid]) / 10, gold = (p.stats.gathered.gold - g0[pid]) / 10;
      tot.wood[pid] += wood; tot.gold[pid] += gold; tot.share[pid] += share[pid] / Math.max(1, workers[pid]); tot.max[pid] += maxOn[pid] / samples; tot.src[pid] += perSrc[pid] / Math.max(1, srcs[pid]);
      const pw = (60 * (p.stats.gathered.wood - w0[pid])) / Math.max(1, ws[pid].wood), pg = (60 * (p.stats.gathered.gold - g0[pid])) / Math.max(1, ws[pid].gold);
      tot.pw[pid] += pw; tot.pg[pid] += pg;
      const vil = g.s.units.filter((u) => u.owner === pid && u.type === 'villager').length;
      tot.all[pid] += (all(p) - a0[pid]) / 10;
      return `P${pid} vils ${vil} all ${((all(p) - a0[pid]) / 10).toFixed(0)}/min wood ${wood.toFixed(0)}/min (${pw.toFixed(1)} per worker) gold ${gold.toFixed(0)}/min (${pg.toFixed(1)}), sharing a tile ${((100 * share[pid]) / Math.max(1, workers[pid])).toFixed(0)}%, most on one source ${(maxOn[pid] / samples).toFixed(1)}, per worked source ${(perSrc[pid] / Math.max(1, srcs[pid])).toFixed(2)}`;
    });
    tot.n++;
    console.log(`seed ${seed}: ${line.join(' | ')}`);
  }
  const n = tot.n;
  console.log(`mean: ${[0, 1].map((p) => `P${p} all ${(tot.all[p] / n).toFixed(0)} wood ${(tot.wood[p] / n).toFixed(0)} (${(tot.pw[p] / n).toFixed(1)}/worker) gold ${(tot.gold[p] / n).toFixed(0)} (${(tot.pg[p] / n).toFixed(1)}/worker) share ${((100 * tot.share[p]) / n).toFixed(0)}% max ${(tot.max[p] / n).toFixed(1)} per-src ${(tot.src[p] / n).toFixed(2)}`).join(' | ')}`);
});
