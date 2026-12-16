// On-screen messages: a battle's veteran deaths and promotions are grouped into one line each.
import { describe, it, expect } from 'vitest';
import { testGame, field, soldier, src } from './helpers';
import { NoteGroups, GROUP_WINDOW, type NoteIn } from '../src/ui/notes';
import { killUnit } from '../src/combat/combat';
import { applyRank } from '../src/combat/veterans';

const fallen = (name: string, rank: number, x = 10): NoteIn => ({ msg: `${name}, a veteran Swordsman, has fallen.`, kind: 'bad', x, y: 20, group: 'fallen', rank, who: `${name} (Swordsman)` });

describe('message grouping', () => {
  it('merges a run of veteran deaths into one line naming the most senior', () => {
    const n = new NoteGroups();
    const a = n.add(fallen('Alda', 1, 1), 0);
    expect(a.merged).toBe(false);
    expect(a.text).toContain('Alda');
    n.add(fallen('Brun', 2, 2), 500);
    n.add(fallen('Cade', 1, 3), 900);
    n.add(fallen('Dov', 2, 4), 1200);
    const e = n.add(fallen('Eli', 1, 5), 1500);
    expect(e.merged).toBe(true);
    expect(e.id).toBe(a.id);
    expect(e.text).toBe('5 veterans have fallen — the most senior: Brun (Swordsman), Silver.');
    // clicking the line jumps to where the most senior fell
    expect(e.x).toBe(2);
  });
  it('keeps Gold deaths individual and starts a new line after a pause', () => {
    const n = new NoteGroups();
    const a = n.add(fallen('Alda', 1), 0);
    const gold = n.add(fallen('Gorm', 3), 100);
    expect(gold.merged).toBe(false);
    expect(gold.text).toContain('Gorm');
    expect(n.add(fallen('Brun', 1), 200).id).toBe(a.id);
    expect(n.add(fallen('Cade', 1), 200 + GROUP_WINDOW + 1).merged).toBe(false);
  });
  it('counts promotions separately from deaths, and ungrouped messages stand alone', () => {
    const n = new NoteGroups();
    n.add(fallen('Alda', 1), 0);
    const p1 = n.add({ msg: 'Brun (Archer) has been promoted to Bronze!', kind: 'promo', group: 'promo', rank: 1, who: 'Brun (Archer)' }, 10);
    expect(p1.merged).toBe(false);
    n.add({ msg: 'Cade (Archer) has been promoted to Silver!', kind: 'promo', group: 'promo', rank: 2, who: 'Cade (Archer)' }, 20);
    const p3 = n.add({ msg: 'Dov (Knight) has been promoted to Bronze!', kind: 'promo', group: 'promo', rank: 1, who: 'Dov (Knight)' }, 30);
    expect(p3.text).toBe('3 promotions — the highest: Cade (Archer) to Silver.');
    expect(n.add({ msg: 'Game saved.', kind: 'info' }, 40).merged).toBe(false);
    expect(n.add({ msg: 'Game saved.', kind: 'info' }, 50).merged).toBe(false);
  });
  it('the simulation tags veteran deaths and promotions so the HUD can group them', () => {
    const g = testGame();
    const f = field(g);
    const vet = soldier(g, 'swordsman', 0, f.x, f.y);
    applyRank(g, vet, 2, true);
    const foe = soldier(g, 'swordsman', 1, f.x + 1, f.y);
    killUnit(g, vet, src(foe));
    const notes = g.events.filter((e) => e.t === 'note') as Extract<(typeof g.events)[number], { t: 'note' }>[];
    expect(notes.find((e) => e.group === 'promo')?.rank).toBe(2);
    const d = notes.find((e) => e.group === 'fallen');
    expect(d?.rank).toBe(2);
    expect(d?.who).toContain(vet.name);
  });
});
