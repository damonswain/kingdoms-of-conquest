// Economy over a long game: stockpiles, workforce split and idle villagers for the human's
// advisors and for the computer opponents. Skipped unless asked for:
//   KOC_ECO=1 npx vitest run --config vitest.bench.config.ts bench/economy.bench.ts --disable-console-intercept
// KOC_ECO_SEEDS=303,1,2 picks the seeds; KOC_ECO_MIN=45 the length in game minutes;
// KOC_ECO_PEACE=1 keeps the computer players from attacking.
import { it } from 'vitest';
import { createGame } from '../src/core/setup';
import { defaultSettings } from '../src/config/gameDefaults';
import { CIVS } from '../src/config/civilizations';
import { setSystem, startCampaign, assignUnits, applyArmyPreset } from '../src/automation/index';
import { UNITS } from '../src/config/units';
import { RES, type Res } from '../src/core/types';

const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};

/** The QA match: HRE on autopilot against expansionist expert Vikings and defensive hard English. */
export function qaMatch(seed: number) {
  const s = defaultSettings();
  s.players = [
    { civ: 'hre', color: CIVS.hre.color, personality: 'balanced', difficulty: 'normal', team: 0 },
    { civ: 'vikings', color: CIVS.vikings.color, personality: 'expansionist', difficulty: 'expert', team: 0 },
    { civ: 'english', color: CIVS.english.color, personality: 'defensive', difficulty: 'hard', team: 0 },
  ];
  s.fog = true;
  // KOC_ECO_PEACE=1: the computer players never attack, so every economy runs the full length
  if (env.KOC_ECO_PEACE) s.dev.noAiAttacks = true;
  const g = createGame(s, seed);
  const A = g.s.auto;
  A.eco.vilTarget = 50;
  applyArmyPreset(A.army, 'balanced', 40);
  A.army.autoBuildings = true; A.army.joinArmy = true;
  A.campaign.target = 1;
  for (const sys of ['eco', 'army', 'age', 'research', 'defense'] as const) setSystem(g, sys, true);
  return g;
}

interface Row { res: Record<Res, number>; gath: Record<Res, number>; vils: number; idle: number; gathered: Record<Res, number> }

it.skipIf(!env.KOC_ECO)('economy', () => {
  const seeds = (env.KOC_ECO_SEEDS ?? '303,1,2,3,4').split(',').map(Number);
  const minutes = Number(env.KOC_ECO_MIN ?? 45);
  const marks = [15, 30, minutes];
  for (const seed of seeds) {
    const g = qaMatch(seed);
    const A = g.s.auto;
    const n = g.s.players.length;
    const idleSec = new Array(n).fill(0), vilSec = new Array(n).fill(0);
    const rows: Row[][] = [];
    for (let t = 1; t <= minutes * 600; t++) {
      g.tick();
      if (g.s.time >= 720 && !A.campaign.on && A.campaign.phase === 'idle' && g.s.players[1].alive && !g.s.outcome) {
        assignUnits(g, g.s.units.filter((u) => u.owner === 0 && UNITS[u.type].military && u.type !== 'scout').map((u) => u.id), 'army');
        startCampaign(g);
      }
      if (t % 10 === 0) for (const u of g.s.units) if (u.type === 'villager' && !u.dead && !u.inside && u.owner >= 0) { vilSec[u.owner]++; if (!u.order && !u.queue.length) idleSec[u.owner]++; }
      if (marks.includes(t / 600)) {
        rows.push(g.s.players.map((p) => {
          const gath: Record<Res, number> = { food: 0, wood: 0, gold: 0, stone: 0 };
          let vils = 0, idle = 0;
          for (const u of g.s.units) if (u.owner === p.id && u.type === 'villager' && !u.dead) { vils++; if (u.order?.t === 'gather') gath[u.order.kind]++; else if (u.order?.t === 'hunt') gath.food++; else if (!u.order && !u.inside) idle++; }
          return { res: { ...p.res }, gath, vils, idle, gathered: { ...p.stats.gathered } };
        }));
      }
    }
    console.log(`\nseed ${seed}  outcome '${g.s.outcome}'`);
    for (const p of g.s.players) {
      const line = rows.map((r, k) => {
        const x = r[p.id];
        return `${marks[k]}m ${RES.map((q) => Math.floor(x.res[q])).join('/')} work ${RES.map((q) => x.gath[q]).join('/')} of ${x.vils} idle ${x.idle}`;
      }).join(' | ');
      const late = rows.length >= 3 ? RES.map((q) => Math.round(rows[2][p.id].gathered[q] - rows[1][p.id].gathered[q])).join('/') : '';
      console.log(`  P${p.id} ${p.civ.padEnd(7)} ${p.alive ? 'alive' : 'DEAD '} ${line} | gathered 30-${minutes}m ${late} | idle ${((100 * idleSec[p.id]) / Math.max(1, vilSec[p.id])).toFixed(1)}%`);
    }
  }
});
