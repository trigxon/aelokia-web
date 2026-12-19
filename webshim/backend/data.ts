/**
 * Discovery & search commands — the Audius-backed implementation of the
 * desktop `yt_*` extractor surface. The desktop talks to YouTube Music via
 * InnerTube in Rust; AELOKIA Web serves the same UI from the Audius public
 * API (legal, keyless, CORS-enabled), mapped 1:1 into the `BackendYt*`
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

function dedupeTracks(tracks: BackendYtTrack[]): BackendYtTrack[] {
  const seen = new Set<string>();
  return tracks.filter((t) => {
    if (!t.videoId || seen.has(t.videoId)) return false;
    seen.add(t.videoId);
    return true;
  });
}

export const dataCommands = {
  /* ─── home feed ─────────────────────────────────────────────── */

  async fetchHomeShelves(args: {
    maxShelves?: number;
    maxItemsPerShelf?: number;
    maxPages?: number;
    authenticated?: boolean;
  }): Promise<BackendYtHomeShelf[]> {
    try {
      const shelves = await homeShelves();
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

  /* ─── search ───────────────────────────────────────────────── */

  async searchSongs(args: { query: string; limit?: number }): Promise<BackendYtTrack[]> {
    if (!args.query?.trim()) return [];
    return dedupeTracks((await audius.searchTracks(args.query, args.limit ?? 20)).map(mapTrack));
  },

  async searchArtists(args: { query: string; limit?: number }) {
    if (!args.query?.trim()) return [];
    return (await audius.searchUsers(args.query, args.limit ?? 8)).map(mapArtistEntity);
  },

  async searchAlbums(args: { query: string; limit?: number }) {
    if (!args.query?.trim()) return [];
    const playlists = await audius.searchPlaylists(args.query, (args.limit ?? 8) * 2);
    return playlists.filter((p) => p.is_album).slice(0, args.limit ?? 8).map(mapPlaylistEntity);
  },

  async searchPlaylists(args: { query: string; limit?: number }): Promise<PlaylistResult[]> {
    if (!args.query?.trim()) return [];
    const playlists = await audius.searchPlaylists(args.query, (args.limit ?? 8) * 2);
    return playlists
      .filter((p) => !p.is_album)
      .slice(0, args.limit ?? 8)
      .map((p) => ({
        id: p.id,
        title: p.playlist_name || 'Playlist',
        author: p.user?.name || p.user?.handle || 'Audius',
        trackCountText: `${p.track_count ?? 0} tracks`,
        artworkUrl: artworkOf(p.artwork),
      }));
  },

  async searchTopResult(args: { query: string }): Promise<TopResult | null> {
    const q = (args.query ?? '').trim();
    if (!q) return null;
    const lower = q.toLowerCase();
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
        subtitle: 'Artist',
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
        subtitle: `Song · ${artistName}`,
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
        subtitle: 'Artist',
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
    // Suggestions combine track titles, artist names and playlist names that
    // Audius surfaces for the prefix — deduped, query-filtered, ranked with
    // exact-prefix hits first, capped at 8 like the YTM autocomplete.
    const lower = q.toLowerCase();
    try {
      const [tracks, users, playlists] = await Promise.all([
        audius.searchTracks(q, 10).catch(() => []),
        audius.searchUsers(q, 5).catch(() => []),
        audius.searchPlaylists(q, 5).catch(() => []),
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
      // Prefix matches first, then the rest, so "lov" suggests "Love Tonight" before "Clockwork Love".
      const prefixes: string[] = [];
      const contains: string[] = [];
      for (const t of tracks) {
        const title = t.title?.trim();
        if (!title) continue;
        if (title.toLowerCase().startsWith(lower)) prefixes.push(title);
        else if (title.toLowerCase().includes(lower)) contains.push(title);
        const artist = t.user?.name?.trim() || t.user?.handle?.trim();
        if (artist && artist.toLowerCase().includes(lower)) contains.push(artist);
      }
      for (const u of users) {
        const name = u.name?.trim() || u.handle?.trim();
        if (!name) continue;
        (name.toLowerCase().startsWith(lower) ? prefixes : contains).push(name);
      }
      for (const p of playlists) {
        const name = p.playlist_name?.trim();
        if (!name) continue;
        if (name.toLowerCase().includes(lower)) contains.push(name);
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

  /* ─── artist pages ─────────────────────────────────────────── */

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
    try {
      const users = await audius.searchUsers(name, 5);
      const exact = users.find((u) => (u.name || '').trim().toLowerCase() === name.trim().toLowerCase());
      return (exact ?? users[0])?.id ?? null;
    } catch {
      return null;
    }
  },

  /* ─── albums & playlists ───────────────────────────────────── */

  async browseAlbum(args: { browseId: string; limit?: number }): Promise<{
    browseId: string;
    title: string;
    artist: string;
    artworkUrl: string;
    year: string;
    tracks: BackendYtTrack[];
  } | null> {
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
    try {
      const byArtist = await audius.searchTracks(args.track?.artist ?? '', 20);
      for (const t of byArtist) {
        if (seen.has(t.id)) continue;
        seen.add(t.id);
        out.push(mapTrack(t));
      }
    } catch {
      /* fall through */
    }
    try {
      const trending = await audius.trending(undefined, 'week', 20);
      for (const t of trending) {
        if (seen.has(t.id)) continue;
        seen.add(t.id);
        out.push(mapTrack(t));
      }
    } catch {
      /* ignore */
    }
    return out.slice(0, 20);
  },

  /* ─── moods & genres ───────────────────────────────────────── */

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
