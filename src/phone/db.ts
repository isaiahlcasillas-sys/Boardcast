import type { CardDef } from '../game/types.ts';
import type { Cache } from '../game/scryfall.ts';

/** Two IndexedDB stores: the private session, and cached Scryfall card data. */
let open: Promise<IDBDatabase> | null = null;

function database(): Promise<IDBDatabase> {
  open ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('boardcast', 1);
    req.onupgradeneeded = () => { req.result.createObjectStore('session'); req.result.createObjectStore('cards'); };
    req.onsuccess = () => {
      req.result.onclose = () => { open = null; };
      req.result.onversionchange = () => { req.result.close(); open = null; };
      resolve(req.result);
    };
    req.onerror = () => reject(req.error);
  }).catch((e) => { open = null; throw e; });
  return open;
}

async function run<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      const db = await database();
      return await new Promise<T>((resolve, reject) => {
        const tx = db.transaction(store, mode);
        const req = fn(tx.objectStore(store));
        tx.oncomplete = () => resolve(req.result);
        tx.onerror = tx.onabort = () => reject(tx.error);
      });
    } catch (e) {
      // iOS can drop the database connection while Safari is in the background. Reopen once.
      open = null;
      if (attempt > 0) throw e;
    }
  }
}

export const loadSession = (key: string) => run<unknown>('session', 'readonly', (s) => s.get(key));
export const saveSession = (key: string, value: unknown) => run('session', 'readwrite', (s) => s.put(value, key));

const WEEK = 7 * 24 * 60 * 60 * 1000;
export const cardCache: Cache = {
  async get(key) {
    const hit = (await run('cards', 'readonly', (s) => s.get(key))) as { at: number; def: CardDef } | undefined;
    return hit && Date.now() - hit.at < WEEK ? hit.def : undefined;
  },
  async set(key, def) { await run('cards', 'readwrite', (s) => s.put({ at: Date.now(), def }, key)); },
};
