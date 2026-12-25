/**
 * Discovery & search commands — the saavn-first implementation of the
 * desktop `yt_*` extractor surface. The desktop talks to YouTube Music via
 * InnerTube in Rust; AELOKIA Web serves the same UI from the JioSaavn
 * catalog (real recordings, full 320 kbps streams) with Audius as a
 * fallback for independent music, mapped 1:1 into the `BackendYt*`
 * contracts the frontend already understands.
 */
import type { Channel } from '../tauri/channel';
import {
  audius,
  artworkOf,
  homeShelves,
  mapArtistEntity,
  mapPlaylistEntity,
  mapTrack,
  type BackendYtHomeShelf,
  type BackendYtTrack,
  type GenreItem,
} from './audius';
import {
  artistNames,
  decodeEntities,
  mapSaavnAlbum,
  mapSaavnArtist,
  mapSaavnPlaylist,
  mapSaavnSong,
  saavn,
  saavnDownloadLadder,
  saavnHomeShelves,
} from './saavn';
import { ytmusic } from './ytmusic';
import { resolvePlayability } from './playability';
import { lsGet, lsSet } from './idb';
import { stats } from './stats';

const HOME_CACHE_KEY = 'homeShelvesCache';
const HOME_CACHE_TTL = 10 * 60 * 1000;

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

/** Bounded edit distance test — true when a and b differ by at most `max` edits. */
function levenshteinWithin(a: string, b: string, max: number): boolean {
  if (Math.abs(a.length - b.length) > max) return false;
  if (a === b) return true;
  let prev = new Array<number>(b.length + 1);
  let curr = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    let rowMin = curr[0];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      if (curr[j] < rowMin) rowMin = curr[j];
    }
    if (rowMin > max) return false;
    const swap = prev;
    prev = curr;
    curr = swap;
  }
  return prev[b.length] <= max;
}

function dedupeTracks(tracks: BackendYtTrack[]): BackendYtTrack[] {
  const seen = new Set<string>();
  return tracks.filter((t) => {
    if (!t.videoId || seen.has(t.videoId)) return false;
    seen.add(t.videoId);
    return true;
  });
}

/** Run both catalogs; resolve with whichever non-empty answer arrives. */
async function firstOf<T>(fns: Array<() => Promise<T[]>>, check: (v: T[]) => boolean = (v) => v.length > 0): Promise<T[]> {
  const tasks = fns.map((fn) => fn().catch(() => [] as T[]));
  const firstSettled = await Promise.all(tasks);
  for (const r of firstSettled) {
    if (check(r)) return r;
  }
  return [];
}

function bestSaavnImage(images?: Array<{ quality: string; link: string }>): string {
  if (!images?.length) return '';
  return (images.find((i) => i.quality === '500x500') ?? images[images.length - 1]).link;
}

export const dataCommands = {
  /* ─── home feed ─────────────────────────────────────── */

  async fetchHomeShelves(args: {
    maxShelves?: number;
    maxItemsPerShelf?: number;
    maxPages?: number;
    authenticated?: boolean;
  }): Promise<BackendYtHomeShelf[]> {
    try {
      // saavn (real hits) + Audius (independent + genre radio), merged; the
      // saavn shelves lead.
      const [saavnShelves, audiusShelves] = await Promise.all([
        saavnHomeShelves().catch(() => [] as BackendYtHomeShelf[]),
        homeShelves().catch(() => [] as BackendYtHomeShelf[]),
      ]);
      const seen = new Set<string>();
      const shelves = [...saavnShelves, ...audiusShelves].filter((s) => {
        if (!s.title || seen.has(s.title)) return false;
        seen.add(s.title);
        return Boolean(s.tracks?.length || s.trackCards?.length || s.entities?.length);
      });
      const cached = { at: Date.now(), shelves };
      lsSet(HOME_CACHE_KEY, cached);
      return shelves;
    } catch (err) {
      const cached = lsGet<{ at: number; shelves: BackendYtHomeShelf[] }>(HOME_CACHE_KEY, { at: 0, shelves: [] });
      if (cached.shelves.length > 0) return cached.shelves;
      throw err;
    }
  },

  async swrHomeShelves(args: { forceFresh: boolean }): Promise<BackendYtHomeShelf[] | null> {
    const cached = lsGet<{ at: number; shelves: BackendYtHomeShelf[] }>(HOME_CACHE_KEY, { at: 0, shelves: [] });
    if (!args.forceFresh && cached.shelves.length > 0 && Date.now() - cached.at < HOME_CACHE_TTL) {
      return cached.shelves;
    }
    if (cached.shelves.length === 0) return null;
    return cached.shelves;
  },

  /* ─── search ───────────────────────────────────────── */

  async searchSongs(args: { query: string; limit?: number }): Promise<BackendYtTrack[]> {
    if (!args.query?.trim()) return [];
    const limit = args.limit ?? 20;
    // saavn = the real recordings (The Weeknd, Arijit Singh, …); YouTube = the
    // global catalog (every song in the world, any language); Audius adds
    // independent music. All three run in parallel and merge — saavn first
    // (its 320 kbps masters win duplicate folds), YouTube next, Audius last.
    const [saavnTracks, audiusTracks, ytTracks] = await Promise.all([
      saavn.searchSongs(args.query, limit).catch(() => []),
      audius.searchTracks(args.query, Math.ceil(limit / 2)).catch(() => []),
      ytmusic.searchSongs(args.query, Math.ceil(limit * 0.75)).catch(() => []),
    ]);
    return dedupeTracks([
      ...saavnTracks.map(mapSaavnSong),
      ...ytTracks,
      ...audiusTracks.map(mapTrack),
    ]).slice(0, limit);
  },

  async searchArtists(args: { query: string; limit?: number }) {
    if (!args.query?.trim()) return [];
    const limit = args.limit ?? 8;
    const [saavnArtists, audiusArtists, ytArtists] = await Promise.all([
      saavn.searchArtists(args.query, limit).catch(() => []),
      audius.searchUsers(args.query, Math.ceil(limit / 2)).catch(() => []),
      ytmusic.searchArtists(args.query, Math.ceil(limit / 2)).catch(() => []),
    ]);
    // Ids from the catalogs can collide (plain strings); the first
    // (saavn — the real artist) wins, and keyed {#each} never sees a dup.
    const seen = new Set<string>();
    const merged = [
      ...saavnArtists.map(mapSaavnArtist),
      ...ytArtists,
      ...audiusArtists.map(mapArtistEntity),
    ].filter((a) => {
      const key = a.browseId ?? a.playlistId ?? a.name;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    return merged.slice(0, limit);
  },

  async searchAlbums(args: { query: string; limit?: number }) {
    if (!args.query?.trim()) return [];
    const limit = args.limit ?? 8;
    const [saavnAlbums, audiusAlbums, ytAlbums] = await Promise.all([
      saavn.searchAlbums(args.query, limit).catch(() => []),
      audius.searchPlaylists(args.query, Math.ceil(limit / 2)).catch(() => []),
      ytmusic.searchAlbums(args.query, Math.ceil(limit / 2)).catch(() => []),
    ]);
    const audiusEntities = audiusAlbums.filter((p) => p.is_album).map(mapPlaylistEntity);
    const seen = new Set<string>();
    const merged = [
      ...saavnAlbums.map(mapSaavnAlbum),
      ...ytAlbums,
      ...audiusEntities,
    ].filter((a) => {
      const key = a.browseId ?? a.playlistId ?? a.name;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    return merged.slice(0, limit);
  },

  async searchPlaylists(args: { query: string; limit?: number }): Promise<PlaylistResult[]> {
    if (!args.query?.trim()) return [];
    const limit = args.limit ?? 8;
    const [saavnPls, audiusPls, ytPls] = await Promise.all([
      saavn.searchPlaylists(args.query, limit).catch(() => []),
      audius.searchPlaylists(args.query, Math.ceil(limit / 2)).catch(() => []),
      ytmusic.searchPlaylists(args.query, Math.ceil(limit / 2)).catch(() => []),
    ]);
    const out: PlaylistResult[] = saavnPls.map((p) => ({
      id: p.id,
      title: p.name || 'Playlist',
      author: p.artists?.[0]?.name ?? p.user ?? 'JioSaavn',
      trackCountText: `${p.songCount ?? p.songs?.length ?? 0} songs`,
      artworkUrl: (p.image && p.image.length ? (p.image.find((i) => i.quality === '500x500') ?? p.image[p.image.length - 1]).link : ''),
    }));
    for (const p of ytPls) {
      if (out.length >= limit) break;
      out.push({
        id: p.id,
        title: p.title || 'Playlist',
        author: p.author || 'YouTube Music',
        trackCountText: p.trackCountText || 'YouTube playlist',
        artworkUrl: p.artworkUrl ?? '',
      });
    }
    for (const p of audiusPls) {
      if (p.is_album) continue;
      if (out.length >= limit) break;
      out.push({
        id: p.id,
        title: p.playlist_name || 'Playlist',
        author: p.user?.name || p.user?.handle || 'Audius',
        trackCountText: `${p.track_count ?? 0} tracks`,
        artworkUrl: artworkOf(p.artwork),
      });
    }
    return out.slice(0, limit);
  },

  async searchTopResult(args: { query: string }): Promise<TopResult | null> {
    const q = (args.query ?? '').trim();
    if (!q) return null;
    const lower = q.toLowerCase();
    // saavn first — the real artists and recordings live there; the YouTube
    // engine blends in so every song in the world can win the top card.
    const [saavnSongs, saavnArtists, saavnAlbums, ytSongs] = await Promise.all([
      saavn.searchSongs(q, 10).catch(() => []),
      saavn.searchArtists(q, 5).catch(() => []),
      saavn.searchAlbums(q, 5).catch(() => []),
      ytmusic.searchSongs(q, 10).catch(() => []),
    ]);
    // YouTube results join the candidate pool in the saavn shape (no play
    // counts on the YT search rows — text matching carries them).
    const ytPseudo = ytSongs.map((s) => ({
      id: '',
      ytVideoId: s.videoId,
      name: s.title,
      duration: String(s.durationSeconds ?? 0),
      primaryArtists: s.artist,
      playCount: 0,
      image: s.artworkUrl ? [{ quality: '500x500', link: s.artworkUrl }] : [],
    }));
    // Smart top-result guessing — token-level typo-tolerant matching plus
    // popularity and canonical-version preference, so "blinding ligths"
    // still lands on a popular recording of the song you meant, instead of
    // an obscure upload that happens to carry the same typo in its title.
    const tokenMatch = (token: string, words: string[]): number => {
      if (words.includes(token)) return 1;
      if (words.some((w) => w.startsWith(token))) return 0.8;
      if (words.some((w) => w.includes(token))) return 0.5;
      if (token.length >= 4 && words.some((w) => w.length >= 3 && levenshteinWithin(token, w, 2))) return 0.3;
      return 0;
    };
    const TOP_MARKERS = ['karaoke', 'instrumental', 'cover', 'live', 'remix', 'acoustic',
      'mashup', 'nightcore', 'tribute', 'remaster', 'remastered', 'version', 'edit', 'mix', 'bootleg'];
    const markerPenalty = (title: string): number => {
      let p = 0;
      for (const m of TOP_MARKERS) {
        if (title.startsWith(m)) continue; // intentional title word ("Live and Let Die")
        const re = new RegExp(`\\b${m}\\b`);
        if (re.test(title) && !re.test(lower)) p += 0.06;
      }
      return Math.min(p, 0.18);
    };
    const candidates = [...saavnSongs, ...ytPseudo].map((s) => {
      const title = decodeEntities(s.name || '').toLowerCase();
      const words = title.split(/\s+/).filter(Boolean);
      const tokens = lower.split(/\s+/).filter(Boolean);
      let text = 0;
      if (title === lower) text = 2.2;
      else if (title.startsWith(lower)) text = 1.8;
      else if (tokens.length && words.length) {
        let total = 0;
        let weakest = Infinity;
        let ok = true;
        for (const tk of tokens) {
          const sc = tokenMatch(tk, words);
          if (sc <= 0) { ok = false; break; }
          total += sc;
          if (sc < weakest) weakest = sc;
        }
        text = ok ? (tokens.length === 1 ? total : 0.6 * total + 0.4 * weakest * tokens.length) : 0;
      }
      const plays = Number(s.playCount) || 0;
      const popN = Math.min(1, Math.log10(plays + 1) / 9.5); // ~3B plays ≈ 1.0
      const score = text > 0 ? text * (0.55 + 0.45 * popN) - markerPenalty(title) : 0;
      return { s, plays, score };
    });
    const pool = candidates.filter((c) => c.score > 0).sort((a, b) => b.score - a.score);
    // §1.1 playability gate: the Top result must be the highest-popularity
    // candidate that can actually START. Probe the top 3 (bounded, so the
    // search latency budget survives): each probe resolves the candidate's
    // stream URL with a hard timeout. saavn/Audius ids resolve natively;
    // YouTube ids go through the resolve ladder. The first candidate that
    // produces a URL wins; if none of the top 3 resolve we still show the
    // best-scored one (the player's full chain with query-variant expansion
    // gets a final chance at click time — the card is not marked dead).
    const playableOf = (s: typeof pool[number]['s']): Promise<boolean> => {
      const vid = (s as { ytVideoId?: string }).ytVideoId ?? (s.id ? `S_${s.id}` : '');
      if (!vid) return Promise.resolve(false);
      return resolvePlayability(vid, async () => {
        if (vid.startsWith('S_')) {
          const song = await saavn.song(vid.slice(2)).catch(() => null);
          const ladder = song ? saavnDownloadLadder(song as { downloadUrl?: Array<{ quality: string; link: string }> }) : [];
          return { state: ladder.length ? 'playable' : 'unavailable', stage: 'saavn-ladder', reason: ladder.length ? undefined : 'no saavn url' };
        }
        const st = await ytmusic.resolveStream(vid).then(() => true, () => false);
        return { state: st ? 'playable' : 'unavailable', stage: 'yt-ladder', reason: st ? undefined : 'yt ladder empty' };
      }).then((e) => e.state === 'playable' || e.state === 'preview');
    };
    let bestSaavnSong: typeof pool[number]['s'] | null = pool[0]?.s ?? null;
    for (const cand of pool.slice(0, 3)) {
      const ok = await Promise.race([
        playableOf(cand.s),
        new Promise<boolean>((r) => setTimeout(() => r(false), 400)),
      ]).catch(() => false);
      if (ok) { bestSaavnSong = cand.s; break; }
    }
    // Exact artist match wins — but only when the artist is genuinely famous.
    // Cover bands name themselves after hit songs ("Shape of You" the artist
    // has ~1.2k followers); when a strong song match exists, only a major
    // artist (≥50k followers) outranks it. The search listing has no
    // follower counts, so the exact match is verified via the artist detail
    // endpoint.
    const exactSaavnArtist = saavnArtists.find((a) => decodeEntities(a.name).toLowerCase() === lower);
    let artistWins = false;
    if (exactSaavnArtist) {
      const exactSong = decodeEntities(bestSaavnSong?.name || '').toLowerCase() === lower;
      if (!exactSong) {
        artistWins = true;
      } else {
        const detail = await saavn.artist(exactSaavnArtist.id).catch(() => null);
        const followers = Number(detail?.followerCount) || 0;
        artistWins = followers >= 50_000;
      }
    }
    if (exactSaavnArtist && artistWins) {
      const artistName = decodeEntities(exactSaavnArtist.name || q);
      // §1.1 intent detection: an artist query surfaces that artist's
      // MOST POPULAR PLAYABLE SONG as the Top result (not an artist card).
      // artistSongs returns popularity-sorted songs; the gate below picks
      // the first one that resolves, mirroring the song-candidate gate.
      const artistTop = await saavn.artistSongs(exactSaavnArtist.id).catch(() => []);
      const ranked = artistTop
        .map((s) => ({ s, plays: Number(s.playCount) || 0 }))
        .sort((a, b) => b.plays - a.plays);
      for (const { s } of ranked.slice(0, 3)) {
        const ok = await resolvePlayability(`S_${s.id}`, async () => {
          const song = await saavn.song(s.id).catch(() => null);
          const ladder = song ? saavnDownloadLadder(song as { downloadUrl?: Array<{ quality: string; link: string }> }) : [];
          return { state: ladder.length ? 'playable' : 'unavailable', stage: 'saavn-ladder', reason: ladder.length ? undefined : 'no url' };
        }).then((e) => e.state === 'playable').catch(() => false);
        if (ok) {
          const artistStr = decodeEntities(artistNames(s.primaryArtists, s.featuredArtists) || artistName);
          const img = s.image?.find((i) => i.quality === '500x500')?.link ?? s.image?.[s.image.length - 1]?.link ?? '';
          return {
            kind: 'song',
            name: decodeEntities(s.name || q),
            typeLabel: 'Song',
            subtitle: artistStr,
            artist: artistStr,
            artistBrowseId: exactSaavnArtist.id,
            browseId: s.album?.id ?? '',
            videoId: `S_${s.id}`,
            playlistId: '',
            artworkUrl: img,
          };
        }
      }
      // Artist's songs unresolvable (rare): the artist card is the honest
      // fallback — still a real, working navigation target.
      const img = exactSaavnArtist.image?.find((i) => i.quality === '500x500')?.link ?? exactSaavnArtist.image?.[exactSaavnArtist.image.length - 1]?.link ?? '';
      return {
        kind: 'artist',
        name: artistName,
        typeLabel: 'Artist',
        subtitle: '',
        artist: artistName,
        artistBrowseId: exactSaavnArtist.id,
        browseId: exactSaavnArtist.id,
        videoId: '',
        playlistId: '',
        artworkUrl: img,
      };
    }
    // YouTube artist: when the query is an artist the regional catalogs
    // missed, the global catalog's exact artist wins the top card.
    if (!exactSaavnArtist) {
      const ytArtists = await ytmusic.searchArtists(q, 5).catch(() => []);
      const exactYt = ytArtists.find((a) => (a.name || '').toLowerCase() === lower);
      if (exactYt) {
        const exactSong = decodeEntities(bestSaavnSong?.name || '').toLowerCase() === lower;
        if (!exactSong) {
          return {
            kind: 'artist',
            name: exactYt.name,
            typeLabel: 'Artist',
            subtitle: '',
            artist: exactYt.name,
            artistBrowseId: exactYt.browseId,
            browseId: exactYt.browseId,
            videoId: '',
            playlistId: '',
            artworkUrl: exactYt.artworkUrl ?? '',
          };
        }
      }
    }
    if (bestSaavnSong) {
      const isYt = Boolean((bestSaavnSong as { ytVideoId?: string }).ytVideoId);
      const artistStr = typeof bestSaavnSong.primaryArtists === 'string'
        ? decodeEntities(bestSaavnSong.primaryArtists)
        : Array.isArray(bestSaavnSong.primaryArtists)
          ? bestSaavnSong.primaryArtists.map((a) => decodeEntities(a.name)).join(', ')
          : '';
      const artistId = Array.isArray(bestSaavnSong.primaryArtists) ? bestSaavnSong.primaryArtists[0]?.id ?? '' : '';
      const img = bestSaavnSong.image?.find((i) => i.quality === '500x500')?.link ?? bestSaavnSong.image?.[bestSaavnSong.image.length - 1]?.link ?? '';
      return {
        kind: 'song',
        name: decodeEntities(bestSaavnSong.name || q),
        typeLabel: 'Song',
        // Metadata line renders "{typeLabel} • {subtitle}": subtitle must
        // carry artist/duration only — a type word here duplicates the label.
        subtitle: artistStr,
        artist: artistStr,
        artistBrowseId: artistId,
        browseId: bestSaavnSong.album?.id ?? '',
        videoId: isYt ? (bestSaavnSong as { ytVideoId?: string }).ytVideoId : `S_${bestSaavnSong.id}`,
        playlistId: '',
        artworkUrl: img,
      };
    }
    if (saavnAlbums[0]) {
      const al = saavnAlbums[0];
      const artistStr = decodeEntities(
        typeof al.primaryArtists === 'string'
          ? al.primaryArtists
          : Array.isArray(al.primaryArtists)
            ? al.primaryArtists.map((a) => a.name).join(', ')
            : (al.artists ?? []).map((a) => a.name).join(', '),
      );
      const img = al.image?.find((i) => i.quality === '500x500')?.link ?? al.image?.[al.image.length - 1]?.link ?? '';
      return {
        kind: 'album',
        name: decodeEntities(al.name || q),
        typeLabel: 'Album',
        // "{typeLabel} • {subtitle}" render: artist only, never "Album · …".
        subtitle: artistStr,
        artist: artistStr,
        artistBrowseId: '',
        browseId: al.id,
        videoId: '',
        playlistId: al.id,
        artworkUrl: img,
      };
    }
    // Audius fallback for independent music.
    const [tracks, users, playlists] = await Promise.all([
      audius.searchTracks(q, 10).catch(() => []),
      audius.searchUsers(q, 5).catch(() => []),
      audius.searchPlaylists(q, 8).catch(() => []),
    ]);
    // Exact artist name wins the top slot.
    const exactArtist = users.find((u) => (u.name || u.handle || '').toLowerCase() === lower);
    if (exactArtist) {
      return {
        kind: 'artist',
        name: exactArtist.name || exactArtist.handle || q,
        typeLabel: 'Artist',
        subtitle: '',
        artist: exactArtist.name || exactArtist.handle || '',
        artistBrowseId: exactArtist.id,
        browseId: exactArtist.id,
        videoId: '',
        playlistId: '',
        artworkUrl: ((exactArtist.profile_picture ?? {}) as Record<string, string>)['1000x1000'] ||
          ((exactArtist.profile_picture ?? {}) as Record<string, string>)['480x480'] || '',
      };
    }
    // Otherwise the best track: exact title, then prefix, then first result.
    const bestTrack =
      tracks.find((t) => (t.title || '').toLowerCase() === lower) ??
      tracks.find((t) => (t.title || '').toLowerCase().startsWith(lower)) ??
      tracks[0];
    if (bestTrack) {
      const artistName = bestTrack.user?.name || bestTrack.user?.handle || '';
      return {
        kind: 'song',
        name: bestTrack.title || q,
        typeLabel: 'Song',
        // "{typeLabel} • {subtitle}" render: artist only, never "Song · …".
        subtitle: artistName,
        artist: artistName,
        artistBrowseId: bestTrack.user?.id ?? '',
        browseId: '',
        videoId: bestTrack.id,
        playlistId: '',
        artworkUrl: artworkOf(bestTrack.artwork),
      };
    }
    // Artist whose name merely contains the query (e.g. "emin" → "Eminence").
    const partialArtist = users.find((u) => (u.name || u.handle || '').toLowerCase().includes(lower));
    if (partialArtist) {
      return {
        kind: 'artist',
        name: partialArtist.name || partialArtist.handle || q,
        typeLabel: 'Artist',
        subtitle: '',
        artist: partialArtist.name || partialArtist.handle || '',
        artistBrowseId: partialArtist.id,
        browseId: partialArtist.id,
        videoId: '',
        playlistId: '',
        artworkUrl: ((partialArtist.profile_picture ?? {}) as Record<string, string>)['480x480'] || '',
      };
    }
    const bestPlaylist =
      playlists.find((p) => (p.playlist_name || '').toLowerCase() === lower) ??
      playlists.find((p) => (p.playlist_name || '').toLowerCase().startsWith(lower)) ??
      playlists[0];
    if (bestPlaylist) {
      return {
        kind: 'playlist',
        name: bestPlaylist.playlist_name || q,
        typeLabel: 'Playlist',
        subtitle: `Playlist · ${bestPlaylist.track_count ?? 0} tracks`,
        artist: bestPlaylist.user?.name || bestPlaylist.user?.handle || '',
        artistBrowseId: bestPlaylist.user?.id ?? '',
        browseId: bestPlaylist.id,
        videoId: '',
        playlistId: bestPlaylist.id,
        artworkUrl: artworkOf(bestPlaylist.artwork),
      };
    }
    return null;
  },

  async getSuggestions(args: { query: string }): Promise<string[]> {
    const q = (args.query ?? '').trim();
    if (q.length < 2) return [];
    // Suggestions blend YouTube's own autocomplete (typo-correcting), saavn
    // song titles + artist names (the real hits) and Audius titles, prefix-
    // ranked, deduped, capped at 8 like YTM autocomplete.
    const lower = q.toLowerCase();
    try {
      const [saavnSongs, saavnArtists, audiusTracks, ytSuggest] = await Promise.all([
        saavn.searchSongs(q, 8).catch(() => []),
        saavn.searchArtists(q, 4).catch(() => []),
        audius.searchTracks(q, 6).catch(() => []),
        ytmusic.suggest(q).catch(() => []),
      ]);
      const seen = new Set<string>([lower]);
      const out: string[] = [];
      const push = (s: string | undefined | null) => {
        const v = (s ?? '').trim();
        if (!v || v.length > 64) return;
        const key = v.toLowerCase();
        if (seen.has(key)) return;
        seen.add(key);
        out.push(v);
      };
      const prefixes: string[] = [];
      const contains: string[] = [];
      const add = (text: string | undefined) => {
        const v = (text ?? '').trim();
        if (!v) return;
        (v.toLowerCase().startsWith(lower) ? prefixes : contains).push(v);
      };
      for (const s of ytSuggest) add(s);
      for (const s of saavnSongs) {
        add(decodeEntities(s.name));
        if (typeof s.primaryArtists === 'string') add(decodeEntities(s.primaryArtists));
      }
      for (const a of saavnArtists) add(decodeEntities(a.name));
      for (const t of audiusTracks) {
        add(t.title);
        add(t.user?.name || t.user?.handle);
      }
      for (const s of [...prefixes, ...contains]) {
        push(s);
        if (out.length >= 8) break;
      }
      return out;
    } catch {
      return [];
    }
  },

  /* ─── artist pages ─────────────────────────────────── */

  async fetchArtistPage(args: { browseId: string; updates?: Channel<unknown> }): Promise<{
    name?: string;
    description?: string;
    monthlyListeners?: string;
    bannerUrl?: string;
    songs?: BackendYtTrack[];
    shelves?: Array<{ title: string; subtitle?: string; tracks?: BackendYtTrack[]; entities?: unknown[] }>;
    channelId?: string;
    subscribed?: boolean;
  } | null> {
    const id = args.browseId;
    if (!id) return null;
    const send = (u: unknown) => {
      try {
        (args.updates as Channel<unknown> | undefined)?.emit?.(u);
      } catch {
        /* channel closed */
      }
    };
    // YouTube artist (UC…): the global catalog's artist page.
    if (/^UC[A-Za-z0-9_-]{10,}$/.test(id)) {
      const page = await ytmusic.browse(id).catch(() => null);
      if (page && page.tracks.length) {
        const tracks = dedupeTracks(page.tracks);
        send({ kind: 'preview', data: { name: page.title, songs: tracks.slice(0, 5) } });
        send({ kind: 'songs', data: tracks });
        return {
          name: page.title,
          description: page.description || '',
          monthlyListeners: 'YouTube Artist',
          bannerUrl: tracks[0]?.artworkUrl ?? '',
          songs: tracks,
          shelves: [{ title: 'Songs', tracks: tracks.slice(0, 24), entities: [] }],
          channelId: id,
          subscribed: false,
        };
      }
      return null;
    }
    // saavn artist: real top songs, follower count, bio. Audius is the
    // fallback when the id is not a saavn artist.
    const saavnArtist = await saavn.artist(id).catch(() => null);
    if (saavnArtist?.id) {
      const topSongs = await saavn.artistSongs(id, 1).catch(() => []);
      const mapped = dedupeTracks(topSongs.map(mapSaavnSong));
      send({ kind: 'preview', data: { name: saavnArtist.name, songs: mapped.slice(0, 5) } });
      const [albums, moreSongs] = await Promise.all([
        saavn.artistAlbums(id, 1).catch(() => []),
        topSongs.length >= 30 ? [] : saavn.artistSongs(id, 2).catch(() => []),
      ]);
      const allSongs = dedupeTracks([...mapped, ...moreSongs.map(mapSaavnSong)]);
      const albumEntities = albums.slice(0, 12).map(mapSaavnAlbum);
      const followers = Number(saavnArtist.followerCount) || 0;
      const shelves = [
        ...(albumEntities.length ? [{ title: 'Albums', tracks: [], entities: albumEntities }] : []),
        { title: 'Songs', tracks: allSongs.slice(0, 24), entities: [] },
      ];
      const result = {
        name: saavnArtist.name,
        description: saavnArtist.bio?.slice(0, 600) ?? '',
        monthlyListeners: followers > 0 ? `${followers.toLocaleString('en-US')} followers` : 'Artist',
        bannerUrl: bestSaavnImage(saavnArtist.image),
        songs: allSongs,
        shelves,
        channelId: id,
        subscribed: false,
      };
      send({ kind: 'songs', data: allSongs });
      return result;
    }
    // Audius fallback.
    const tracks = await audius.userTracks(id, 20, 'plays').catch(() => []);
    const mapped = dedupeTracks(tracks.map(mapTrack));
    const first = mapped[0];
    const name = first?.artist || 'Artist';
    send({ kind: 'preview', data: { name, songs: mapped.slice(0, 5) } });
    const [userPlaylists, allTracks] = await Promise.all([
      audius.userPlaylists(id).catch(() => []),
      audius.userTracks(id, 20, 'date').catch(() => [] as never[]),
    ]);
    const releases = dedupeTracks(allTracks.map(mapTrack));
    const albumEntities = userPlaylists
      .filter((p) => p.is_album)
      .slice(0, 10)
      .map(mapPlaylistEntity);
    const singles = releases.slice(0, 10).map((t) => ({
      kind: 'album',
      name: t.album || t.title,
      artist: t.artist,
      subtitle: `Single · ${t.artist}`,
      browseId: t.albumBrowseId || t.videoId,
      playlistId: t.videoId,
      artworkUrl: t.artworkUrl,
    }));
    const shelves = [
      { title: 'Albums', tracks: [], entities: albumEntities },
      { title: 'Singles & Releases', tracks: releases.slice(0, 12), entities: [] },
      ...(singles.length > 0 ? [{ title: 'Popular Releases', tracks: [], entities: singles }] : []),
    ];
    const result = {
      name,
      description: '',
      monthlyListeners: 'Audius Artist',
      bannerUrl: first?.artworkUrl ?? '',
      songs: mapped,
      shelves,
      channelId: id,
      subscribed: false,
    };
    send({ kind: 'songs', data: mapped });
    return result;
  },

  async artworkLookupArtistBanner(args: { artist: string; trackTitles: string[] }): Promise<string | null> {
    try {
      const users = await audius.searchUsers(args.artist || '', 3);
      const cover = users[0]?.cover_photo;
      const url = artworkOf(cover);
      return url || null;
    } catch {
      return null;
    }
  },

  async resolveArtistBrowseId(args: { name?: string } | { artist?: string }): Promise<string | null> {
    const name = (args as { name?: string }).name ?? (args as { artist?: string }).artist ?? '';
    if (!name.trim()) return null;
    // saavn first — mainstream artists resolve there.
    try {
      const artists = await saavn.searchArtists(name, 5);
      const exact = artists.find((a) => (a.name || '').trim().toLowerCase() === name.trim().toLowerCase());
      if (exact) return exact.id;
    } catch {
      /* fall through */
    }
    try {
      const users = await audius.searchUsers(name, 5);
      const exact = users.find((u) => (u.name || '').trim().toLowerCase() === name.trim().toLowerCase());
      return (exact ?? users[0])?.id ?? null;
    } catch {
      return null;
    }
  },

  /* ─── albums & playlists ───────────────────────────── */

  async browseAlbum(args: { browseId: string; limit?: number }): Promise<{
    browseId: string;
    title: string;
    artist: string;
    artworkUrl: string;
    year: string;
    tracks: BackendYtTrack[];
  } | null> {
    // YouTube album (MP…): the global catalog's release tracklist.
    if (/^MP/.test(args.browseId)) {
      const album = await ytmusic.browse(args.browseId).catch(() => null);
      if (album && album.tracks.length) {
        const tracks = dedupeTracks(album.tracks).map((t) => ({ ...t, albumBrowseId: args.browseId }));
        return {
          browseId: args.browseId,
          title: album.title || 'Album',
          artist: album.author || '',
          artworkUrl: tracks[0]?.artworkUrl ?? '',
          year: '',
          tracks: tracks.slice(0, args.limit ?? 100),
        };
      }
      return null;
    }
    // saavn album (real tracklists with year + label).
    const saavnAlbum = await saavn.album(args.browseId).catch(() => null);
    if (saavnAlbum?.album?.id) {
      const { album, songs } = saavnAlbum;
      const artistStr = typeof album.primaryArtists === 'string'
        ? album.primaryArtists
        : Array.isArray(album.primaryArtists)
          ? album.primaryArtists.map((a) => a.name).join(', ')
          : (album.artists ?? []).map((a) => a.name).join(', ');
      return {
        browseId: album.id,
        title: album.name || 'Album',
        artist: artistStr,
        artworkUrl: bestSaavnImage(album.image),
        year: album.year || '',
        tracks: dedupeTracks(songs.map(mapSaavnSong)).slice(0, args.limit ?? 100),
      };
    }
    const rows = await audius.playlist(args.browseId).catch(() => []);
    const pl = rows[0];
    if (!pl) return null;
    const tracks = dedupeTracks((pl.tracks ?? []).map(mapTrack)).map((t) => ({
      ...t,
      album: t.album || pl.playlist_name,
      albumBrowseId: t.albumBrowseId || pl.id,
    }));
    return {
      browseId: pl.id,
      title: pl.playlist_name || 'Album',
      artist: pl.user?.name || pl.user?.handle || '',
      artworkUrl: artworkOf(pl.artwork) || tracks[0]?.artworkUrl || '',
      year: String(pl.release_date ? new Date(pl.release_date).getFullYear() : 0),
      tracks: tracks.slice(0, args.limit ?? 100),
    };
  },

  async swrPlaylistDetail(args: { id: string; forceFresh: boolean }): Promise<{
    id: string;
    title: string;
    author: string;
    artworkUrl: string;
    tracks: BackendYtTrack[];
  } | null> {
    // YouTube playlist (VL/PL/RD/OL ids) — the global catalog.
    if (/^(VL|PL|RD|OL)/.test(args.id)) {
      const pl = await ytmusic.browse(args.id).catch(() => null);
      if (pl && pl.tracks.length) {
        return {
          id: args.id,
          title: pl.title || 'Playlist',
          author: pl.author || 'YouTube Music',
          artworkUrl: (pl.tracks[0] as { artworkUrl?: string })?.artworkUrl ?? '',
          tracks: dedupeTracks(pl.tracks),
        };
      }
      return null;
    }
    // saavn playlist first.
    const spl = await saavn.playlist(args.id).catch(() => null);
    if (spl?.id) {
      const songs = spl.songs ?? [];
      return {
        id: spl.id,
        title: spl.name || 'Playlist',
        author: spl.artists?.[0]?.name ?? spl.user ?? 'JioSaavn',
        artworkUrl: bestSaavnImage(spl.image),
        tracks: dedupeTracks(songs.map(mapSaavnSong)),
      };
    }
    const rows = await audius.playlist(args.id).catch(() => []);
    const pl = rows[0];
    if (!pl) return null;
    return {
      id: pl.id,
      title: pl.playlist_name || 'Playlist',
      author: pl.user?.name || pl.user?.handle || 'Audius',
      artworkUrl: artworkOf(pl.artwork),
      tracks: dedupeTracks((pl.tracks ?? []).map(mapTrack)),
    };
  },

  async fetchPlaylist(args: { playlistId: string }): Promise<BackendYtHomeShelf[]> {
    // YouTube playlist (VL/PL/RD/OL ids) — the global catalog.
    if (/^(VL|PL|RD|OL)/.test(args.playlistId)) {
      const pl = await ytmusic.browse(args.playlistId).catch(() => null);
      if (pl && pl.tracks.length) {
        return [{ title: pl.title || 'Playlist', tracks: dedupeTracks(pl.tracks) }];
      }
      return [];
    }
    // saavn playlist first.
    const spl = await saavn.playlist(args.playlistId).catch(() => null);
    if (spl?.id && spl.songs?.length) {
      return [{ title: spl.name || 'Playlist', tracks: dedupeTracks(spl.songs.map(mapSaavnSong)) }];
    }
    const rows = await audius.playlist(args.playlistId).catch(() => []);
    const pl = rows[0];
    if (!pl) return [];
    return [
      {
        title: pl.playlist_name || 'Playlist',
        tracks: dedupeTracks((pl.tracks ?? []).map(mapTrack)),
      },
    ];
  },

  async fetchRelatedSongs(args: { track: { title: string; artist: string; videoId?: string } }): Promise<BackendYtTrack[]> {
    const seen = new Set(args.track?.videoId ? [args.track.videoId] : []);
    const out: BackendYtTrack[] = [];
    // saavn first: more songs by the same artist (real recordings).
    try {
      const artists = await saavn.searchArtists(args.track?.artist ?? '', 3);
      const exact = artists.find((a) => (a.name || '').toLowerCase() === (args.track?.artist ?? '').toLowerCase()) ?? artists[0];
      if (exact?.id) {
        const songs = await saavn.artistSongs(exact.id, 1);
        for (const s of songs) {
          const mapped = mapSaavnSong(s);
          if (seen.has(mapped.videoId)) continue;
          seen.add(mapped.videoId);
          out.push(mapped);
        }
      }
    } catch {
      /* fall through */
    }
    try {
      const byArtist = await audius.searchTracks(args.track?.artist ?? '', 20);
      for (const t of byArtist) {
        const mapped = mapTrack(t);
        if (seen.has(mapped.videoId)) continue;
        seen.add(mapped.videoId);
        out.push(mapped);
      }
    } catch {
      /* fall through */
    }
    // YouTube: the global catalog's artist songs fill radios for music the
    // regional catalogs lack.
    try {
      const ytSongs = await ytmusic.searchSongs(`${args.track?.artist ?? ''}`.trim(), 20);
      for (const s of ytSongs) {
        if (seen.has(s.videoId)) continue;
        seen.add(s.videoId);
        out.push(s);
      }
    } catch {
      /* fall through */
    }
    if (out.length < 12) {
      try {
        const trending = await saavn.searchSongs('top hits', 20);
        for (const s of trending) {
          const mapped = mapSaavnSong(s);
          if (seen.has(mapped.videoId)) continue;
          seen.add(mapped.videoId);
          out.push(mapped);
        }
      } catch {
        /* ignore */
      }
    }
    return out.slice(0, 20);
  },

  /* ─── moods & genres ───────────────────────────────── */

  async moodChips(): Promise<Array<{ title: string; browseId: string; params: string }>> {
    return [
      { title: 'Chill', browseId: 'mood:Ambient', params: '' },
      { title: 'Energetic', browseId: 'genre:Electronic', params: '' },
      { title: 'Workout', browseId: 'genre:Hip-Hop%2FRap', params: '' },
      { title: 'Focus', browseId: 'mood:Lo-Fi', params: '' },
      { title: 'Party', browseId: 'genre:House', params: '' },
      { title: 'Sleep', browseId: 'mood:Ambient', params: 'sleep' },
      { title: 'Feel Good', browseId: 'mood:Happy', params: '' },
      { title: 'Romance', browseId: 'genre:R%26B%2FSoul', params: '' },
    ];
  },

  async browseShelves(args: { browseId: string; params?: string }): Promise<BackendYtHomeShelf[]> {
    const browse = (args.browseId ?? '').trim();
    if (browse.startsWith('genre:')) {
      const genre = decodeURIComponent(browse.slice(6));
      const tracks = await audius.trending(genre, 'week', 20);
      const mapped = dedupeTracks(tracks.map(mapTrack));
      return [
        {
          title: `${genre} Radio`,
          subtitle: `Trending ${genre} on Audius`,
          tracks: mapped,
          trackCards: mapped,
        },
      ];
    }
    if (browse.startsWith('mood:')) {
      const mood = decodeURIComponent(browse.slice(5));
      const playlists = await audius.searchPlaylists(mood.toLowerCase(), 20);
      const entities = playlists
        .filter((p) => (p.track_count ?? 0) >= 5)
        .slice(0, 14)
        .map(mapPlaylistEntity);
      const tracks = await audius.trending(undefined, 'week', 12);
      return [
        {
          title: `${mood} Mixes`,
          subtitle: `Playlists for ${mood.toLowerCase()} moments`,
          tracks: [],
          entities,
        },
        {
          title: `${mood} Picks`,
          tracks: dedupeTracks(tracks.map(mapTrack)),
        },
      ];
    }
    if (browse.startsWith('playlist:')) {
      return this.fetchPlaylist({ playlistId: browse.slice(9) });
    }
    const tracks = await audius.trending(undefined, 'week', 20);
    return [{ title: 'Trending Now', tracks: dedupeTracks(tracks.map(mapTrack)) }];
  },

  async genreStations(): Promise<Array<GenreItem & { tracks: BackendYtTrack[] }>> {
    const { genreStations } = await import('./audius');
    const stations = await genreStations();
    // Enrich each station with full track data for the frontend store.
    const enriched = await Promise.all(
      stations.map(async (s) => {
        try {
          const tracks = await audius.trending(decodeURIComponent(s.id), 'week', 10);
          return { ...s, tracks: dedupeTracks(tracks.map(mapTrack)) };
        } catch {
          return { ...s, tracks: [] as BackendYtTrack[] };
        }
      })
    );
    return enriched.filter((s) => s.tracks.length > 0);
  },

  /* ─── connection & account (no YouTube account in the web app) ── */

  async getConnection(): Promise<{
    accountId: string;
    activePageId: string;
    connected: boolean;
    accountName: string;
  }> {
    return { accountId: '', activePageId: '', connected: false, accountName: '' };
  },

  async fetchHistory(): Promise<BackendYtTrack[]> {
    const rows = await stats.historyRows(200);
    const seen = new Set<string>();
    const out: BackendYtTrack[] = [];
    for (const r of rows) {
      const key = `${r.title.toLowerCase()}|${r.artist.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        videoId: '',
        title: r.title,
        artist: r.artist,
        album: r.album,
        artworkUrl: '',
        durationSeconds: r.durationSec,
      });
    }
    return out;
  },

  async swrHistory(): Promise<BackendYtTrack[]> {
    return this.fetchHistory();
  },

  async setArtistSubscribed(args: { channelId: string; subscribed: boolean }): Promise<boolean> {
    // Follows are local to the browser session (same as the frontend store).
    return Boolean(args.subscribed);
  },
};
