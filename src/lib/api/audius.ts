/**
 * Audius public API client.
 *
 * AELOKIA streams music from Audius (audius.co) — a free, artist-first
 * platform where musicians publish their own tracks. The API is keyless and
 * CORS-enabled, which makes it ideal for a fully client-side web app.
 * Docs: https://docs.audius.org/api
 */
import type { Artist, Artwork, Playlist, Track } from '$lib/types';

const DEFAULT_HOSTS = [
	import.meta.env.PUBLIC_AUDIUS_HOST || 'https://api.audius.co',
	'https://audius-discovery-1.altego.net',
	'https://discoveryprovider.audius.co'
];

const APP = import.meta.env.PUBLIC_APP_NAME || 'AELOKIA';

let hosts = [...DEFAULT_HOSTS];
let hostIdx = 0;
/** Hosts that recently failed are skipped for 5 minutes. */
const brokenUntil = new Map<string, number>();

export function streamUrl(trackId: string): string {
	return `${hosts[hostIdx]}/v1/tracks/${trackId}/stream?app_name=${encodeURIComponent(APP)}`;
}

interface CacheEntry {
	at: number;
	value: unknown;
}
const memCache = new Map<string, CacheEntry>();
const inFlight = new Map<string, Promise<unknown>>();
const TTL = 5 * 60 * 1000;

function healthyHosts(): string[] {
	const now = Date.now();
	for (const [h, t] of brokenUntil) if (t < now) brokenUntil.delete(h);
	const healthy = hosts.filter((h) => !brokenUntil.has(h));
	return healthy.length ? healthy : hosts;
}

async function api<T>(path: string, params: Record<string, string | number | undefined> = {}): Promise<T> {
	const url = new URL(path, 'https://x.invalid');
	url.search = '';
	const qs = new URLSearchParams();
	qs.set('app_name', APP);
	for (const [k, v] of Object.entries(params)) {
		if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
	}
	const qsStr = qs.toString();
	const cacheKey = `${path}?${qsStr}`;

	const hit = memCache.get(cacheKey);
	if (hit && Date.now() - hit.at < TTL) return hit.value as T;

	const existing = inFlight.get(cacheKey);
	if (existing) return existing as Promise<T>;

	const attempt = (async () => {
		let lastErr: unknown = null;
		for (let round = 0; round < healthyHosts().length; round++) {
			const list = healthyHosts();
			const host = list[hostIdx % list.length];
			const href = `${host}${path}${path.includes('?') ? '&' : '?'}${qsStr}`;
			const ctl = new AbortController();
			const timer = setTimeout(() => ctl.abort(), 12_000);
			try {
				const res = await fetch(href, { signal: ctl.signal });
				clearTimeout(timer);
				if (!res.ok) throw new Error(`HTTP ${res.status}`);
				const json = (await res.json()) as { data?: unknown };
				memCache.set(cacheKey, { at: Date.now(), value: json });
				return json as T;
			} catch (e) {
				clearTimeout(timer);
				lastErr = e;
				// Mark host as flaky and move on to the next one.
				brokenUntil.set(host, Date.now() + 5 * 60_000);
				hostIdx = (hostIdx + 1) % Math.max(1, hosts.length);
			}
		}
		throw lastErr instanceof Error ? lastErr : new Error('Audius API unreachable');
	})();

	inFlight.set(cacheKey, attempt as Promise<unknown>);
	try {
		return (await attempt) as T;
	} finally {
		inFlight.delete(cacheKey);
	}
}

/* ── normalization ─────────────────────────────────────────── */

interface RawUser {
	id?: string;
	handle?: string;
	name?: string;
	is_verified?: boolean;
	profile_picture?: Record<string, string> | null;
	cover_photo?: Record<string, string> | null;
	follower_count?: number;
	track_count?: number;
	playlist_count?: number;
	bio?: string | null;
	location?: string | null;
	website?: string | null;
	twitter_handle?: string | null;
	instagram_handle?: string | null;
	tiktok_handle?: string | null;
}

interface RawTrack {
	id?: string;
	title?: string;
	duration?: number;
	genre?: string | null;
	mood?: string | null;
	artwork?: Record<string, string> | null;
	play_count?: number;
	favorite_count?: number;
	repost_count?: number;
	release_date?: string | null;
	bpm?: number | null;
	permalink?: string | null;
	user?: RawUser | null;
	album_backlink?: { playlist_name?: string } | null;
	remix_of?: { tracks?: Array<{ title?: string; user?: RawUser }> } | null;
}

interface RawPlaylist {
	id?: string;
	playlist_name?: string;
	description?: string | null;
	is_album?: boolean;
	artwork?: Record<string, string> | null;
	track_count?: number;
	favorite_count?: number;
	repost_count?: number;
	total_play_count?: number;
	created_at?: string;
	user?: RawUser | null;
	tracks?: RawTrack[] | null;
}

function art(src: Record<string, string> | null | undefined): Artwork | null {
	if (!src) return null;
	const sm = src['150x150'] || src['150'] || '';
	const md = src['480x480'] || src['480'] || sm;
	const lg = src['1000x1000'] || src['1000'] || md;
	if (!sm && !md && !lg) return null;
	return { sm, md, lg };
}

function artistSummary(u: RawUser | null | undefined) {
	return {
		id: u?.id ?? '',
		handle: u?.handle ?? '',
		name: u?.name || u?.handle || 'Unknown artist',
		verified: !!u?.is_verified,
		avatar: (u?.profile_picture ? art(u.profile_picture) : null)?.md ?? null
	};
}

function normalizeTrack(t: RawTrack): Track {
	const remixSrc = t.remix_of?.tracks?.[0];
	return {
		id: t.id ?? '',
		title: t.title ?? 'Untitled',
		artist: artistSummary(t.user),
		duration: t.duration ?? 0,
		genre: t.genre || null,
		mood: t.mood || null,
		artwork: art(t.artwork),
		playCount: t.play_count ?? 0,
		favCount: t.favorite_count ?? 0,
		repostCount: t.repost_count ?? 0,
		releaseDate: t.release_date || null,
		bpm: t.bpm ?? null,
		albumName: t.album_backlink?.playlist_name ?? null,
		originalTitle: remixSrc?.title ?? null,
		originalArtist: remixSrc?.user?.name ?? null,
		permalink: t.permalink ?? null
	};
}

function normalizeArtist(u: RawUser): Artist {
	return {
		...artistSummary(u),
		avatar: (u.profile_picture ? art(u.profile_picture) : null)?.md ?? null,
		followers: u.follower_count ?? 0,
		trackCount: u.track_count ?? 0,
		playlistCount: u.playlist_count ?? 0,
		cover: (u.cover_photo ? art(u.cover_photo) : null)?.lg ?? null,
		bio: u.bio || null,
		location: u.location || null,
		website: u.website || null,
		twitter: u.twitter_handle || null,
		instagram: u.instagram_handle || null,
		tiktok: u.tiktok_handle || null
	};
}

function normalizePlaylist(p: RawPlaylist): Playlist {
	return {
		id: p.id ?? '',
		name: p.playlist_name ?? 'Untitled playlist',
		ownerName: p.user?.name || p.user?.handle || 'Unknown',
		ownerHandle: p.user?.handle ?? null,
		ownerAvatar: (p.user?.profile_picture ? art(p.user.profile_picture) : null)?.md ?? null,
		artwork: art(p.artwork),
		trackCount: p.track_count ?? p.tracks?.length ?? 0,
		isAlbum: !!p.is_album,
		description: p.description || null,
		favCount: p.favorite_count ?? 0,
		repostCount: p.repost_count ?? 0,
		playCount: p.total_play_count ?? 0,
		tracks: Array.isArray(p.tracks) ? p.tracks.map(normalizeTrack) : null
	};
}

/* ── public endpoints ───────────────────────────────────────── */

export type TrendTime = 'week' | 'month' | 'year' | 'allTime';

export async function trending(opts: { time?: TrendTime; genre?: string; limit?: number } = {}): Promise<Track[]> {
	const r = await api<{ data: RawTrack[] }>('/v1/tracks/trending', {
		time: opts.time ?? 'week',
		genre: opts.genre,
		limit: opts.limit
	});
	return (r.data ?? []).map(normalizeTrack);
}

export async function undergroundTrending(opts: { genre?: string; limit?: number } = {}): Promise<Track[]> {
	const r = await api<{ data: RawTrack[] }>('/v1/tracks/trending/underground', {
		genre: opts.genre,
		limit: opts.limit
	});
	return (r.data ?? []).map(normalizeTrack);
}

export async function searchTracks(query: string, limit = 30, offset = 0): Promise<Track[]> {
	const r = await api<{ data: RawTrack[] }>('/v1/tracks/search', { query, limit, offset });
	return (r.data ?? []).map(normalizeTrack);
}

export async function searchUsers(query: string, limit = 20): Promise<Artist[]> {
	const r = await api<{ data: RawUser[] }>('/v1/users/search', { query, limit });
	return (r.data ?? []).map(normalizeArtist);
}

export async function searchPlaylists(query: string, limit = 20): Promise<Playlist[]> {
	const r = await api<{ data: RawPlaylist[] }>('/v1/playlists/search', { query, limit });
	return (r.data ?? []).map(normalizePlaylist);
}

export async function getTrack(id: string): Promise<Track | null> {
	try {
		const r = await api<{ data: RawTrack }>(`/v1/tracks/${encodeURIComponent(id)}`);
		return r.data ? normalizeTrack(r.data) : null;
	} catch {
		return null;
	}
}

export async function getUserByHandle(handle: string): Promise<Artist | null> {
	try {
		const r = await api<{ data: RawUser }>(`/v1/users/handle/${encodeURIComponent(handle)}`);
		return r.data ? normalizeArtist(r.data) : null;
	} catch {
		return null;
	}
}

export async function getUser(id: string): Promise<Artist | null> {
	try {
		const r = await api<{ data: RawUser }>(`/v1/users/${encodeURIComponent(id)}`);
		return r.data ? normalizeArtist(r.data) : null;
	} catch {
		return null;
	}
}

export async function getUserTracks(id: string, limit = 50): Promise<Track[]> {
	try {
		const r = await api<{ data: RawTrack[] }>(`/v1/users/${encodeURIComponent(id)}/tracks`, {
			limit,
			sort: 'plays'
		});
		return (r.data ?? []).map(normalizeTrack);
	} catch {
		return [];
	}
}

export async function getPlaylist(id: string): Promise<Playlist | null> {
	try {
		const r = await api<{ data: RawPlaylist }>(`/v1/playlists/${encodeURIComponent(id)}`);
		if (!r.data) return null;
		const p = normalizePlaylist(r.data);
		// The by-id endpoint does not embed tracks — fetch them separately.
		if (!p.tracks || p.tracks.length === 0) {
			const t = await api<{ data: RawTrack[] }>(`/v1/playlists/${encodeURIComponent(id)}/tracks`);
			p.tracks = (t.data ?? []).map(normalizeTrack);
			p.trackCount = p.tracks.length || p.trackCount;
		}
		return p;
	} catch {
		return null;
	}
}

/** All Audius browse genres, with a stable hue for card styling. */
export const GENRES: Array<{ name: string; hue: number }> = [
	{ name: 'Electronic', hue: 258 },
	{ name: 'Hip-Hop/Rap', hue: 12 },
	{ name: 'Rock', hue: 355 },
	{ name: 'Pop', hue: 322 },
	{ name: 'Alternative', hue: 190 },
	{ name: 'Ambient', hue: 210 },
	{ name: 'R&B/Soul', hue: 330 },
	{ name: 'Jazz', hue: 45 },
	{ name: 'Metal', hue: 275 },
	{ name: 'Classical', hue: 30 },
	{ name: 'Reggae', hue: 130 },
	{ name: 'Funk', hue: 20 },
	{ name: 'Folk', hue: 95 },
	{ name: 'Country', hue: 60 },
	{ name: 'Blues', hue: 230 },
	{ name: 'Experimental', hue: 300 },
	{ name: 'Punk', hue: 0 },
	{ name: 'Acoustic', hue: 150 },
	{ name: 'Latin', hue: 40 },
	{ name: 'World', hue: 165 },
	{ name: 'Devotional', hue: 50 },
	{ name: 'Soundtrack', hue: 240 },
	{ name: 'Spoken Word', hue: 280 },
	{ name: 'Comedy', hue: 58 },
	{ name: 'Podcasts', hue: 205 },
	{ name: 'Audiobooks', hue: 115 },
	{ name: 'Kids', hue: 195 }
];

export function genreHue(name: string): number {
	return GENRES.find((g) => g.name.toLowerCase() === name.toLowerCase())?.hue ?? 258;
}
