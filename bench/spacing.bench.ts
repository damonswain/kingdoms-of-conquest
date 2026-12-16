// Crowd measurements for the staged scenes (see bench/spacing.ts). Skipped unless asked for:
//   KOC_SPACING=1 npx vitest run --config vitest.bench.config.ts bench/spacing.bench.ts --disable-console-intercept
import { it } from 'vitest';
import { crowd, battleScene, frontLine, rallyScene, doorwayScene, chokeScene, jitter } from './spacing';

const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
const f = (c: { nn: number; overlap: number; n: number }) => `nn ${c.nn.toFixed(2)} overlap ${(c.overlap * 100).toFixed(0)}% (${c.n})`;
const run = (g: { tick(): void }, s: number) => { for (let i = 0; i < s * 10; i++) g.tick(); };

it.skipIf(!env.KOC_SPACING)('spacing', () => {
  const b = battleScene();
  run(b.g, 6);
  const fl = frontLine(b.g);
  console.log(`battle 6 s:   ${f(crowd(b.units()))} | nearest enemy: melee ${fl.melee.toFixed(2)} ranged ${fl.ranged.toFixed(2)}`);
  run(b.g, 9);
  const fl2 = frontLine(b.g);
  console.log(`battle 15 s:  ${f(crowd(b.units()))} | nearest enemy: melee ${fl2.melee.toFixed(2)} ranged ${fl2.ranged.toFixed(2)}`);
  const r = rallyScene();
  run(r.g, 30);
  const j = jitter(r.g, r.units());
  console.log(`rally 30 s:   ${f(crowd(r.units()))} | idle jitter ${(j * 10).toFixed(3)} tiles/s | still walking ${r.units().filter((u) => u.order).length}`);
  const d = doorwayScene();
  run(d.g, 40);
  const door = d.units().filter((u) => u.x >= d.b.x - 0.5 && u.x <= d.b.x + d.b.w + 0.5 && u.y >= d.b.y + d.b.h && u.y < d.b.y + d.b.h + 1.5).length;
  console.log(`doorway 40 s: ${f(crowd(d.units()))} | in the doorway ${door} of ${d.units().length}`);
  const c = chokeScene();
  run(c.g, 25);
  const t25 = c.through();
  run(c.g, 25);
  console.log(`chokepoint:   through the gap after 25 s ${t25}/40, after 50 s ${c.through()}/40`);
});
