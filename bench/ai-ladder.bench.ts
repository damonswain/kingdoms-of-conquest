// Computer-opponent self-play: whole headless matches between AI players over several seeds.
// Skipped by `npm run bench` unless asked for:
//   KOC_LADDER=1 npx vitest run --config vitest.bench.config.ts bench/ai-ladder.bench.ts --disable-console-intercept
// KOC_LADDER=eco  — each difficulty alone against a passive opponent: villagers / army / ages per 5 minutes
// KOC_LADDER=h2h  — neighbouring difficulties head to head, winner by elimination or army + economy value
// KOC_LADDER=auto — each difficulty against the player's advisors on autopilot (as in the playtest match)
// KOC_LADDER=1    — eco and h2h. KOC_SEEDS=n (default 5), KOC_MIN=minutes (default 20 eco, 30 h2h).
import { it } from 'vitest';
import { createGame, newAIState } from '../src/core/setup';
import { defaultSettings } from '../src/config/gameDefaults';
import { UNITS } from '../src/config/units';
import type { Game } from '../src/core/game';
import { setSystem } from '../src/automation/index';

const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
const MODE = env.KOC_LADDER ?? '';
const SEEDS = Number(env.KOC_SEEDS ?? 5);

/** Player 0 is normally the human; here it is handed to the computer too. */
export function aiMatch(d0: string, d1: string, seed: number, mut?: (g: Game) => void): Game {
  const s = defaultSettings();
  s.players = s.players.slice(0, 2);
  s.players[0].difficulty = d0; s.players[1].difficulty = d1;
  s.players[0].personality = 'balanced'; s.players[1].personality = 'balanced';
  s.fog = false;
  const g = createGame(s, seed);
  g.s.players[0].isAI = true;
  g.s.ai[0] = newAIState(2);
  g.s.players[0].retreat = JSON.parse(JSON.stringify(g.s.players[1].retreat));
  g.s.players[0].retreat.ranks[0] = d0 !== 'normal';
  mut?.(g);
  return g;
}

function side(g: Game, p: number) {
  let vil = 0, mil = 0, idle = 0, prod = 0;
  for (const u of g.s.units) {
    if (u.owner !== p || u.dead) continue;
    if (u.type === 'villager') { vil++; if (!u.order && !u.inside && !u.queue.length) idle++; }
    else if (UNITS[u.type].military) mil++;
  }
  for (const b of g.s.buildings) if (b.owner === p && b.progress >= 1 && ['barracks', 'archeryRange', 'stable', 'castle', 'siegeWorkshop'].includes(b.type)) prod++;
  const pl = g.s.players[p];
  const res = Math.round(pl.res.food + pl.res.wood + pl.res.gold + pl.res.stone);
  return { vil, mil, idle, prod, age: pl.age, res, alive: pl.alive };
}

/** Value of what a player owns, for deciding unfinished matches. */
function worth(g: Game, p: number) {
  let v = 0;
  for (const u of g.s.units) if (u.owner === p && !u.dead) { const c = UNITS[u.type].cost; v += ((c.food ?? 0) + (c.wood ?? 0) + (c.gold ?? 0)) * (1 + u.rank * 0.5); }
  return v;
}

const DIFFS = ['easy', 'normal', 'hard', 'expert'];

it.skipIf(!MODE)('AI ladder', () => {
  if (MODE === '1' || MODE === 'eco') {
    const minutes = Number(env.KOC_MIN ?? 20);
    console.log(`ECONOMY (each difficulty vs a passive easy opponent with attacks off), ${SEEDS} seeds, mean per 5 min: vil/mil/idle/prod/res/age`);
    for (const d of DIFFS) {
      const rows: number[][][] = [];
      const ages: number[][] = [];
      for (let k = 0; k < SEEDS; k++) {
        const g = aiMatch(d, 'easy', 1000 + k * 77, (g) => { g.s.settings.dev.noAiAttacks = true; });
        const r: number[][] = [];
        for (let m = 5; m <= minutes; m += 5) {
          for (let i = 0; i < 3000; i++) g.tick();
          const x = side(g, 0);
          r.push([x.vil, x.mil, x.idle, x.prod, x.res, x.age]);
        }
        rows.push(r);
        ages.push(g.s.players[0].stats.ageTimes.slice(1).map((t) => (t < 0 ? NaN : t / 60)));
      }
      const mean = (m: number, j: number) => (rows.reduce((a, r) => a + r[m][j], 0) / rows.length);
      const cells = rows[0].map((_, m) => `${(m + 1) * 5}m ${mean(m, 0).toFixed(0)}/${mean(m, 1).toFixed(0)}/${mean(m, 2).toFixed(1)}/${mean(m, 3).toFixed(1)}/${mean(m, 4).toFixed(0)}/${mean(m, 5).toFixed(1)}`);
      const at = (i: number) => { const v = ages.map((a) => a[i]).filter((x) => !isNaN(x)); return v.length ? `${(v.reduce((a, b) => a + b, 0) / v.length).toFixed(1)}m(${v.length}/${ages.length})` : '-'; };
      console.log(`${d.padEnd(7)} ${cells.join(' | ')} | feudal ${at(0)} castle ${at(1)}`);
    }
  }
  if (MODE === '1' || MODE === 'h2h') {
    const minutes = Number(env.KOC_MIN ?? 30);
    console.log(`HEAD TO HEAD, ${SEEDS} seeds x both start slots, ${minutes} min; win = elimination, else larger army+economy value by 25%`);
    for (let i = 0; i < DIFFS.length - 1; i++) {
      const lo = DIFFS[i], hi = DIFFS[i + 1];
      let wHi = 0, wLo = 0, draw = 0, elim = 0;
      const notes: string[] = [];
      for (let k = 0; k < SEEDS; k++) for (const swap of [false, true]) {
        const g = aiMatch(swap ? hi : lo, swap ? lo : hi, 2000 + k * 31);
        const H = swap ? 0 : 1, L = 1 - H;
        for (let t = 0; t < minutes * 600 && g.s.players[0].alive && g.s.players[1].alive; t++) g.tick();
        const ph = g.s.players[H], pl = g.s.players[L];
        let res: string;
        if (!pl.alive) { wHi++; elim++; res = 'H elim'; }
        else if (!ph.alive) { wLo++; elim++; res = 'L elim'; }
        else {
          const a = worth(g, H), b = worth(g, L);
          if (a > b * 1.25) { wHi++; res = 'H'; } else if (b > a * 1.25) { wLo++; res = 'L'; } else { draw++; res = '='; }
        }
        const sh = side(g, H), sl = side(g, L);
        notes.push(`${res}(${sh.vil}v${sh.mil}m:${sl.vil}v${sl.mil}m)`);
      }
      console.log(`${hi} vs ${lo}: ${hi} wins ${wHi}, ${lo} wins ${wLo}, draws ${draw}, eliminations ${elim} | ${notes.join(' ')}`);
    }
  }
  if (MODE === 'auto') {
    const minutes = Number(env.KOC_MIN ?? 20);
    console.log(`AGAINST THE AUTOPILOT, ${SEEDS} seeds, mean per 5 min: AI vil/mil  vs  autopilot vil/mil; then AI kills/losses, autopilot kills/losses, outcomes`);
    for (const d of DIFFS) {
      const acc: number[][] = [];
      let kills = 0, losses = 0, pk = 0, pl = 0;
      const outs: string[] = [];
      for (let k = 0; k < SEEDS; k++) {
        const s = defaultSettings();
        s.players = s.players.slice(0, 2); s.players[1].difficulty = d; s.fog = false;
        const g = createGame(s, 4242 + k * 101);
        const A = g.s.auto;
        A.eco.vilTarget = 45; A.eco.autoResearch = true; A.army.autoBuildings = true; A.army.autoResearch = true; A.army.joinArmy = true;
        for (const sys of ['eco', 'army', 'age', 'research', 'defense'] as const) setSystem(g, sys, true);
        for (let m = 0; m < minutes / 5; m++) {
          for (let i = 0; i < 3000 && g.s.players[0].alive; i++) g.tick();
          const a = side(g, 1), y = side(g, 0);
          (acc[m] ??= [0, 0, 0, 0]);
          acc[m][0] += a.vil / SEEDS; acc[m][1] += a.mil / SEEDS; acc[m][2] += y.vil / SEEDS; acc[m][3] += y.mil / SEEDS;
        }
        kills += g.s.players[1].stats.kills; losses += g.s.players[1].stats.losses; pk += g.s.players[0].stats.kills; pl += g.s.players[0].stats.losses;
        outs.push(g.s.outcome || (g.s.players[0].alive ? 'alive' : 'lost'));
      }
      console.log(`${d.padEnd(7)} ${acc.map((r, m) => `${(m + 1) * 5}m ${r[0].toFixed(0)}/${r[1].toFixed(0)} vs ${r[2].toFixed(0)}/${r[3].toFixed(0)}`).join(' | ')} | AI k/l ${kills}/${losses} you k/l ${pk}/${pl} | ${outs.join(' ')}`);
    }
  }
}, 3_600_000);
