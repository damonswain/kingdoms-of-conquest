// Battle pace: soldiers at the back of a melee must not stand and wait out the fight.
import { describe, it, expect } from 'vitest';
import { pace } from '../bench/spacing';

describe('battle pace', () => {
  it('melee soldiers near the enemy spend little time standing idle behind their own front rank', () => {
    const r = pace(60, 30);
    console.log(`idle near the enemy: melee ${(r.melee * 100).toFixed(1)}%, all ${(r.all * 100).toFixed(1)}%, alive at 15 s ${r.alive15}`);
    expect(r.melee).toBeLessThan(0.2);
  }, 60000);
});
