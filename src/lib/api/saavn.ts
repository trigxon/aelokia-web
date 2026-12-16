/**
 * JioSaavn catalog client (same-origin proxy).
 *
 * Calls our /api/saavn/* server routes, which port the AELOKIA desktop
 * app's native playback source. This gives the web app the same mainstream
 * catalog the desktop client streams from, while the browser only ever
 * talks to our own origin (and the CORS-enabled saavncdn.com media host).
 */
import type { Artist, Playlist, Track } from '$lib/types';

interface CacheEntry {
	at: number;
	value: unknown;
}
const memCache = new Map<string, CacheEntry>();
const inFlight = new Map<string, Promise<unknown>>();
const TTL = 3 * 60 * 1000;

async function api<T>(path: string): Promise<T> {
	const hit = memCache.get(path);
	if (hit && Date.now() - hit.at < TTL) return hit.value as T;
	const existing = inFlight.get(path);
	if (existing) return existing as Promise<T>;

	const attempt = (async () => {
		const ctl = new AbortController();
		const timer = setTimeout(() => ctl.abort(), 15_000);
		try {
			const res = await fetch(path, { signal: ctl.signal });
			if (!res.ok) throw new Error(`HTTP ${res.status}`);
			const json = (await res.json()) as T;
			if (memCache.size > 120) memCache.clear();
			memCache.set(path, { at: Date.now(), value: json });
			return json;
		} finally {
			clearTimeout(timer);
		}
	})();

	inFlight.set(path, attempt as Promise<unknown>);
	try {
		return (await attempt) as T;
	} finally {
		inFlight.delete(path);
	}
}

/* Stream resolution is NOT cached long — URLs are stable but we want
 * fresh details + the right rendition for the current Data Saver setting. */
const streamCache = new Map<string, { url: string; kbps: number | null; at: number }>();

export async function resolveStream(trackId: string, dataSaver: boolean): Promise<{ url: string; kbps: number | null }> {
	const key = `${trackId}:${dataSaver ? '96' : 'full'}`;
	const hit = streamCache.get(key);
	if (hit && Date.now() - hit.at < 30 * 60 * 1000) return hit;
	const data = await api<{ url: string; kbps: number | null }>(
		`/api/saavn/stream/${encodeURIComponent(trackId)}${dataSaver ? '?max=96' : ''}`
	);
	if (!data?.url) throw new Error('Stream not available');
	if (streamCache.size > 100) streamCache.clear();
	streamCache.set(key, { ...data, at: Date.now() });
	return data;
}

export interface SaavnHome {
	charts: Playlist[];
	trending: Track[];
	mostSearched: Track[];
}

export function home(): Promise<SaavnHome> {
	return api<SaavnHome>('/api/saavn/home');
}

export async function search(q: string): Promise<{ tracks: Track[]; albums: Playlist[] }> {
	const data = await api<{ tracks: Track[]; albums: Playlist[] }>(
		`/api/saavn/search?q=${encodeURIComponent(q)}`
	);
	return data ?? { tracks: [], albums: [] };
}

export async function getTrack(id: string): Promise<{ track: Track; related: Track[] } | null> {
	try {
		return await api<{ track: Track; related: Track[] }>(`/api/saavn/track/${encodeURIComponent(id)}`);
	} catch {
		return null;
	}
}

export async function getPlaylist(id: string): Promise<Playlist | null> {
	try {
		const r = await api<{ playlist: Playlist }>(`/api/saavn/playlist/${encodeURIComponent(id)}`);
		return r?.playlist ?? null;
	} catch {
		return null;
	}
}

export async function getAlbum(id: string): Promise<Playlist | null> {
	try {
		const r = await api<{ album: Playlist }>(`/api/saavn/album/${encodeURIComponent(id)}`);
		return r?.album ?? null;
	} catch {
		return null;
	}
}

export async function getArtist(
	id: string
): Promise<{ artist: Artist; topSongs: Track[]; topAlbums: Playlist[] } | null> {
	try {
		return await api<{ artist: Artist; topSongs: Track[]; topAlbums: Playlist[] }>(
			`/api/saavn/artist/${encodeURIComponent(id)}`
		);
	} catch {
		return null;
	}
}

/** True when the id belongs to the JioSaavn catalog. */
export function isSaavn(id: string | undefined | null): boolean {
	return !!id && (id.startsWith('s_') || id.startsWith('p_') || id.startsWith('a_') || id.startsWith('ar_'));
}

export function isSaavnTrack(t: { id: string; source?: string } | null | undefined): boolean {
	return !!t && (t.source === 'saavn' || t.id.startsWith('s_'));
}
