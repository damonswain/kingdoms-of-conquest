// IndexedDB persistence with multiple named slots, plus export / import as files.
import type { Game } from '../core/game';
import { serialize, deserialize, metaOf, type SaveMeta } from './serialize';

const DB = 'kingdoms-of-conquest', STORE = 'saves';

function open(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore(STORE, { keyPath: 'name' }); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return open().then((db) => new Promise<T>((res, rej) => {
    const t = db.transaction(STORE, mode);
    const rq = fn(t.objectStore(STORE));
    t.oncomplete = () => { db.close(); res(rq.result); };
    t.onerror = () => { db.close(); rej(t.error); };
  }));
}

export async function saveGame(g: Game, name: string): Promise<void> {
  await tx('readwrite', (s) => s.put({ name, meta: metaOf(g, name), data: serialize(g) }));
}
export async function listSaves(): Promise<SaveMeta[]> {
  const all = await tx<{ name: string; meta: SaveMeta }[]>('readonly', (s) => s.getAll());
  return all.map((r) => r.meta).sort((a, b) => b.savedAt - a.savedAt);
}
export async function loadGame(name: string): Promise<Game> {
  const r = await tx<{ data: string } | undefined>('readonly', (s) => s.get(name));
  if (!r) throw new Error('Save not found.');
  return deserialize(r.data);
}
export async function deleteSave(name: string): Promise<void> { await tx('readwrite', (s) => s.delete(name)); }

export function exportSave(g: Game, name: string) {
  const blob = new Blob([serialize(g)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${name.replace(/[^\w-]+/g, '_') || 'kingdoms'}.koc.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

export function importSave(file: File): Promise<Game> {
  return file.text().then((t) => deserialize(t));
}
