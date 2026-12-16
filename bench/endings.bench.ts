// How long a decided match takes to end: matches between clearly unequal computer players,
// played up to KOC_MIN minutes (default 60). "Decided" = one player holds more than three times
// the value of every rival (bench/selfplay.ts); "ended" = one player left.
//   KOC_END=1 npx vitest run --config vitest.bench.config.ts bench/endings.bench.ts --disable-console-intercept
import { it } from 'vitest';
import { playMatch, type Seat } from './selfplay';

const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
const SEEDS = Number(env.KOC_SEEDS ?? 5);
const MIN = Number(env.KOC_MIN ?? 60);

it.skipIf(!env.KOC_END)('endings', () => {
  const pairs: [string, Seat, Seat][] = [
    ['hard vs easy', { pers: 'balanced', civ: 'english', diff: 'hard' }, { pers: 'balanced', civ: 'french', diff: 'easy' }],
    ['expert vs normal', { pers: 'balanced', civ: 'hre', diff: 'expert' }, { pers: 'balanced', civ: 'vikings', diff: 'normal' }],
    ['economic vs aggressive (normal)', { pers: 'economic', civ: 'french', diff: 'normal' }, { pers: 'aggressive', civ: 'english', diff: 'normal' }],
  ];
  let gaps: number[] = [], undecided = 0, unended = 0;
  for (const [name, a, b] of pairs) {
    const cells: string[] = [];
    for (let k = 0; k < SEEDS; k++) {
      const m = playMatch(k % 2 ? [b, a] : [a, b], 5100 + k * 59, MIN);
      const d = m.decidedAt, e = m.endedAt;
      if (d < 0) undecided++; else if (e < 0) unended++; else gaps.push((e - d) / 60);
      cells.push(`d${d < 0 ? '-' : (d / 60).toFixed(0)} e${e < 0 ? '-' : (e / 60).toFixed(0)}${m.winner >= 0 ? ' ' + m.seats[m.winner].diff[0] + m.seats[m.winner].pers.slice(0, 3) : ''}`);
    }
    console.log(`${name.padEnd(32)} ${cells.join(' | ')}`);
  }
  gaps = gaps.sort((x, y) => x - y);
  console.log(`decided and ended: ${gaps.length}, median decided->end ${gaps.length ? gaps[gaps.length >> 1].toFixed(1) : '-'} min, mean ${gaps.length ? (gaps.reduce((x, y) => x + y, 0) / gaps.length).toFixed(1) : '-'} | decided but not ended in ${MIN} min: ${unended} | never decided: ${undecided}`);
}, 6 * 3_600_000);
