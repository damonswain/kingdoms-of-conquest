// Personalities in self-play: every personality at Normal and Hard, in 2-player games against a
// Balanced opponent of the same difficulty and in 4-player free-for-alls, civilizations rotating.
//   KOC_PERS=1 npx vitest run --config vitest.bench.config.ts bench/personalities.bench.ts --disable-console-intercept
// KOC_PERS=2 | 4 — only 2- or 4-player games. KOC_SEEDS=n (default 5), KOC_MIN=minutes (default 30),
// KOC_DIFF=normal,hard, KOC_ONLY=aggressive,... (2-player subjects).
import { it } from 'vitest';
import { playMatch, type Seat, type SeatResult } from './selfplay';
import { PERSONALITIES } from '../src/config/aiPersonalities';
import { CIV_IDS } from '../src/config/civilizations';

const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
const MODE = env.KOC_PERS ?? '';
const SEEDS = Number(env.KOC_SEEDS ?? 5);
const MIN = Number(env.KOC_MIN ?? 30);
const DIFFS = (env.KOC_DIFF ?? 'normal,hard').split(',');
const PERS = Object.keys(PERSONALITIES);
const ONLY = env.KOC_ONLY ? env.KOC_ONLY.split(',') : PERS;

const mean = (xs: number[]) => { const v = xs.filter((x) => Number.isFinite(x)); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : NaN; };
const f = (x: number, d = 0) => (Number.isFinite(x) ? x.toFixed(d) : '-');

function row(label: string, rs: SeatResult[], wins: number, games: number, extra = '') {
  const att = rs.map((r) => r.firstAttack).filter((x) => x >= 0);
  const line = [
    label.padEnd(22),
    `atk ${att.length ? f(mean(att) / 60, 1) + 'm' : 'never'}(${att.length}/${rs.length})`.padEnd(15),
    `army ${[0, 1, 2].map((i) => f(mean(rs.map((r) => r.army[i])))).join('/')}`.padEnd(16),
    `vil ${[0, 1, 2].map((i) => f(mean(rs.map((r) => r.vils[i])))).join('/')}`.padEnd(15),
    `bld ${f(mean(rs.map((r) => r.buildings)))} wall ${f(mean(rs.map((r) => r.walls)))} tow ${f(mean(rs.map((r) => r.towers)), 1)} tc ${f(mean(rs.map((r) => r.tcs)), 1)}`.padEnd(32),
    `age ${f(mean(rs.map((r) => r.ages[0])), 1)}/${f(mean(rs.map((r) => r.ages[1])), 1)}`.padEnd(14),
    `k/l ${f(mean(rs.map((r) => r.kills)))}/${f(mean(rs.map((r) => r.losses)))}`.padEnd(12),
    `win ${wins}/${games}`,
    extra,
  ];
  console.log(line.join(' '));
}

it.skipIf(!MODE)('personalities in self-play', () => {
  const t0 = Date.now();
  for (const diff of DIFFS) {
    if (MODE === '1' || MODE === '2') {
      console.log(`\n2 PLAYERS, ${diff}, ${SEEDS} seeds, ${MIN} min, each personality vs Balanced; army/vil at 10/20/30 min, buildings at the end`);
      const opp: SeatResult[] = [];
      for (const pers of ONLY) {
        const rs: SeatResult[] = [];
        let wins = 0, losses = 0;
        const ends: string[] = [];
        for (let k = 0; k < SEEDS; k++) {
          const civ = CIV_IDS[k % CIV_IDS.length], ociv = CIV_IDS[(k + 1) % CIV_IDS.length];
          const subj: Seat = { pers, civ, diff }, foe: Seat = { pers: 'balanced', civ: ociv, diff };
          const swap = k % 2 === 1;
          const m = playMatch(swap ? [foe, subj] : [subj, foe], 7000 + k * 131, MIN);
          const me = swap ? 1 : 0;
          rs.push(m.seats[me]); opp.push(m.seats[1 - me]);
          if (m.winner === me) wins++; else if (m.winner === 1 - me) losses++;
          ends.push(`${m.winner === me ? 'W' : m.winner < 0 ? '=' : 'L'}${m.endedAt >= 0 ? '@' + f(m.endedAt / 60) : ''}${m.decidedAt >= 0 ? ' d' + f(m.decidedAt / 60) : ''}`);
        }
        row(`${pers}`, rs, wins, SEEDS, `lost ${losses} | ${ends.join(' ')}`);
      }
      row('(balanced opponents)', opp, 0, 0);
    }
    if (MODE === '1' || MODE === '4') {
      console.log(`\n4 PLAYERS, ${diff}, ${SEEDS} seeds, ${MIN} min, free-for-all, personalities and civilizations rotating`);
      const by: Record<string, { rs: SeatResult[]; wins: number; games: number }> = {};
      const ends: string[] = [];
      for (let k = 0; k < SEEDS; k++) {
        const seats: Seat[] = [0, 1, 2, 3].map((i) => ({ pers: PERS[(k + i) % PERS.length], civ: CIV_IDS[(k + i) % CIV_IDS.length], diff }));
        const m = playMatch(seats, 9000 + k * 173, MIN);
        m.seats.forEach((r, i) => {
          const e = (by[r.pers] ??= { rs: [], wins: 0, games: 0 });
          e.rs.push(r); e.games++; if (m.winner === i) e.wins++;
        });
        ends.push(`${m.winner >= 0 ? m.seats[m.winner].pers.slice(0, 4) : '='}${m.endedAt >= 0 ? '@' + f(m.endedAt / 60) : ''}(${m.seats.filter((s) => s.alive).length} left)`);
      }
      for (const pers of PERS) if (by[pers]) row(pers, by[pers].rs, by[pers].wins, by[pers].games);
      console.log(`  outcomes: ${ends.join(' ')}`);
    }
  }
  console.log(`\n(${((Date.now() - t0) / 60000).toFixed(1)} min wall clock)`);
}, 6 * 3_600_000);
