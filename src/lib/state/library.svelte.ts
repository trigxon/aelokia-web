/**
 * AELOKIA library — likes, local playlists, play history and followed
 * artists, persisted in IndexedDB.
 */
import { browser } from '$app/environment';
import type { ArtistSummary, HistoryEntry, LocalPlaylist, Track } from '$lib/types';
import { idbDelete, idbGetAll, idbPut, idbClear, STORES } from '$lib/db/idb';
import { genId } from '$lib/utils';

interface LikeRecord extends Track {
	likedAt: number;
}

class LibraryStore {
	likes = $state<LikeRecord[]>([]);
	playlists = $state<LocalPlaylist[]>([]);
	history = $state<HistoryEntry[]>([]);
	following = $state<ArtistSummary[]>([]);
	ready = $state(false);

	private saveTimer: ReturnType<typeof setTimeout> | null = null;

	async init() {
		if (!browser || this.ready) return;
		const [likes, playlists, history, following] = await Promise.all([
			idbGetAll<LikeRecord>(STORES.likes),
			idbGetAll<LocalPlaylist>(STORES.playlists),
			idbGetAll<HistoryEntry>(STORES.history),
			idbGetAll<ArtistSummary>(STORES.kv).then((rows) =>
				rows.filter((r) => (r as { k?: string }).k?.startsWith('follow:'))
			)
		]);
		this.likes = likes.sort((a, b) => b.likedAt - a.likedAt);
		this.playlists = playlists.sort((a, b) => b.updatedAt - a.updatedAt);
		this.history = history.sort((a, b) => b.playedAt - a.playedAt).slice(0, 300);
		this.following = (following as unknown as Array<{ artist: ArtistSummary }>).map((r) => r.artist);
		this.ready = true;
	}

	/* ── likes ────────────────────────────────────────────────── */

	isLiked(trackId: string): boolean {
		return this.likes.some((t) => t.id === trackId);
	}

	toggleLike(track: Track) {
		if (this.isLiked(track.id)) {
			this.likes = this.likes.filter((t) => t.id !== track.id);
			void idbDelete(STORES.likes, track.id);
		} else {
			const rec: LikeRecord = { ...track, likedAt: Date.now() };
			this.likes = [rec, ...this.likes];
			void idbPut(STORES.likes, rec);
		}
	}

	/* ── playlists ────────────────────────────────────────────── */

	createPlaylist(name: string): LocalPlaylist {
		const pl: LocalPlaylist = {
			id: genId(),
			name: name.trim() || 'New playlist',
			createdAt: Date.now(),
			updatedAt: Date.now(),
			tracks: []
		};
		this.playlists = [pl, ...this.playlists];
		void idbPut(STORES.playlists, pl);
		return pl;
	}

	renamePlaylist(id: string, name: string) {
		this.playlists = this.playlists.map((p) =>
			p.id === id ? { ...p, name: name.trim() || p.name, updatedAt: Date.now() } : p
		);
		const pl = this.playlists.find((p) => p.id === id);
		if (pl) void idbPut(STORES.playlists, pl);
	}

	deletePlaylist(id: string) {
		this.playlists = this.playlists.filter((p) => p.id !== id);
		void idbDelete(STORES.playlists, id);
	}

	/** Adds tracks (skipping duplicates). Returns how many were added. */
	addToPlaylist(id: string, tracks: Track[]): number {
		let added = 0;
		this.playlists = this.playlists.map((p) => {
			if (p.id !== id) return p;
			const existing = new Set(p.tracks.map((t) => t.id));
			const fresh = tracks.filter((t) => !existing.has(t.id));
			added = fresh.length;
			const updated: LocalPlaylist = {
				...p,
				tracks: [...p.tracks, ...fresh].slice(0, 500),
				updatedAt: Date.now()
			};
			void idbPut(STORES.playlists, updated);
			return updated;
		});
		return added;
	}

	removeFromPlaylist(id: string, trackId: string) {
		this.playlists = this.playlists.map((p) => {
			if (p.id !== id) return p;
			const updated = { ...p, tracks: p.tracks.filter((t) => t.id !== trackId), updatedAt: Date.now() };
			void idbPut(STORES.playlists, updated);
			return updated;
		});
	}

	moveInPlaylist(id: string, from: number, to: number) {
		this.playlists = this.playlists.map((p) => {
			if (p.id !== id) return p;
			const tracks = [...p.tracks];
			if (from < 0 || from >= tracks.length || to < 0 || to >= tracks.length) return p;
			const [moved] = tracks.splice(from, 1);
			tracks.splice(to, 0, moved);
			const updated = { ...p, tracks, updatedAt: Date.now() };
			void idbPut(STORES.playlists, updated);
			return updated;
		});
	}

	/* ── history ───────────────────────────────────────────────── */

	recordPlay(track: Track) {
		if (!track) return;
		const now = Date.now();
		// Ignore replays of the same track within 30 seconds.
		if (this.history[0]?.track.id === track.id && now - this.history[0].playedAt < 30_000) return;
		const entry: HistoryEntry = { key: `${track.id}:${now}`, track, playedAt: now };
		this.history = [entry, ...this.history].slice(0, 300);
		if (this.saveTimer) clearTimeout(this.saveTimer);
		this.saveTimer = setTimeout(() => {
			void idbPut(STORES.history, entry);
		}, 400);
	}

	clearHistory() {
		this.history = [];
		void idbClear(STORES.history);
	}

	/* ── following ─────────────────────────────────────────────── */

	isFollowing(artistId: string): boolean {
		return this.following.some((a) => a.id === artistId);
	}

	toggleFollow(artist: ArtistSummary) {
		if (this.isFollowing(artist.id)) {
			this.following = this.following.filter((a) => a.id !== artist.id);
			void idbDelete(STORES.kv, `follow:${artist.id}`);
		} else {
			this.following = [artist, ...this.following];
			void idbPut(STORES.kv, { k: `follow:${artist.id}`, artist });
		}
	}

	/* ── backup / restore ──────────────────────────────────────── */

	async clearAll() {
		this.likes = [];
		this.playlists = [];
		this.history = [];
		this.following = [];
		await Promise.all([
			idbClear(STORES.likes),
			idbClear(STORES.playlists),
			idbClear(STORES.history)
		]);
		const kv = await idbGetAll<{ k: string }>(STORES.kv);
		for (const row of kv) if (row.k?.startsWith('follow:')) void idbDelete(STORES.kv, row.k);
	}

	exportAll() {
		return {
			app: 'aelokia',
			version: 1,
			exportedAt: new Date().toISOString(),
			likes: this.likes,
			playlists: this.playlists,
			history: this.history,
			following: this.following
		};
	}

	async importAll(json: unknown): Promise<{ likes: number; playlists: number }> {
		const data = json as {
			likes?: Track[];
			playlists?: LocalPlaylist[];
			history?: HistoryEntry[];
			following?: ArtistSummary[];
		};
		if (!data || typeof data !== 'object' || !Array.isArray(data.likes) || !Array.isArray(data.playlists)) {
			throw new Error('Not an AELOKIA backup file');
		}
		this.likes = data.likes.map((t) => ({ ...t, likedAt: Date.now() })).slice(0, 1000);
		this.playlists = data.playlists.filter((p) => p && p.id && Array.isArray(p.tracks)).slice(0, 100);
		this.history = (Array.isArray(data.history) ? data.history : []).slice(0, 300);
		this.following = (Array.isArray(data.following) ? data.following : []).slice(0, 500);
		await Promise.all([
			idbClear(STORES.likes),
			idbClear(STORES.playlists),
			idbClear(STORES.history)
		]);
		await Promise.all([
			...this.likes.map((t) => idbPut(STORES.likes, t)),
			...this.playlists.map((p) => idbPut(STORES.playlists, p)),
			...this.history.map((h) => idbPut(STORES.history, h)),
			...this.following.map((a) => idbPut(STORES.kv, { k: `follow:${a.id}`, artist: a }))
		]);
		return { likes: this.likes.length, playlists: this.playlists.length };
	}
}

export const library = new LibraryStore();
