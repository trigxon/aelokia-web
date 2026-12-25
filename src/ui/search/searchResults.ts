import { playTrackRadio } from '$src/app/trackActions';
import { t } from '$src/core/l10n/appLocalizations.svelte';
import { ipcInvoke } from '$src/lib/ipc';
import { libraryStore, mapYtAlbum, mapYtArtist, mapYtTrack } from '$src/state/library.svelte';
import type { Album, Artist, SearchResult, Track } from '$src/state/types';
import { goAlbum, goArtist } from '$src/ui/navigation/waveNav';
import { normalizeText, rankEntity, matchQuality, type FieldWeights } from './fuzzy';
import {
  RANK_CONFIG,
  RANK_DEBUG,
  debugBreakdown,
  popularityScore,
} from './ranking.config';

export interface SearchResults {
  tracks: Track[];
  albums: Album[];
  artists: Artist[];
}

type RankedMatch = SearchResult & { score: number };

// Field weights: tier gates from ranking.config (A4) — relevance first,
// popularity orders within each tier.
const TRACK_WEIGHTS: FieldWeights = { exact: RANK_CONFIG.TIERS.exactTitle, prefix: RANK_CONFIG.TIERS.prefix, wordStart: RANK_CONFIG.TIERS.wordStart, substring: RANK_CONFIG.TIERS.substring, fuzzy: RANK_CONFIG.TIERS.fuzzy };
const ARTIST_WEIGHTS: FieldWeights = { exact: RANK_CONFIG.TIERS.exactArtist, prefix: RANK_CONFIG.TIERS.prefix + 8, wordStart: RANK_CONFIG.TIERS.wordStart + 5, substring: RANK_CONFIG.TIERS.substring + 4, fuzzy: RANK_CONFIG.TIERS.fuzzy + 2 };
const ALBUM_WEIGHTS: FieldWeights = { exact: RANK_CONFIG.TIERS.exactTitle - 10, prefix: RANK_CONFIG.TIERS.prefix - 8, wordStart: RANK_CONFIG.TIERS.wordStart - 5, substring: RANK_CONFIG.TIERS.substring - 4, fuzzy: RANK_CONFIG.TIERS.fuzzy - 2 };

const normCache = new WeakMap<object, { a: string; b: string; c: string }>();
const filterHaystackCache = new WeakMap<Track, string>();

/** Fast substring filter over pre-lowered track fields cached by object identity. */
export function matchesTrackFilter(track: Track, lowerQuery: string): boolean {
  let hay = filterHaystackCache.get(track);
  if (hay === undefined) {
    hay = `${track.title}\0${track.artist}\0${track.album}`.toLowerCase();
    filterHaystackCache.set(track, hay);
  }
  return hay.includes(lowerQuery);
}

function normTrack(t: Track) {
  let hit = normCache.get(t);
  if (!hit) {
    hit = { a: normalizeText(t.title), b: normalizeText(t.artist), c: normalizeText(t.album) };
    normCache.set(t, hit);
  }
  return hit;
}

function normArtist(a: Artist) {
  let hit = normCache.get(a);
  if (!hit) {
    hit = { a: normalizeText(a.name), b: '', c: '' };
    normCache.set(a, hit);
  }
  return hit;
}

function normAlbum(al: Album) {
  let hit = normCache.get(al);
  if (!hit) {
    hit = { a: normalizeText(al.title), b: normalizeText(al.artist), c: '' };
    normCache.set(al, hit);
  }
  return hit;
}

/**
 * Popularity side-channel: the backend search response carries saavn
 * play counts (`popularity`), which the generic Track mapping drops. Stashing
 * them by videoId here keeps smart ranking working without widening the
 * shared Track type. Entries survive for the session, so library tracks
 * upserted from earlier searches keep their counts too. The map also
 * persists to localStorage (B2/C5: the "hot catalog" continuity layer) so
 * repeat typing and later sessions start with the counts already warm.
 */
const POP_STORE_KEY = 'aelokia:popularity-side-channel';
const popularityByVideoId = new Map<string, number>();

try {
  // Rehydrate at module load — the prior session's play counts are the
  // local hot-catalog seed (real saavn numbers, persisted, not fabricated).
  const stored = JSON.parse(localStorage.getItem(POP_STORE_KEY) ?? '[]') as Array<[string, number]>;
  for (const [id, count] of stored) {
    if (id && Number.isFinite(count) && count > 0) popularityByVideoId.set(id, count);
  }
} catch { /* corrupted store — start cold */ }

let persistScheduled = false;
function persistPopularity(): void {
  if (persistScheduled) return;
  persistScheduled = true;
  setTimeout(() => {
    persistScheduled = false;
    try {
      // Newest entries last; trim to the same bound as the in-memory map.
      const entries = [...popularityByVideoId.entries()].slice(-4096);
      localStorage.setItem(POP_STORE_KEY, JSON.stringify(entries));
    } catch { /* storage full/private mode — session map still works */ }
  }, 2000);
}

function rememberPopularity(raw: { videoId?: string; popularity?: number }[]): void {
  for (const t of raw) {
    if (t?.videoId && typeof t.popularity === 'number' && t.popularity > 0) {
      popularityByVideoId.set(t.videoId, t.popularity);
    }
  }
  if (popularityByVideoId.size > 4096) {
    // keep the map bounded — drop the oldest insertion order entries
    const excess = popularityByVideoId.size - 4096;
    let dropped = 0;
    for (const key of popularityByVideoId.keys()) {
      popularityByVideoId.delete(key);
      if (++dropped >= excess) break;
    }
  }
  persistPopularity();
}

/** Read the popularity side-channel (Part B guess scoring uses this). */
export function lookupPopularity(videoId: string): number {
  return popularityByVideoId.get(videoId) ?? 0;
}

function trackScore(query: string, track: Track): number {
  const { a: title, b: artist, c: album } = normTrack(track);
  // "title artist" / "artist title" whole-string matches outrank everything.
  if (query === `${title} ${artist}` || query === `${artist} ${title}`) {
    return 120 + popularityBoost(track) - versionPenalty(query, title);
  }
  const base = rankEntity(query, { primary: title, secondary: artist, tertiary: album }, TRACK_WEIGHTS);
  if (base <= 0) return 0;
  // Smart ranking: the popular original recording outranks obscure
  // karaoke covers, and alternate versions sink unless the query asks for
  // them by name — so the "perfect song" surfaces first.
  return Math.max(1, base + popularityBoost(track) - versionPenalty(query, title));
}

/** Marker words that mark a non-canonical performance of a track. */
const VERSION_MARKERS = [
  'karaoke', 'instrumental', 'nightcore', 'tribute', 'remix', 'mashup',
  'acoustic', 'remaster', 'remastered', 'sped up', 'slowed', 'reverb',
  'bootleg', 'edit', 'covers', 'cover', 'live', 'version', 'mix',
];

function hasWord(haystack: string, marker: string): boolean {
  return new RegExp(`\\b${marker.replace(/ /g, '\\s+')}\\b`).test(haystack);
}

/** Alternate versions sink unless the query itself names the variant. */
function versionPenalty(query: string, title: string): number {
  let penalty = 0;
  for (const marker of VERSION_MARKERS) {
    // A marker at the very start is likely an intentional title word
    // ("Live and Let Die"), not a variant tag — leave those alone.
    if (title.startsWith(marker)) continue;
    if (hasWord(title, marker) && !hasWord(query, marker)) penalty += RANK_CONFIG.VERSION_MARKER_PENALTY;
  }
  return Math.min(penalty, RANK_CONFIG.VERSION_MARKER_CAP);
}

/**
 * Popularity lift (A3): the centralized POP composite, log-scaled so it
 * reorders within a relevance tier, never across tiers. The composite
 * matches the master-plan formula (playCount-dominant); the legacy scalar
 * lift is the POP value on the established scale so local/online results
 * interleave on one axis.
 */
function popularityBoost(track: Track): number {
  const plays = track.videoId ? (popularityByVideoId.get(track.videoId) ?? 0) : 0;
  if (plays <= 0) return 0;
  // Obscure catalog uploads (a handful of plays) are almost always covers
  // of the thing you actually wanted — damp them hard; Audius/local tracks
  // carry no catalog play count and stay exempt.
  if (plays < RANK_CONFIG.OBSCURE_PLAYS) return RANK_CONFIG.OBSCURE_PENALTY;
  const pop = popularityScore({ playCount: plays });
  const lift = pop * RANK_CONFIG.POPULARITY_LIFT_SCALE * 6.86; // normalized POP → legacy 0..24 scale
  const capped = Math.min(RANK_CONFIG.POPULARITY_LIFT_CAP, lift);
  if (RANK_DEBUG.on) {
    debugBreakdown('ranking', `pop ${track.title}`, { plays, pop, lift: capped });
  }
  return capped;
}

/** Canonical identity of a recording (markers stripped + primary artist). */
function canonicalKey(track: Track): string {
  const { a: title, b: artist } = normTrack(track);
  let t = title;
  for (const marker of VERSION_MARKERS) {
    t = t.replace(new RegExp(`\\b${marker.replace(/ /g, '\\s+')}\\b`, 'g'), ' ');
  }
  const primaryArtist = artist.split(' ')[0] ?? artist;
  return `${t.replace(/\s+/g, ' ').trim()}|${primaryArtist}`;
}

function artistScore(query: string, artist: Artist): number {
  return rankEntity(query, { primary: normArtist(artist).a }, ARTIST_WEIGHTS);
}

function albumScore(query: string, album: Album): number {
  return rankEntity(query, { primary: normAlbum(album).a, secondary: normAlbum(album).b }, ALBUM_WEIGHTS);
}

/** Re-rank remote (Audius) results by name relevance so near-exact hits surface first. */
function rankRemote<T>(query: string, items: T[], nameOf: (item: T) => string, ceiling: number): T[] {
  if (items.length <= 1) return items;
  const scored = items.map((item, index) => ({
    item,
    // blend: relevance quality (0–1) dominates, API order breaks ties
    score: matchQuality(query, nameOf(item)) * ceiling + (items.length - index) / items.length,
  }));
  scored.sort((x, y) => y.score - x.score);
  return scored.map((s) => s.item);
}

function rankResults(query: string, results: SearchResults): RankedMatch[] {
  const rankedTracks = rankRemote(query, results.tracks, (tr) => tr.title, 1000);
  const rankedAlbums = rankRemote(query, results.albums, (al) => al.title, 800);
  const rankedArtists = rankRemote(query, results.artists, (ar) => ar.name, 900);
  return [
    ...rankedTracks.map((item) => ({ kind: 'track' as const, item, score: trackScore(query, item) })),
    ...rankedArtists.map((item) => ({ kind: 'artist' as const, item, score: artistScore(query, item) })),
    ...rankedAlbums.map((item) => ({ kind: 'album' as const, item, score: albumScore(query, item) })),
  ];
}

export function searchMatches(input: string, remote?: SearchResults): RankedMatch[] {
  const query = normalizeText(input);
  if (!query) return [];

  // A6 determinism: ranked order is a pure function of (query, result set);
  // the sort is stable and the tier-gate + POP inputs are immutable, so the
  // same query + snapshot always yields the identical ordering.
  const local: RankedMatch[] = [];
  for (const item of libraryStore.tracks) {
    const score = trackScore(query, item);
    if (score > 0) local.push({ kind: 'track', item, score });
  }
  for (const item of libraryStore.artists) {
    const score = artistScore(query, item);
    if (score > 0) local.push({ kind: 'artist', item, score });
  }
  for (const item of libraryStore.albums) {
    const score = albumScore(query, item);
    if (score > 0) local.push({ kind: 'album', item, score });
  }
  const online = remote ? rankResults(query, remote) : [];
  const onlineKinds = new Set(online.map((match) => match.kind));
  const seen = new Set<string>();
  // Local strong hits (>= exact name score) surface even when online results exist;
  // fuzzy local hits stay but rank by score alongside remote ones.
  const ranked = [
    ...online,
    ...local.filter((match) => !onlineKinds.has(match.kind) || match.score >= TRACK_WEIGHTS.exact),
  ].filter((match) => {
    const key = `${match.kind}:${match.item.id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).sort((a, b) => b.score - a.score);
  // Near-duplicate fold: the same recording (canonical title + primary
  // artist) shows once — karaoke/cover/alternate versions already scored
  // lower and drop out of the shelf instead of crowding the perfect song.
  const canonSeen = new Set<string>();
  return ranked.filter((match) => {
    if (match.kind !== 'track') return true;
    const key = canonicalKey(match.item);
    if (canonSeen.has(key)) return false;
    canonSeen.add(key);
    return true;
  });
}

/**
 * Instant best-guess top card: while the network round-trip is still in
 * flight, the strongest local/library match (which includes every song
 * seen in earlier searches) becomes the top result immediately, then
 * yields to the server's top result once it lands.
 */
export function instantTopResult(query: string): TopResult | null {
  const matches = searchMatches(query);
  const best = matches[0];
  if (!best) return null;
  if (best.kind === 'track' && best.score >= TRACK_WEIGHTS.prefix) {
    return {
      kind: 'song',
      name: best.item.title,
      typeLabel: 'Song',
      // Card renders "{typeLabel} • {subtitle}" — artist only here.
      subtitle: best.item.artist,
      artist: best.item.artist,
      artistBrowseId: '',
      browseId: best.item.albumId ?? '',
      videoId: best.item.videoId,
      playlistId: '',
      artworkUrl: best.item.artworkUrl,
    };
  }
  if (best.kind === 'artist' && best.score >= ARTIST_WEIGHTS.prefix) {
    return {
      kind: 'artist',
      name: best.item.name,
      typeLabel: 'Artist',
      // Card renders "{typeLabel} • {subtitle}": no duplicated type word.
      subtitle: '',
      artist: best.item.name,
      artistBrowseId: best.item.id,
      browseId: best.item.id,
      videoId: '',
      playlistId: '',
      artworkUrl: best.item.artworkUrl,
    };
  }
  return null;
}

/** YouTube Music's own "Top result" for a query (backend `yt_search_top_result`). */
export interface TopResult {
  kind: 'artist' | 'album' | 'song' | 'video' | 'playlist';
  name: string;
  typeLabel: string;
  subtitle: string;
  artist: string;
  artistBrowseId: string;
  browseId: string;
  videoId: string;
  playlistId: string;
  artworkUrl: string;
}

export interface PlaylistResult {
  id: string;
  title: string;
  author: string;
  trackCountText: string;
  artworkUrl: string;
}

const TOP_CACHE_MAX = 64;
const topResultCache = new Map<string, TopResult | null>();
const playlistResultCache = new Map<string, PlaylistResult[]>();
const searchResultsCache = new Map<string, SearchResults>();

function touchLru<T>(cache: Map<string, T>, key: string): T | undefined {
  if (!cache.has(key)) return undefined;
  const val = cache.get(key) as T;
  cache.delete(key);
  cache.set(key, val);
  return val;
}

function setLru<T>(cache: Map<string, T>, key: string, value: T) {
  cache.delete(key);
  if (cache.size >= TOP_CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, value);
}

export function peekTopResult(query: string): TopResult | null | undefined {
  return touchLru(topResultCache, query);
}

export function peekPlaylistResults(query: string, limit: number): PlaylistResult[] | undefined {
  return touchLru(playlistResultCache, `${query}|${limit}`);
}

export async function fetchTopResult(query: string): Promise<TopResult | null> {
  const hit = touchLru(topResultCache, query);
  if (hit !== undefined) return hit;
  const res = (await ipcInvoke<TopResult | null>('yt_search_top_result', { query })) ?? null;
  setLru(topResultCache, query, res);
  return res;
}

export async function fetchPlaylistResults(query: string, limit: number): Promise<PlaylistResult[]> {
  const key = `${query}|${limit}`;
  const hit = touchLru(playlistResultCache, key);
  if (hit !== undefined) return hit;
  const res = await ipcInvoke<PlaylistResult[]>('yt_search_playlists', { query, limit });
  const mapped = Array.isArray(res) ? res.filter((p) => p.id) : [];
  setLru(playlistResultCache, key, mapped);
  return mapped;
}

/** Turns the top result into the app's own entity so it opens/plays like any other result. */
export function topResultEntity(top: TopResult, results: SearchResults): SearchResult | null {
  if (top.kind === 'artist') {
    const item = results.artists.find((a) => a.id === top.browseId) ??
      mapYtArtist({ kind: 'artist', name: top.name, artist: '', subtitle: top.subtitle, browseId: top.browseId, playlistId: '', artworkUrl: top.artworkUrl });
    return { kind: 'artist', item };
  }
  if (top.kind === 'album') {
    const item = results.albums.find((a) => a.id === top.browseId) ??
      mapYtAlbum({ kind: 'album', name: top.name, artist: top.artist, subtitle: top.subtitle, browseId: top.browseId, playlistId: '', artworkUrl: top.artworkUrl });
    return { kind: 'album', item };
  }
  if ((top.kind === 'song' || top.kind === 'video') && top.videoId) {
    const item = results.tracks.find((t) => t.videoId === top.videoId) ??
      mapYtTrack({ videoId: top.videoId, title: top.name, artist: top.artist, album: '', artworkUrl: top.artworkUrl, durationSeconds: parseDuration(top.subtitle), albumBrowseId: '' });
    return { kind: 'track', item };
  }
  return null;
}

function parseDuration(subtitle: string): number {
  const m = subtitle.match(/(?:^|\s)(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s|$)/);
  if (!m) return 0;
  return m[3] ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : Number(m[1]) * 60 + Number(m[2]);
}

export function peekSearchResults(query: string, limits: Record<keyof SearchResults, number>): SearchResults | undefined {
  return touchLru(searchResultsCache, `${query}|${limits.tracks}|${limits.albums}|${limits.artists}`);
}

export async function fetchSearchResults(query: string, limits: Record<keyof SearchResults, number>): Promise<SearchResults> {
  const key = `${query}|${limits.tracks}|${limits.albums}|${limits.artists}`;
  const hit = touchLru(searchResultsCache, key);
  if (hit !== undefined) return hit;
  const [tracks, albums, artists] = await Promise.all([
    ipcInvoke<Parameters<typeof mapYtTrack>[0][]>('yt_search_songs', { query, limit: limits.tracks }),
    ipcInvoke<Parameters<typeof mapYtAlbum>[0][]>('yt_search_albums', { query, limit: limits.albums }),
    ipcInvoke<Parameters<typeof mapYtArtist>[0][]>('yt_search_artists', { query, limit: limits.artists }),
  ]);
  // Stash the catalog play counts before mapping drops them.
  if (Array.isArray(tracks)) rememberPopularity(tracks);
  const mapped: SearchResults = {
    tracks: Array.isArray(tracks) ? tracks.map(mapYtTrack) : [],
    albums: Array.isArray(albums) ? albums.map(mapYtAlbum) : [],
    artists: Array.isArray(artists) ? artists.filter((artist) => artist.browseId).map(mapYtArtist) : [],
  };
  setLru(searchResultsCache, key, mapped);
  return mapped;
}

export function rememberSearchResults(results: SearchResults) {
  libraryStore.upsertTracks(results.tracks);
  libraryStore.upsertAlbums(results.albums);
  libraryStore.upsertArtists(results.artists);
}

/* ─── autocomplete suggestions ──────────────────────────────── */

export interface SearchSuggestion {
  text: string;
  kind: 'query' | 'history' | 'completion';
}

const SUGGEST_CACHE_MAX = 96;
const suggestionCache = new Map<string, SearchSuggestion[]>();

/** Local history suggestions first, remote completions blended in (deduped, capped). */
export function buildSuggestions(query: string, history: string[], remote: string[]): SearchSuggestion[] {
  const q = query.trim().toLowerCase();
  const out: SearchSuggestion[] = [];
  const seen = new Set<string>();
  // 1. History items that contain the typed text.
  for (const h of history) {
    const key = h.toLowerCase();
    if (q && !key.includes(q)) continue;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ text: h, kind: 'history' });
    if (out.length >= 4) break;
  }
  // 2. Remote completions (Audius track titles / popular queries).
  for (const r of remote) {
    const key = r.toLowerCase();
    if (seen.has(key)) continue;
    if (q && !key.includes(q) && !key.startsWith(q)) continue;
    seen.add(key);
    out.push({ text: r, kind: 'completion' });
    if (out.length >= 8) break;
  }
  // 3. The raw query itself (YTM always offers exactly what you typed).
  if (q && !seen.has(q)) {
    out.unshift({ text: query.trim(), kind: 'query' });
  }
  return out.slice(0, 8);
}

export async function fetchSuggestions(query: string): Promise<string[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  const hit = touchLru(suggestionCache, q);
  if (hit !== undefined) return hit.map((s) => s.text);
  try {
    const remote = await ipcInvoke<string[]>('yt_get_suggestions', { query: q });
    const list = Array.isArray(remote) ? remote.filter((s) => typeof s === 'string' && s.trim()) : [];
    // Cache the raw strings; history is blended at render time.
    suggestionCache.delete(q);
    if (suggestionCache.size >= SUGGEST_CACHE_MAX) {
      const oldest = suggestionCache.keys().next().value;
      if (oldest !== undefined) suggestionCache.delete(oldest);
    }
    suggestionCache.set(q, list.map((text) => ({ text, kind: 'completion' as const })));
    return list;
  } catch {
    return [];
  }
}

export function searchResultDetails(result: SearchResult) {
  if (result.kind === 'artist') {
    return { label: result.item.name, sub: t('searchBadgeArtist', 'Artist'), art: result.item.artworkUrl };
  }
  const { title, artist, artworkUrl } = result.item;
  const type = result.kind === 'track' ? t('searchBadgeSong', 'Song') : t('searchBadgeAlbum', 'Album');
  // Used as a standalone second line (Recent searches rows): "Song · artist"
  // is correct there. The Top-result card builds its own line from
  // typeLabel + subtitle and must never nest the type twice.
  return { label: title, sub: artist ? `${type} · ${artist}` : type, art: artworkUrl };
}

export function openSearchResult(result: SearchResult, query = '', tracks?: Track[]) {
  const { item } = result;
  // Rebuild the entry here so a ranked result does not persist a query-specific score.
  if (result.kind === 'track') {
    void libraryStore.recordSearchResult({ kind: 'track', item: result.item }, query);
    playTrackRadio(result.item);
  } else if (result.kind === 'album') {
    void libraryStore.recordSearchResult({ kind: 'album', item: result.item }, query);
    if (!libraryStore.albums.some((album) => album.id === item.id)) libraryStore.upsertAlbums([result.item]);
    goAlbum(item.id);
  } else {
    void libraryStore.recordSearchResult({ kind: 'artist', item: result.item }, query);
    if (!libraryStore.artists.some((artist) => artist.id === item.id)) libraryStore.upsertArtists([result.item]);
    goArtist(item.id);
  }
}
