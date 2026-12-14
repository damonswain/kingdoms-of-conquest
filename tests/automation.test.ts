import { describe, it, expect } from 'vitest';
import { testGame, run, field, soldier, fortNear, src } from './helpers';
import type { Game } from '../src/core/game';
import { RES, type Unit } from '../src/core/types';
import { UNITS } from '../src/config/units';
import { defaultAuto, normalizeAuto, exportPreset, importPreset, applyArmyPreset, AUTO_CATS } from '../src/automation/state';
import { claim, rotateReservations, spendable, reservedAbove } from '../src/automation/budget';
import { setSystem, assignUnits, pauseAll, disableAll, startCampaign, retargetCampaign, pauseCampaign, resumeUnits, unitMode } from '../src/automation/index';
import { wantedArmy, armyCounts, resolveType } from '../src/automation/production';
import { techKind } from '../src/automation/research';
import { give, orderStop, orderMove, train, setRepeat, trainSpread, placeBuilding } from '../src/core/commands';
import { gatherOrderFor, findTreeNear } from '../src/resources/gathering';
import { removeNode } from '../src/entities/factory';
import { damageUnit, killUnit, acquire } from '../src/combat/combat';
import { setDiplo } from '../src/diplomacy/diplomacy';
import { unitStats } from '../src/entities/stats';
import { enterGarrison } from '../src/healing/garrison';
import { applyTech } from '../src/systems/buildings';
import { serialize, deserialize } from '../src/save/serialize';
import { TECHS } from '../src/config/technologies';

const vils = (g: Game) => g.s.units.filter((u) => u.owner === 0 && u.type === 'villager' && !u.dead);
const mine = (g: Game, type: string) => g.s.units.filter((u) => u.owner === 0 && u.type === type && !u.dead);
const rich = (g: Game, n = 5000) => { for (const r of RES) g.human.res[r] = n; };
/** Stock = starting stock + gathered - spent. Automation may never break this. */
function ledgerHolds(g: Game, start: Record<string, number>) {
  const p = g.human;
  for (const r of RES) expect(p.res[r]).toBeCloseTo(start[r] + p.stats.gathered[r] - p.stats.spent[r], 4);
}
function threeWay() {
  return testGame((s) => { s.players.push({ ...s.players[1], civ: 'vikings', color: '#2e9e4f' }); });
}

describe('shared resource manager', () => {
  it('lets a category spend only what higher-ranked categories are not waiting for', () => {
    const A = defaultAuto();
    const res = { food: 300, wood: 300, gold: 0, stone: 0 };
    // villagers outrank military by default
    expect(A.priorities.indexOf('villagers')).toBeLessThan(A.priorities.indexOf('military'));
    expect(claim(A, res, 'military', { food: 100 })).toBe(true);
    // the age advisor cannot afford its purchase and reserves it
    expect(claim(A, res, 'age', { food: 500, gold: 100 })).toBe(false);
    expect(reservedAbove(A, 'military').food).toBe(500);
    expect(claim(A, res, 'military', { food: 60 })).toBe(false);
    // ...but categories ranked above the age advisor are unaffected
    expect(claim(A, res, 'villagers', { food: 50 })).toBe(true);
    // wood was never reserved
    expect(claim(A, res, 'military', { wood: 175 })).toBe(true);
  });
  it('keeps reservations in force for one cycle and then forgets them', () => {
    const A = defaultAuto();
    const res = { food: 100, wood: 0, gold: 0, stone: 0 };
    claim(A, res, 'economy', { food: 400 });
    rotateReservations(A);
    expect(claim(A, res, 'research', { food: 50 }, undefined, false)).toBe(false);
    rotateReservations(A);
    expect(claim(A, res, 'research', { food: 50 }, undefined, false)).toBe(true);
  });
  it('respects each system\'s minimum reserve', () => {
    const A = defaultAuto();
    const res = { food: 250, wood: 0, gold: 0, stone: 0 };
    expect(spendable(A, res, 'military', { food: 200 }).food).toBe(50);
    expect(claim(A, res, 'military', { food: 60 }, { food: 200 }, false)).toBe(false);
    expect(claim(A, res, 'military', { food: 50 }, { food: 200 }, false)).toBe(true);
  });
  it('honours a re-ranked priority list', () => {
    const A = defaultAuto();
    A.priorities = ['military', ...AUTO_CATS.filter((c) => c !== 'military')];
    const res = { food: 100, wood: 0, gold: 0, stone: 0 };
    claim(A, res, 'military', { food: 300 });
    expect(claim(A, res, 'villagers', { food: 50 })).toBe(false);
  });
});

describe('economy automation', () => {
  it('is off in a new game and does nothing until enabled', () => {
    const g = testGame();
    expect(g.s.auto.eco.on || g.s.auto.army.on || g.s.auto.campaign.on || g.s.auto.defense.on || g.s.auto.research.on || g.s.auto.age.on).toBe(false);
    run(g, 20);
    expect(vils(g).every((v) => !v.order)).toBe(true);
    expect(vils(g).length).toBe(5);
  });
  it('trains villagers to the target, puts everyone to work and never invents resources', () => {
    const g = testGame();
    const start = { ...g.human.res };
    g.s.auto.eco.vilTarget = 12;
    setSystem(g, 'eco', true);
    run(g, 300);
    expect(vils(g).length).toBe(12);
    expect(vils(g).filter((v) => !v.order).length).toBeLessThanOrEqual(1);
    expect(g.human.stats.gathered.food).toBeGreaterThan(100);
    expect(g.human.stats.gathered.wood).toBeGreaterThan(100);
    ledgerHolds(g, start);
    expect(g.s.units.filter((u) => u.owner === 0).length).toBe(6 + g.human.stats.trained);
    expect(g.s.auto.status.eco.text).not.toBe('Off');
  });
  it('the villager maximum is an advisor limit, not a population cap', () => {
    const g = testGame();
    g.s.auto.eco.vilTarget = 50; g.s.auto.eco.vilMax = 7;
    setSystem(g, 'eco', true);
    rich(g);
    run(g, 200);
    expect(vils(g).length).toBe(7);
    const tc = g.s.buildings.find((b) => b.owner === 0 && b.type === 'townCenter')!;
    expect(train(g, tc, 'villager')).toBe('');
  });
  it('follows a custom allocation', () => {
    const g = testGame();
    const f = field(g);
    for (let i = 0; i < 35; i++) soldier(g, 'villager', 0, f.x + (i % 7), f.y + ((i / 7) | 0));
    rich(g, 800);
    const E = g.s.auto.eco;
    E.preset = 'custom'; E.alloc = { food: 40, wood: 30, gold: 20, stone: 10 }; E.trainVillagers = false; E.reserve = { food: 0, wood: 0, gold: 0, stone: 0 };
    setSystem(g, 'eco', true);
    run(g, 240);
    const n: Record<string, number> = { food: 0, wood: 0, gold: 0, stone: 0 };
    for (const v of vils(g)) if (v.order?.t === 'gather') n[v.order.kind]++; else if (v.order?.t === 'hunt') n.food++;
    const total = n.food + n.wood + n.gold + n.stone;
    expect(total).toBeGreaterThanOrEqual(34);
    expect(n.food / total).toBeGreaterThan(0.3); expect(n.food / total).toBeLessThan(0.5);
    expect(n.wood / total).toBeGreaterThan(0.2); expect(n.wood / total).toBeLessThan(0.4);
    expect(n.gold / total).toBeGreaterThan(0.1); expect(n.gold / total).toBeLessThan(0.3);
    expect(n.stone / total).toBeGreaterThan(0.03); expect(n.stone / total).toBeLessThan(0.2);
  });
  it('keeps villagers gathering when their deposit runs out', () => {
    const g = testGame();
    g.s.auto.eco.preset = 'gold'; g.s.auto.eco.trainVillagers = false;
    setSystem(g, 'eco', true);
    run(g, 60);
    const miners = vils(g).filter((v) => v.order?.t === 'gather' && v.order.kind === 'gold');
    expect(miners.length).toBeGreaterThan(0);
    // every deposit they are working vanishes
    for (const v of miners) { const n = g.nodes.get((v.order as { node: number }).node); if (n) removeNode(g, n); }
    run(g, 40);
    expect(vils(g).filter((v) => !v.order).length).toBe(0);
    expect(vils(g).some((v) => v.order?.t === 'gather' && v.order.kind === 'gold')).toBe(true);
  });
  it('builds farms and drop-off camps only when allowed', () => {
    const off = testGame();
    off.s.auto.eco.autoBuild = false; off.s.auto.eco.vilTarget = 14;
    setSystem(off, 'eco', true); rich(off, 1500);
    run(off, 300);
    expect(off.s.buildings.filter((b) => b.owner === 0).length).toBe(1);
    const on = testGame();
    on.s.auto.eco.vilTarget = 14;
    setSystem(on, 'eco', true); rich(on, 1500);
    run(on, 300);
    expect(on.s.buildings.filter((b) => b.owner === 0).length).toBeGreaterThan(1);
  });
});

describe('manual control always wins', () => {
  it('a manual order overrides automation until the task ends', () => {
    const g = testGame();
    g.s.auto.eco.trainVillagers = false;
    setSystem(g, 'eco', true);
    run(g, 30);
    const v = vils(g)[0];
    expect(unitMode(g, v)).toBe('auto');
    const far = field(g, 14, 14);
    orderMove(g, [v.id], far.x, far.y);
    expect(v.ovr).toBe(true);
    expect(unitMode(g, v)).toBe('override');
    run(g, 2);
    expect(v.order?.t).toBe('move'); // advisors left it alone
    run(g, 60);
    // arrived: handed back and put to work again
    expect(v.ovr).toBeFalsy();
    expect(v.order?.t === 'gather' || v.order?.t === 'hunt' || v.order?.t === 'build').toBe(true);
  });
  it('a manually chosen job is kept while it lasts', () => {
    const g = testGame();
    g.s.auto.eco.trainVillagers = false; g.s.auto.eco.preset = 'food';
    setSystem(g, 'eco', true);
    run(g, 20);
    const v = vils(g)[0];
    const t = findTreeNear(g, v.x, v.y, 40)!;
    give(g, v, gatherOrderFor(g, { tree: t })!);
    run(g, 120);
    expect(v.order?.t).toBe('gather');
    expect((v.order as { kind: string }).kind).toBe('wood');
    expect(v.ovr).toBe(true);
  });
  it('units set to manual are never touched', () => {
    const g = testGame();
    const [a, b] = vils(g);
    assignUnits(g, [a.id], 'manual');
    setSystem(g, 'eco', true);
    run(g, 60);
    expect(unitMode(g, a)).toBe('manual');
    expect(a.order).toBeNull();
    expect(b.order).not.toBeNull();
    // handing it back
    assignUnits(g, [a.id], 'auto');
    run(g, 5);
    expect(a.order).not.toBeNull();
  });
  it('can require an explicit hand-back instead', () => {
    const g = testGame();
    g.s.auto.resumeAfterManual = false; g.s.auto.eco.trainVillagers = false;
    setSystem(g, 'eco', true);
    run(g, 10);
    const v = vils(g)[0];
    orderStop(g, [v.id]);
    run(g, 20);
    expect(v.ovr).toBe(true); expect(v.order).toBeNull();
    resumeUnits(g, [v.id]);
    run(g, 3);
    expect(v.order).not.toBeNull();
  });
  it('only assigned villagers are managed when "manage all" is off', () => {
    const g = testGame();
    g.s.auto.eco.manageAll = false; g.s.auto.eco.trainVillagers = false;
    const [a, b] = vils(g);
    assignUnits(g, [a.id], 'eco');
    setSystem(g, 'eco', true);
    run(g, 20);
    expect(a.order).not.toBeNull();
    expect(b.order).toBeNull();
  });
  it('pausing and disabling take effect at once', () => {
    const g = testGame();
    g.s.auto.eco.vilTarget = 30;
    setSystem(g, 'eco', true);
    run(g, 30);
    pauseAll(g, true);
    const tc = g.s.buildings.find((b) => b.owner === 0 && b.type === 'townCenter')!;
    const food = g.human.stats.spent.food;
    run(g, 120);
    expect(g.human.stats.spent.food).toBe(food); // nothing bought while paused
    expect(tc.queue.length).toBe(0);
    expect(g.s.auto.status.eco.text).toBe('Paused');
    pauseAll(g, false);
    run(g, 10);
    expect(g.human.stats.spent.food).toBeGreaterThan(food);
    disableAll(g);
    expect(g.s.auto.eco.on).toBe(false);
    const spent = g.human.stats.spent.food;
    run(g, 60);
    expect(g.human.stats.spent.food).toBe(spent);
  });
});

describe('army production', () => {
  function barracksGame() {
    const g = testGame();
    fortNear(g, 'barracks', 0, 8, 10);
    rich(g, 3000);
    return g;
  }
  it('trains to the requested numbers and replaces the fallen, but not the wounded or garrisoned', () => {
    const g = barracksGame();
    const M = g.s.auto.army;
    M.mode = 'target'; M.targets = { militia: 6 }; M.maxQueue = 3;
    setSystem(g, 'army', true);
    run(g, 200);
    expect(mine(g, 'militia').length).toBe(6);
    run(g, 60);
    expect(mine(g, 'militia').length).toBe(6);
    // wounded and garrisoned soldiers still count
    const [a, b, c] = mine(g, 'militia');
    a.hp = 3;
    enterGarrison(g, b, g.s.buildings.find((x) => x.type === 'townCenter' && x.owner === 0)!);
    run(g, 60);
    expect(mine(g, 'militia').length).toBe(6);
    // a death is replaced
    killUnit(g, c, null);
    run(g, 60);
    expect(mine(g, 'militia').length).toBe(6);
    expect(g.s.auto.status.army.text).toMatch(/Maintaining 6/);
  });
  it('does not replace losses when replacement is switched off', () => {
    const g = barracksGame();
    const M = g.s.auto.army;
    M.targets = { militia: 3 }; M.replace = false;
    setSystem(g, 'army', true);
    run(g, 120);
    expect(mine(g, 'militia').length).toBe(3);
    killUnit(g, mine(g, 'militia')[0], null);
    run(g, 90);
    expect(mine(g, 'militia').length).toBe(2);
  });
  it('percentage mode keeps a total army in proportion', () => {
    const g = barracksGame();
    g.human.age = 1;
    fortNear(g, 'archeryRange', 0, -8, 12);
    const M = g.s.auto.army;
    M.mode = 'percent'; M.total = 10; M.shares = { spearman: 60, archer: 40 }; M.maxQueue = 6;
    setSystem(g, 'army', true);
    run(g, 320);
    expect(mine(g, 'spearman').length).toBe(6);
    expect(mine(g, 'archer').length).toBe(4);
  });
  it('continuous mode keeps producing', () => {
    const g = barracksGame();
    const M = g.s.auto.army;
    M.mode = 'continuous'; M.shares = { militia: 1 };
    setSystem(g, 'army', true);
    run(g, 150);
    const n = mine(g, 'militia').length;
    expect(n).toBeGreaterThan(4);
    run(g, 100);
    expect(mine(g, 'militia').length).toBeGreaterThan(n);
  });
  it('follows unit-line upgrades instead of training obsolete units', () => {
    const g = barracksGame();
    g.human.age = 1;
    expect(resolveType(g.human, 'militia')).toBe('militia');
    applyTech(g, 0, 'upSwordsman');
    expect(resolveType(g.human, 'militia')).toBe('swordsman');
    g.s.auto.army.targets = { militia: 2 };
    expect([...wantedArmy(g.s.auto.army, g.human)]).toEqual([['swordsman', 2]]);
    setSystem(g, 'army', true);
    run(g, 80);
    expect(mine(g, 'swordsman').length).toBe(2);
    expect(armyCounts(g, 0).get('swordsman')).toBe(2);
  });
  it('builds missing military buildings only with permission', () => {
    const g = testGame(); rich(g, 3000);
    g.s.auto.eco.trainVillagers = false;
    setSystem(g, 'eco', true);
    g.s.auto.army.targets = { militia: 2 };
    setSystem(g, 'army', true);
    run(g, 60);
    expect(g.s.buildings.some((b) => b.type === 'barracks')).toBe(false);
    expect(g.s.auto.status.army.text).toMatch(/Barracks/);
    g.s.auto.army.autoBuildings = true;
    run(g, 200);
    expect(g.s.buildings.some((b) => b.owner === 0 && b.type === 'barracks' && b.progress >= 1)).toBe(true);
    expect(mine(g, 'militia').length).toBe(2);
  });
  it('respects its minimum reserve and never spends what the age advisor is saving', () => {
    const g = barracksGame();
    const p = g.human;
    const M = g.s.auto.army;
    M.targets = { militia: 20 }; M.reserve = { food: 0, wood: 0, gold: 0, stone: 0 };
    // not enough for the Feudal Age (500 food, 100 gold): the age advisor reserves it
    p.res = { food: 450, wood: 0, gold: 400, stone: 0 };
    setSystem(g, 'age', true);
    setSystem(g, 'army', true);
    run(g, 30);
    expect(mine(g, 'militia').length + g.s.buildings.reduce((n, b) => n + b.queue.length, 0)).toBe(0);
    expect(p.res.food).toBe(450);
    expect(g.s.auto.status.age.text).toMatch(/Saving/);
    // once the age is bought the army gets its turn
    p.res.food = 700;
    run(g, 20);
    expect(g.s.buildings.some((b) => b.queue.some((q) => q.kind === 'age'))).toBe(true);
    run(g, 40);
    expect(mine(g, 'militia').length + g.s.buildings.reduce((n, b) => n + b.queue.filter((q) => q.kind === 'unit').length, 0)).toBeGreaterThan(0);
    // its own floor
    const g2 = barracksGame();
    g2.s.auto.army.targets = { militia: 20 }; g2.s.auto.army.reserve = { food: 2990, wood: 0, gold: 0, stone: 0 };
    setSystem(g2, 'army', true);
    run(g2, 40);
    expect(g2.human.res.food).toBe(3000);
  });
  it('army presets turn into targets', () => {
    const A = defaultAuto();
    applyArmyPreset(A.army, 'archers', 100);
    expect(A.army.targets.archer).toBe(60);
    expect(Object.values(A.army.targets).reduce((a, b) => a + b, 0)).toBe(100);
  });
});

describe('research and age advancement', () => {
  it('advances through the ages when permitted and never beyond the Castle Age', () => {
    const g = testGame(); rich(g, 9000);
    setSystem(g, 'age', true);
    run(g, 260);
    expect(g.human.age).toBe(2);
    expect(g.s.auto.status.age.text).toMatch(/Castle Age reached/);
    const spent = g.human.stats.spent.food;
    run(g, 60);
    expect(g.human.stats.spent.food).toBe(spent);
  });
  it('stops at the Feudal Age when the Castle Age is not permitted', () => {
    const g = testGame(); rich(g, 9000);
    g.s.auto.age.castle = false;
    setSystem(g, 'age', true);
    run(g, 260);
    expect(g.human.age).toBe(1);
  });
  it('researches only the permitted kinds', () => {
    const g = testGame(); rich(g, 9000);
    g.human.age = 1;
    fortNear(g, 'blacksmith', 0, 8, 10); fortNear(g, 'lumberCamp', 0, -8, 12);
    const R = g.s.auto.research;
    R.eco = true; R.military = false; R.defensive = false;
    setSystem(g, 'research', true);
    run(g, 200);
    const done = Object.keys(g.human.techs);
    expect(done.length).toBeGreaterThan(0);
    expect(done.every((id) => techKind(id) === 'eco')).toBe(true);
    expect(done).toContain('wood1');
    // unit-line upgrades need the army advisor's explicit permission
    fortNear(g, 'barracks', 0, 8, 16);
    R.military = true;
    run(g, 200);
    expect(g.human.techs.infAtk1).toBe(true);
    expect(g.human.techs.upSwordsman).toBeFalsy();
    expect(Object.keys(TECHS).filter((id) => techKind(id) === 'military').length).toBeGreaterThan(10);
  });
});

describe('military campaigns', () => {
  function campaignGame(n = 8) {
    const g = threeWay();
    const f = field(g);
    const army: Unit[] = [];
    for (let i = 0; i < n; i++) army.push(soldier(g, 'knight', 0, f.x + (i % 4), f.y + ((i / 4) | 0)));
    assignUnits(g, army.map((u) => u.id), 'army');
    const C = g.s.auto.campaign;
    C.target = 1; C.minSize = n;
    return { g, army, C };
  }
  it('needs an enemy to start', () => {
    const { g, C } = campaignGame();
    C.target = -1;
    expect(startCampaign(g)).not.toBe('');
    C.target = 1;
    setDiplo(g, 0, 1, 'neutral');
    expect(startCampaign(g)).toMatch(/not at war/);
    expect(C.on).toBe(false);
  });
  it('assembles, then marches on the chosen enemy only', () => {
    const { g, army, C } = campaignGame();
    const t1 = g.s.players[1], t2 = g.s.players[2];
    const d0 = Math.hypot(army[0].x - t1.startX, army[0].y - t1.startY);
    expect(startCampaign(g)).toBe('');
    run(g, 60);
    expect(['march', 'attack']).toContain(C.phase);
    expect(army.every((u) => u.job === 'front')).toBe(true);
    const d1 = Math.hypot(army[0].x - t1.startX, army[0].y - t1.startY);
    expect(d1).toBeLessThan(d0 - 20);
    // nobody was ever ordered against the unauthorised enemy
    for (const u of army) {
      const o = u.order;
      if (o?.t === 'attack') { const tgt = g.units.get(o.id) ?? g.buildings.get(o.id); expect(tgt?.owner).toBe(1); }
      if (o?.t === 'amove') expect(Math.hypot(o.gx - t2.startX, o.gy - t2.startY)).toBeGreaterThan(30);
    }
    expect(g.s.auto.status.campaign.text).toMatch(/March|Attack/);
  });
  it('campaign soldiers do not pick fights with unauthorised civilizations', () => {
    const { g, army } = campaignGame(2);
    startCampaign(g);
    const u = army[0];
    u.job = 'front';
    const bystander = soldier(g, 'militia', 2, u.x + 2, u.y); bystander.stance = 'passive';
    g.rebuildGrid();
    expect(acquire(g, u, 8)).toBe(0);
    const foe = soldier(g, 'militia', 1, u.x - 2, u.y); foe.stance = 'passive';
    g.rebuildGrid();
    expect(acquire(g, u, 8)).toBe(foe.id);
    // a soldier who is not on the campaign behaves normally
    const free = soldier(g, 'knight', 0, u.x + 4, u.y);
    g.rebuildGrid();
    expect(acquire(g, free, 8)).not.toBe(0);
  });
  it('halts at once when the target stops being an enemy', () => {
    const { g, army, C } = campaignGame();
    startCampaign(g);
    run(g, 40);
    expect(C.phase).not.toBe('assemble');
    setDiplo(g, 0, 1, 'neutral');
    run(g, 2);
    expect(C.paused).toBe(true);
    expect(g.s.auto.status.campaign.text).toMatch(/Halted/);
    expect(army.every((u) => u.job !== 'front')).toBe(true);
    expect(army.every((u) => u.order?.t !== 'attack' && u.order?.t !== 'amove')).toBe(true);
    expect(pauseCampaign(g, false)).toMatch(/not at war/);
    // the same goes for a new alliance
    setDiplo(g, 0, 1, 'war'); expect(pauseCampaign(g, false)).toBe('');
    run(g, 20);
    setDiplo(g, 0, 1, 'ally');
    run(g, 2);
    expect(C.paused).toBe(true);
  });
  it('can be retargeted, but only at an enemy', () => {
    const { g, C } = campaignGame();
    startCampaign(g);
    run(g, 30);
    expect(retargetCampaign(g, 2)).toBe('');
    expect(C.target).toBe(2);
    setDiplo(g, 0, 1, 'ally');
    expect(retargetCampaign(g, 1)).toMatch(/not at war/);
    expect(C.target).toBe(2);
  });
  it('waits for the minimum army size', () => {
    const { g, C } = campaignGame(4);
    C.minSize = 10;
    startCampaign(g);
    run(g, 60);
    expect(C.phase).toBe('assemble');
    expect(g.s.auto.status.campaign.objective).toMatch(/4\/10/);
  });
  it('ends when the enemy is defeated', async () => {
    const { g, C } = campaignGame();
    startCampaign(g);
    run(g, 10);
    const { eliminate } = await import('../src/systems/victory');
    eliminate(g, g.s.players[1]);
    run(g, 2);
    expect(C.on).toBe(false);
    expect(g.s.auto.status.campaign.text).toBe('Off');
  });
  it('manual orders override the campaign', () => {
    const { g, army } = campaignGame();
    startCampaign(g);
    run(g, 40);
    const u = army[0];
    const back = field(g);
    orderMove(g, [u.id], back.x, back.y);
    expect(u.ovr).toBe(true);
    run(g, 5);
    expect(u.order?.t).toBe('move');
    expect(Math.hypot((u.order as { gx: number }).gx - back.x, (u.order as { gy: number }).gy - back.y)).toBeLessThan(1);
  });
});

describe('veteran protection', () => {
  it('pulls wounded veterans out, heals them in a stronghold and returns them to the army', () => {
    const g = testGame();
    const f = field(g);
    const castle = fortNear(g, 'castle', 0, 0, 20);
    const gold = soldier(g, 'swordsman', 0, f.x, f.y, 100), std = soldier(g, 'swordsman', 0, f.x + 1, f.y);
    assignUnits(g, [gold.id, std.id], 'army');
    const C = g.s.auto.campaign;
    expect(C.vetThresholds).toEqual([0.15, 0.25, 0.35, 0.45]);
    C.target = 1; C.minSize = 50; // stays assembling
    startCampaign(g);
    gold.hp = unitStats(g, gold).maxHp * 0.4; // below the Gold threshold of 45%
    std.hp = unitStats(g, std).maxHp * 0.4; // above the Standard threshold of 15%
    run(g, 3);
    expect(gold.job).toBe('heal'); expect(gold.retreating).toBe(true);
    expect(std.job).not.toBe('heal');
    run(g, 30);
    // the nearest stronghold with room (here the Town Center; the castle is further away)
    expect([castle.id, g.s.buildings.find((b) => b.type === 'townCenter' && b.owner === 0)!.id]).toContain(gold.inside);
    run(g, 90);
    // healed, released and back under the campaign's orders
    expect(gold.inside).toBe(0);
    expect(gold.hp).toBeGreaterThan(unitStats(g, gold).maxHp * 0.97);
    expect(gold.job).not.toBe('heal');
    expect(gold.auto).toBe('army');
  });
  it('does nothing when the option is off, and leaves the player\'s own retreat rules alone', () => {
    const g = testGame();
    const f = field(g);
    fortNear(g, 'castle', 0, 0, 20);
    const u = soldier(g, 'swordsman', 0, f.x, f.y, 100);
    assignUnits(g, [u.id], 'army');
    const C = g.s.auto.campaign;
    C.protectVets = false; C.target = 1; C.minSize = 50;
    startCampaign(g);
    u.hp = unitStats(g, u).maxHp * 0.3;
    run(g, 10);
    expect(u.retreating).toBe(false);
    expect(g.human.retreat.enabled).toBe(false);
    expect(g.human.retreat.thresholds).toEqual([0.1, 0.15, 0.2, 0.25]);
  });
});

describe('defense automation', () => {
  it('meets attackers near the Town Center and returns to its posts afterwards', () => {
    const g = testGame();
    const f = field(g, 6, 6);
    const guards = [0, 1, 2, 3].map((i) => soldier(g, 'knight', 0, f.x + i, f.y));
    assignUnits(g, guards.map((u) => u.id), 'def');
    const posts = guards.map((u) => ({ x: u.postX!, y: u.postY! }));
    setSystem(g, 'defense', true);
    run(g, 5);
    expect(guards.every((u) => !u.order)).toBe(true);
    const tc = g.s.buildings.find((b) => b.owner === 0 && b.type === 'townCenter')!;
    const raid = [0, 1].map((i) => soldier(g, 'militia', 1, tc.x - 6 - i, tc.y - 5));
    for (const r of raid) r.stance = 'stand';
    run(g, 3);
    expect(g.s.auto.status.defense.text).toMatch(/Responding to 2 attackers/);
    expect(guards.some((u) => u.job === 'resp')).toBe(true);
    run(g, 60);
    expect(raid.every((r) => r.dead)).toBe(true);
    run(g, 40);
    guards.forEach((u, i) => expect(Math.hypot(u.x - posts[i].x, u.y - posts[i].y)).toBeLessThan(3.5));
    expect(g.s.auto.status.defense.text).toMatch(/Protecting/);
  });
  it('idle unassigned soldiers help only when allowed, and manual ones never do', () => {
    for (const useIdle of [true, false]) {
      const g = testGame();
      const f = field(g, 6, 6);
      const idle = soldier(g, 'knight', 0, f.x, f.y), manual = soldier(g, 'knight', 0, f.x + 1, f.y);
      idle.stance = 'stand'; manual.stance = 'stand';
      assignUnits(g, [manual.id], 'manual');
      g.s.auto.defense.useIdle = useIdle;
      setSystem(g, 'defense', true);
      const tc = g.s.buildings.find((b) => b.owner === 0 && b.type === 'townCenter')!;
      const r = soldier(g, 'militia', 1, tc.x - 7, tc.y - 6); r.stance = 'stand';
      run(g, 4);
      expect(!!idle.order || idle.job === 'resp').toBe(useIdle);
      expect(manual.order).toBeNull();
    }
  });
  it('protects areas the player marks', () => {
    const g = testGame();
    const f = field(g, 6, 6);
    const guard = soldier(g, 'knight', 0, f.x, f.y);
    assignUnits(g, [guard.id], 'def');
    const far = field(g, 34, 6);
    setSystem(g, 'defense', true);
    const r = soldier(g, 'militia', 1, far.x, far.y); r.stance = 'stand';
    run(g, 4);
    expect(guard.order).toBeNull(); // outside every protected zone
    g.s.auto.defense.areas.push({ x: far.x, y: far.y, r: 8 });
    run(g, 4);
    expect(guard.order?.t === 'amove' || guard.target !== 0).toBe(true);
  });
  it('does not build fortifications unless asked', () => {
    const g = testGame(); rich(g, 5000); g.human.age = 2;
    g.s.auto.eco.trainVillagers = false;
    setSystem(g, 'eco', true); setSystem(g, 'defense', true);
    run(g, 120);
    expect(g.s.buildings.filter((b) => b.owner === 0 && ['watchtower', 'palisade', 'gate', 'stoneWall', 'fortress', 'castle'].includes(b.type)).length).toBe(0);
    g.s.auto.defense.build.watchtower = true; g.s.auto.defense.maxTowers = 1;
    run(g, 200);
    expect(g.s.buildings.filter((b) => b.owner === 0 && b.type === 'watchtower').length).toBe(1);
  });
});

describe('production quality of life', () => {
  it('repeat production keeps a building busy at normal cost', () => {
    const g = testGame(); rich(g, 1000);
    const b = fortNear(g, 'barracks', 0, 8, 10);
    expect(train(g, b, 'militia')).toBe('');
    setRepeat(b, true);
    expect(b.repeatId).toBe('militia');
    run(g, 100);
    const n = mine(g, 'militia').length;
    expect(n).toBeGreaterThanOrEqual(4);
    expect(g.human.stats.spent.food).toBe((n + b.queue.length) * UNITS.militia.cost.food!);
    setRepeat(b, false);
    run(g, 60);
    expect(mine(g, 'militia').length).toBe(n + 1 - (b.queue.length ? 0 : 0) || n + 1);
  });
  it('repeat production waits for resources instead of stopping', () => {
    const g = testGame();
    const b = fortNear(g, 'barracks', 0, 8, 10);
    g.human.res = { food: 60, wood: 0, gold: 20, stone: 0 };
    train(g, b, 'militia'); setRepeat(b, true);
    run(g, 40);
    expect(mine(g, 'militia').length).toBe(1);
    g.human.res.food = 60; g.human.res.gold = 20;
    run(g, 40);
    expect(mine(g, 'militia').length).toBe(2);
  });
  it('shared orders are spread over the selected buildings', () => {
    const g = testGame(); rich(g, 3000);
    const bs = [fortNear(g, 'barracks', 0, 8, 10), fortNear(g, 'barracks', 0, -8, 12), fortNear(g, 'barracks', 0, 14, 16)];
    const r = trainSpread(g, bs, 'militia', 7);
    expect(r.n).toBe(7);
    expect(bs.map((b) => b.queue.length).sort()).toEqual([2, 2, 3]);
    expect(trainSpread(g, bs, 'knight', 1).err).not.toBe('');
  });
  it('new units can join the automated army or the defense from the gate', () => {
    const g = testGame(); rich(g, 3000);
    const b = fortNear(g, 'barracks', 0, 8, 10);
    b.rallyMode = 'army';
    train(g, b, 'militia');
    run(g, 30);
    expect(mine(g, 'militia')[0].auto).toBe('army');
    b.rallyMode = 'def'; b.rallyX = b.x + 6; b.rallyY = b.y + 6;
    train(g, b, 'militia');
    run(g, 30);
    const d = mine(g, 'militia')[1];
    expect(d.auto).toBe('def');
    expect(d.postX).toBe(b.x + 6);
  });
});

describe('automation and saved games', () => {
  it('settings, assignments and a running campaign survive save and load', () => {
    const g = threeWay();
    const f = field(g);
    const army = [0, 1, 2, 3].map((i) => soldier(g, 'knight', 0, f.x + i, f.y));
    assignUnits(g, army.map((u) => u.id), 'army');
    const guard = soldier(g, 'spearman', 0, f.x, f.y + 2);
    assignUnits(g, [guard.id], 'def');
    const v = vils(g)[0];
    assignUnits(g, [v.id], 'manual');
    const A = g.s.auto;
    A.eco.preset = 'custom'; A.eco.alloc = { food: 10, wood: 20, gold: 30, stone: 40 }; A.eco.vilTarget = 77;
    A.army.targets = { archer: 50, knight: 30 }; A.army.priority = { knight: 2 };
    A.defense.areas.push({ x: 50, y: 60, r: 9 });
    A.priorities = ['military', ...AUTO_CATS.filter((c) => c !== 'military')];
    A.campaign.target = 2; A.campaign.minSize = 4; A.campaign.strategy = 'siege';
    setSystem(g, 'eco', true); setSystem(g, 'defense', true);
    expect(startCampaign(g)).toBe('');
    run(g, 40);
    expect(A.campaign.phase).not.toBe('assemble');
    const json = serialize(g);
    const g2 = deserialize(json);
    expect(serialize(g2)).toBe(json);
    const B = g2.s.auto;
    expect(B.eco).toEqual(A.eco); expect(B.army).toEqual(A.army); expect(B.campaign).toEqual(A.campaign); expect(B.defense).toEqual(A.defense);
    expect(B.priorities[0]).toBe('military');
    expect(g2.units.get(army[0].id)).toMatchObject({ auto: 'army', job: 'front' });
    expect(g2.units.get(guard.id)).toMatchObject({ auto: 'def', postX: guard.postX });
    expect(g2.units.get(v.id)!.manual).toBe(true);
    // and it carries on
    run(g, 20); run(g2, 20);
    expect(g2.s.auto.campaign.phase).toBe(g.s.auto.campaign.phase);
    expect(g2.units.get(army[0].id)!.x).toBeCloseTo(army[0].x, 6);
  });
  it('saves from before kingdom management load with every advisor off', () => {
    const g = testGame();
    const o = JSON.parse(serialize(g));
    delete o.auto; o.version = 1;
    const g2 = deserialize(JSON.stringify(o));
    expect(g2.s.version).toBe(2);
    expect(g2.s.auto).toEqual(defaultAuto());
    run(g2, 5);
  });
  it('presets can be exported and imported without disturbing a live campaign', () => {
    const A = defaultAuto();
    A.eco.vilTarget = 99; A.army.targets = { knight: 12 }; A.campaign.strategy = 'harass';
    const json = exportPreset(A);
    const B = defaultAuto();
    B.campaign.on = true; B.campaign.target = 3; B.defense.areas.push({ x: 1, y: 2, r: 3 });
    expect(importPreset(B, json)).toBe('');
    expect(B.eco.vilTarget).toBe(99); expect(B.army.targets).toEqual({ knight: 12 }); expect(B.campaign.strategy).toBe('harass');
    expect(B.campaign.on).toBe(true); expect(B.campaign.target).toBe(3); expect(B.defense.areas).toHaveLength(1);
    expect(importPreset(B, '{"x":1}')).not.toBe('');
    expect(importPreset(B, 'nope')).not.toBe('');
    expect(normalizeAuto({ priorities: ['research'] } as never).priorities).toHaveLength(AUTO_CATS.length);
  });
});

describe('automation plays by the rules', () => {
  it('a full kingdom on autopilot never breaks the resource ledger', () => {
    const g = testGame();
    const start = { ...g.human.res };
    const A = g.s.auto;
    A.eco.vilTarget = 25; A.army.autoBuildings = true; A.army.targets = { militia: 6 }; A.eco.autoResearch = true;
    for (const s of ['eco', 'army', 'research', 'age', 'defense'] as const) setSystem(g, s, true);
    run(g, 900);
    ledgerHolds(g, start);
    const p = g.human;
    expect(vils(g).length).toBeGreaterThan(15);
    expect(p.age).toBeGreaterThanOrEqual(1);
    expect(g.s.units.filter((u) => u.owner === 0 && !u.dead).length).toBe(6 + p.stats.trained);
    for (const r of RES) expect(p.res[r]).toBeGreaterThanOrEqual(-1e-6);
    void placeBuilding; void damageUnit; void src;
  });
});
