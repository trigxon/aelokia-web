/**
 * Minimal promise-based IndexedDB wrapper for AELOKIA's local persistence.
 * Degrades gracefully: if IndexedDB is unavailable (private browsing on old
 * browsers), every operation resolves as a no-op and the app keeps working
 * without persistence instead of crashing.
 */

const DB_NAME = 'aelokia';
const DB_VERSION = 1;

export const STORES = {
	likes: 'likes',
	playlists: 'playlists',
	history: 'history',
	lyrics: 'lyrics',
	kv: 'kv'
} as const;

export type StoreName = (typeof STORES)[keyof typeof STORES];

let dbPromise: Promise<IDBDatabase> | null = null;
export let idbAvailable = true;

function openDb(): Promise<IDBDatabase> {
	if (dbPromise) return dbPromise;
	dbPromise = new Promise((resolve, reject) => {
		if (typeof indexedDB === 'undefined') {
			idbAvailable = false;
			reject(new Error('IndexedDB unavailable'));
			return;
		}
		const req = indexedDB.open(DB_NAME, DB_VERSION);
		req.onupgradeneeded = () => {
			const db = req.result;
			if (!db.objectStoreNames.contains(STORES.likes)) db.createObjectStore(STORES.likes, { keyPath: 'id' });
			if (!db.objectStoreNames.contains(STORES.playlists)) db.createObjectStore(STORES.playlists, { keyPath: 'id' });
			if (!db.objectStoreNames.contains(STORES.history)) {
				const h = db.createObjectStore(STORES.history, { keyPath: 'key' });
				h.createIndex('by-date', 'playedAt');
			}
			if (!db.objectStoreNames.contains(STORES.lyrics)) db.createObjectStore(STORES.lyrics, { keyPath: 'key' });
			if (!db.objectStoreNames.contains(STORES.kv)) db.createObjectStore(STORES.kv, { keyPath: 'k' });
		};
		req.onsuccess = () => resolve(req.result);
		req.onerror = () => {
			idbAvailable = false;
			reject(req.error);
		};
	});
	return dbPromise;
}

function tx<T>(store: StoreName, mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
	return openDb().then(
		(db) =>
			new Promise<T>((resolve, reject) => {
				const t = db.transaction(store, mode);
				const req = run(t.objectStore(store));
				req.onsuccess = () => resolve(req.result);
				req.onerror = () => reject(req.error);
			})
	);
}

export async function idbGet<T>(store: StoreName, key: string | number): Promise<T | undefined> {
	try {
		return await tx<T>(store, 'readonly', (s) => s.get(key) as IDBRequest<T>);
	} catch {
		return undefined;
	}
}

export async function idbGetAll<T>(store: StoreName): Promise<T[]> {
	try {
		return await tx<T[]>(store, 'readonly', (s) => s.getAll() as IDBRequest<T[]>);
	} catch {
		return [];
	}
}

export async function idbPut(store: StoreName, value: unknown): Promise<void> {
	try {
		await tx(store, 'readwrite', (s) => s.put(value));
	} catch {
		/* storage unavailable — ignore */
	}
}

export async function idbPutMany(store: StoreName, values: unknown[]): Promise<void> {
	if (!values.length) return;
	try {
		const db = await openDb();
		await new Promise<void>((resolve, reject) => {
			const t = db.transaction(store, 'readwrite');
			const s = t.objectStore(store);
			for (const v of values) s.put(v);
			t.oncomplete = () => resolve();
			t.onerror = () => reject(t.error);
		});
	} catch {
		/* ignore */
	}
}

export async function idbDelete(store: StoreName, key: string | number): Promise<void> {
	try {
		await tx(store, 'readwrite', (s) => s.delete(key));
	} catch {
		/* ignore */
	}
}

export async function idbClear(store: StoreName): Promise<void> {
	try {
		await tx(store, 'readwrite', (s) => s.clear());
	} catch {
		/* ignore */
	}
}

/** Rough storage estimate for the Settings storage panel. */
export async function storageEstimate(): Promise<{ usage: number; quota: number } | null> {
	try {
		if (navigator.storage?.estimate) {
			const e = await navigator.storage.estimate();
			return { usage: e.usage ?? 0, quota: e.quota ?? 0 };
		}
	} catch {
		/* ignore */
	}
	return null;
}
