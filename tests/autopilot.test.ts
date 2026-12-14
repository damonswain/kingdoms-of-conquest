// A whole kingdom on autopilot against a computer opponent: the advisors must be able to
// run the economy, raise the requested army and carry out a campaign without help.
import { describe, it, expect } from 'vitest';
import { createGame } from '../src/core/setup';
import { defaultSettings } from '../src/config/gameDefaults';
import { setSystem, startCampaign, assignUnits, applyArmyPreset } from '../src/automation/index';
import { UNITS } from '../src/config/units';
import { RES } from '../src/core/types';

describe('autopilot', () => {
  it('plays 40 game minutes against an easy opponent', () => {
    const s = defaultSettings();
    s.players = s.players.slice(0, 2);
    s.players[1].difficulty = 'easy';
    s.fog = true;
    const g = createGame(s, 4242);
    const A = g.s.auto, p = g.human;
    const start = { ...p.res };
    A.eco.vilTarget = 45; A.eco.autoResearch = true;
    A.army.autoBuildings = true; A.army.autoResearch = true; A.army.joinArmy = true;
    applyArmyPreset(A.army, 'balanced', 40);
    A.campaign.target = 1; A.campaign.minSize = 18; A.campaign.strategy = 'balanced';
    for (const sys of ['eco', 'army', 'age', 'research', 'defense'] as const) setSystem(g, sys, true);
    const log: string[] = [];
    let last = '';
    for (let t = 0; t < 40 * 600; t++) {
      g.tick();
      if (g.s.time >= 600 && !A.campaign.on && g.s.players[1].alive && g.s.outcome === '') {
        assignUnits(g, g.s.units.filter((u) => u.owner === 0 && UNITS[u.type].military && u.type !== 'scout').map((u) => u.id), 'army');
        startCampaign(g);
      }
      if (t % 600 === 0) {
        const vil = g.s.units.filter((u) => u.owner === 0 && u.type === 'villager').length, mil = g.s.units.filter((u) => u.owner === 0 && UNITS[u.type].military).length;
        log.push(`${String(Math.round(g.s.time / 60)).padStart(2)}m age ${p.age} vil ${vil} mil ${mil} res ${RES.map((r) => Math.floor(p.res[r])).join('/')} | eco: ${A.status.eco.text} | army: ${A.status.army.text} | age: ${A.status.age.text} | camp: ${A.status.campaign.text} ${A.status.campaign.objective}`);
      }
      const c = A.campaign.phase + '|' + A.status.campaign.text;
      if (c !== last && A.campaign.on) { last = c; log.push(`   [${(g.s.time / 60).toFixed(1)}m] campaign ${A.campaign.phase}: ${A.status.campaign.text} — ${A.status.campaign.objective}`); }
    }
    const bl: Record<string, number> = {};
    for (const b of g.s.buildings) if (b.owner === 0) bl[b.type] = (bl[b.type] ?? 0) + 1;
    if ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.KOC_VERBOSE) console.log(log.join('\n'));
    console.log('buildings', JSON.stringify(bl), 'techs', Object.keys(p.techs).length, 'kills', p.stats.kills, 'losses', p.stats.losses, 'enemy alive', g.s.players[1].alive, 'outcome', g.s.outcome);
    for (const r of RES) expect(p.res[r]).toBeCloseTo(start[r] + p.stats.gathered[r] - p.stats.spent[r], 3);
    expect(p.alive).toBe(true);
    expect(p.age).toBe(2);
    expect(g.s.units.filter((u) => u.owner === 0 && u.type === 'villager').length).toBeGreaterThan(30);
    expect(p.stats.trained).toBeGreaterThan(60);
    expect(p.stats.kills).toBeGreaterThan(0);
  }, 120000);
});
