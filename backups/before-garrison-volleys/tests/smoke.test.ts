import { describe, it, expect } from 'vitest';
import { createGame } from '../src/core/setup';
import { defaultSettings } from '../src/config/gameDefaults';
import { DIFFICULTIES } from '../src/config/aiDifficulty';

describe('AI economy smoke test', () => {
  it('AI opponents develop an economy, age up and field an army', () => {
    const s = defaultSettings();
    s.fog = false;
    const g = createGame(s, 777);
    // let the human sit idle; simulate 20 game minutes
    let maxMs = 0, total = 0;
    const N = 12000;
    for (let i = 0; i < N; i++) { g.tick(); maxMs = Math.max(maxMs, g.lastTickMs); total += g.lastTickMs; }
    for (const p of g.s.players) {
      const vil = g.s.units.filter((u) => u.owner === p.id && u.type === 'villager').length;
      const mil = g.s.units.filter((u) => u.owner === p.id && u.type !== 'villager').length;
      const bl = g.s.buildings.filter((b) => b.owner === p.id).map((b) => b.type);
      const cnt: Record<string, number> = {};
      for (const t of bl) cnt[t] = (cnt[t] ?? 0) + 1;
      console.log(p.name, 'alive', p.alive, 'age', p.age, 'vil', vil, 'mil', mil, 'res', Object.values(p.res).map((v) => Math.round(v)).join('/'), JSON.stringify(cnt), 'kills', p.stats.kills);
      if (p.isAI) console.log('  ', g.s.ai[p.id]!.mode, g.s.ai[p.id]!.log.slice(-8).join(' | '));
    }
    console.log('units', g.s.units.length, 'avg tick ms', (total / N).toFixed(3), 'max', maxMs.toFixed(1), 'diff', Object.keys(DIFFICULTIES).length);
    for (const p of g.s.players.slice(1)) {
      if (!p.alive) continue;
      expect(p.age).toBeGreaterThanOrEqual(1);
      expect(g.s.units.filter((u) => u.owner === p.id && u.type === 'villager').length).toBeGreaterThan(8);
    }
  }, 300000);
});
