/**
 * Minimal IndexedDB key/value + object-store helper used by the AELOKIA web
 * backend for library, playlists, history, downloads and the player session.
 */

const DB_NAME = 'aelokia-backend';
const DB_VERSION = 1;

export const STORE = {
  KV: 'kv',               // generic key/value (prefs mirror, misc)
  PLAYLISTS: 'playlists', // saved playlists + liked
  PLAYLOG: 'playlog',     // listening history rows
  SEARCHES: 'searches',   // search history rows
  DOWNLOADS: 'downloads',// download entries
  BLOBS: 'blobs',         // downloaded audio blobs
  SESSION: 'session',     // player session snapshot
} as const;

let dbPromise: Promise<IDBDatabase> | null = null;

export function openDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE.KV)) db.createObjectStore(STORE.KV);
        if (!db.objectStoreNames.contains(STORE.PLAYLISTS)) {
          db.createObjectStore(STORE.PLAYLISTS, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE.PLAYLOG)) {
          db.createObjectStore(STORE.PLAYLOG, { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains(STORE.SEARCHES)) {
          db.createObjectStore(STORE.SEARCHES, { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains(STORE.DOWNLOADS)) {
          db.createObjectStore(STORE.DOWNLOADS, { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains(STORE.BLOBS)) {
          db.createObjectStore(STORE.BLOBS);
        }
        if (!db.objectStoreNames.contains(STORE.SESSION)) {
          db.createObjectStore(STORE.SESSION);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

export async function idbGet<T>(store: string, key: IDBValidKey): Promise<T | undefined> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readonly');
    const req = tx.objectStore(store).get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error);
  });
}

export async function idbPut(store: string, value: unknown, key?: IDBValidKey): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    const os = tx.objectStore(store);
    const req = key === undefined ? os.put(value as any) : os.put(value as any, key);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

export async function idbDelete(store: string, key: IDBValidKey): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    const req = tx.objectStore(store).delete(key);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

export async function idbAll<T>(store: string): Promise<T[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readonly');
    const req = tx.objectStore(store).getAll();
    req.onsuccess = () => resolve((req.result ?? []) as T[]);
    req.onerror = () => reject(req.error);
  });
}

export async function idbClear(store: string): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    const req = tx.objectStore(store).clear();
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

/** localStorage-backed JSON helpers (used for small, hot data like prefs). */
export function lsGet<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(`aelokia:${key}`);
    if (raw === null) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function lsSet<T>(key: string, value: T): void {
  try {
    localStorage.setItem(`aelokia:${key}`, JSON.stringify(value));
  } catch {
    // Storage full or unavailable — settings stay in-memory for this session.
  }
}

export function lsDelete(key: string): void {
  try {
    localStorage.removeItem(`aelokia:${key}`);
  } catch {
    /* ignore */
  }
}
