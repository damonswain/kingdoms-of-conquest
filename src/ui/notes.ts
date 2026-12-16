// Grouping of on-screen messages: in a battle, a run of "X, a veteran …, has fallen" or of
// promotions becomes one line ("5 veterans have fallen — the most senior: …") that keeps
// counting while it is on screen. Gold-rank deaths and promotions to Gold always stand alone.
// Every message still goes into the message log individually (hud.ts). No DOM here.
import { RANK_NAMES } from '../config/veterans';

export interface NoteIn {
  msg: string;
  kind: string;
  x?: number;
  y?: number;
  /** Messages with the same group may be merged: 'fallen' or 'promo'. */
  group?: string;
  /** The unit's rank (for 'promo', the rank it was promoted to). */
  rank?: number;
  /** How to name the unit in a merged line, e.g. "Aldric (Swordsman)". */
  who?: string;
}
export interface NoteOut { id: number; merged: boolean; count: number; text: string; kind: string; x?: number; y?: number }

/** A merged line stays open for more of its kind this long after the last one (ms). */
export const GROUP_WINDOW = 5000;

interface Open { id: number; count: number; best: NoteIn; last: number }

export class NoteGroups {
  private next = 1;
  private open = new Map<string, Open>();

  /** Decide how a message is shown: as a new line, or merged into the open line of its group. */
  add(n: NoteIn, now: number): NoteOut {
    const key = n.group && (n.rank ?? 0) < 3 ? n.group : '';
    if (!key) return { id: this.next++, merged: false, count: 1, text: n.msg, kind: n.kind, x: n.x, y: n.y };
    const o = this.open.get(key);
    if (!o || now - o.last > GROUP_WINDOW) {
      const id = this.next++;
      this.open.set(key, { id, count: 1, best: n, last: now });
      return { id, merged: false, count: 1, text: n.msg, kind: n.kind, x: n.x, y: n.y };
    }
    o.count++; o.last = now;
    // the most senior is named (and is where a click on the line jumps to); the first of equals stays
    if ((n.rank ?? 0) > (o.best.rank ?? 0)) o.best = n;
    return { id: o.id, merged: true, count: o.count, text: groupText(key, o.count, o.best), kind: o.best.kind, x: o.best.x, y: o.best.y };
  }

  /** The line of an open group has left the screen: the next message of that kind starts afresh. */
  close(id: number) { for (const [k, o] of this.open) if (o.id === id) this.open.delete(k); }
  clear() { this.open.clear(); }
}

export function groupText(group: string, count: number, best: NoteIn): string {
  const who = best.who ?? '';
  const rank = RANK_NAMES[best.rank ?? 0] ?? '';
  if (group === 'fallen') return `${count} veterans have fallen — the most senior: ${who}${rank ? `, ${rank}` : ''}.`;
  if (group === 'promo') return `${count} promotions — the highest: ${who} to ${rank}.`;
  return `${count} messages`;
}
