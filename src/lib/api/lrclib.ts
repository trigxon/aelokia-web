/**
 * LRCLIB lyrics client with LRC parsing.
 *
 * LRCLIB (https://lrclib.net) is a free, open lyrics database designed for
 * players — the same provider used by the AELOKIA desktop app. The API is
 * keyless and CORS-enabled. Results are cached locally in IndexedDB.
 */
import type { LrcLine, Lyrics, Track } from '$lib/types';
import { idbGet, idbPut, STORES } from '$lib/db/idb';
import { cleanTitle, normalizeName } from '$lib/utils';

const DEFAULT_PROVIDER = import.meta.env.PUBLIC_LYRICS_PROVIDER || 'https://lrclib.net';
let providerBase = DEFAULT_PROVIDER;

/** Point the client at an LRCLIB-compatible mirror (Settings → Lyrics). */
export function setLyricsProvider(url: string) {
        providerBase = url.trim().replace(/\/+$/, '') || DEFAULT_PROVIDER;
}

export function lyricsProvider(): string {
        return providerBase;
}

/* ── LRC parsing ────────────────────────────────────────────── */

const TIME_TAG = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
const META_TAG = /^\[(ti|ar|al|by|offset|length|re|ve|hash|au|la):/i;

/** Parse an LRC string into time-sorted lines. Supports multiple time tags per line and [offset:]. */
export function parseLrc(lrc: string): LrcLine[] {
        let offsetMs = 0;
        const out: LrcLine[] = [];
        for (const raw of lrc.split(/\r?\n/)) {
                const line = raw.trimEnd();
                if (!line) continue;
                if (META_TAG.test(line)) {
                        const m = line.match(/^\[offset:\s*(-?\d+)\s*\]/i);
                        if (m) offsetMs = parseInt(m[1], 10);
                        continue;
                }
                TIME_TAG.lastIndex = 0;
                const times: number[] = [];
                let match: RegExpExecArray | null;
                let lastEnd = 0;
                while ((match = TIME_TAG.exec(line)) !== null) {
                        const min = parseInt(match[1], 10);
                        const sec = parseInt(match[2], 10);
                        let frac = 0;
                        if (match[3]) {
                                const digits = match[3].length;
                                frac = parseInt(match[3], 10) / Math.pow(10, digits);
                        }
                        times.push(min * 60 + sec + frac);
                        lastEnd = TIME_TAG.lastIndex;
                }
                if (!times.length) continue;
                const text = line.slice(lastEnd).trim();
                for (const t of times) out.push({ time: Math.max(0, t + offsetMs / 1000), text });
        }
        out.sort((a, b) => a.time - b.time);
        return out;
}

/** Parse a plain (unsynced) lyric sheet into lines. */
export function parsePlain(text: string): LrcLine[] {
        return text
                .split(/\r?\n/)
                .map((l) => l.trim())
                .filter(Boolean)
                .map((text) => ({ time: -1, text }));
}

/* ── fetching ───────────────────────────────────────────────── */

interface LrcTrack {
        id: number;
        trackName: string;
        artistName: string;
        albumName?: string;
        duration?: number;
        instrumental?: boolean;
        plainLyrics?: string | null;
        syncedLyrics?: string | null;
}

function cacheKey(t: Track): string {
        return `${normalizeName(t.artist.name)}::${normalizeName(t.title)}::${Math.round(t.duration / 5)}`;
}

async function fetchJson(url: string): Promise<unknown> {
        const ctl = new AbortController();
        const timer = setTimeout(() => ctl.abort(), 10_000);
        try {
                const res = await fetch(url, {
                        signal: ctl.signal,
                        headers: { Accept: 'application/json' }
                });
                if (!res.ok) return null;
                return await res.json();
        } catch {
                return null;
        } finally {
                clearTimeout(timer);
        }
}

function fromResponse(d: LrcTrack | null, source: string): Lyrics | null {
        if (!d) return null;
        if (d.syncedLyrics) {
                const lines = parseLrc(d.syncedLyrics);
                if (lines.length) return { synced: true, lines, plain: null, source };
        }
        if (d.plainLyrics) {
                const lines = parsePlain(d.plainLyrics);
                if (lines.length) return { synced: false, lines, plain: d.plainLyrics, source };
        }
        return null;
}

function scoreCandidate(c: LrcTrack, track: Track): number {
        const title = normalizeName(cleanTitle(track.title));
        const artist = normalizeName(track.artist.name);
        const cTitle = normalizeName(c.trackName ?? '');
        const cArtist = normalizeName(c.artistName ?? '');
        let score = 0;
        if (cTitle && title && (cTitle.includes(title) || title.includes(cTitle))) score += 50;
        if (cArtist && artist && (cArtist.includes(artist) || artist.includes(cArtist))) score += 30;
        if (c.syncedLyrics) score += 12;
        if (c.duration && track.duration) {
                const d = Math.abs(c.duration - track.duration);
                if (d <= 3) score += 15;
                else if (d <= 8) score += 8;
                else if (d > 20) score -= 25;
        }
        return score;
}

/**
 * Find lyrics for a track. Strategy:
 *  1. local cache (IndexedDB, forever — lyrics are immutable)
 *  2. exact /api/get with artist + title (+ album + duration)
 *  3. /api/search — by title alone AND by title + artist — then fuzzy-score
 *     candidates (title match, artist match, synced bonus, duration proximity).
 *     The threshold keeps different songs that merely share a title out.
 * Returns null when nothing usable exists — the UI shows an honest empty state.
 */
export async function findLyrics(track: Track): Promise<Lyrics | null> {
        if (!track) return null;
        const key = cacheKey(track);

        const cached = await idbGet<Lyrics>(STORES.lyrics, key);
        if (cached) return cached;

        const title = cleanTitle(track.title);
        const artist = track.artist.name;
        const qs = (obj: Record<string, string | number>) =>
                new URLSearchParams(
                        Object.entries(obj).map(([k, v]) => [k, String(v)])
                ).toString();

        // 1 — exact lookup
        const exact = (await fetchJson(
                `${providerBase}/api/get?${qs({ artist_name: artist, track_name: title, album_name: track.albumName ?? '', duration: track.duration })}`
        )) as LrcTrack | null;
        const fromExact = fromResponse(exact, 'LRCLIB');
        if (fromExact) {
                void idbPut(STORES.lyrics, { key, ...fromExact });
                return fromExact;
        }

        // 2 — search by title, then by title + artist, and score everything.
        const queries = [title, `${title} ${artist}`];
        const candidates = new Map<number, LrcTrack>();
        for (const q of queries) {
                const results = (await fetchJson(`${providerBase}/api/search?${qs({ q })}`)) as LrcTrack[] | null;
                if (Array.isArray(results)) {
                        for (const c of results) {
                                if (c?.id) candidates.set(c.id, c);
                        }
                }
        }
        if (candidates.size) {
                const best = [...candidates.values()]
                        .map((c) => ({ c, s: scoreCandidate(c, track) }))
                        .sort((a, b) => b.s - a.s)[0];
                if (best && best.s >= 65) {
                        const lyrics = fromResponse(best.c, 'LRCLIB');
                        if (lyrics) {
                                void idbPut(STORES.lyrics, { key, ...lyrics });
                                return lyrics;
                        }
                }
        }
        return null;
}

export async function clearLyricsCache(): Promise<void> {
        const { idbClear } = await import('$lib/db/idb');
        await idbClear(STORES.lyrics);
}
