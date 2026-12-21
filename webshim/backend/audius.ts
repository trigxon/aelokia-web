/**
 * Audius public API client — AELOKIA's streaming source.
 *
 * Audius (audius.org) is a free, artist-first platform with a keyless,
 * CORS-enabled public API, which makes it the legal streaming backbone of a
 * fully client-side web app. Shapes returned here are the exact
 * `BackendYt*` structures the desktop frontend consumes, so the untouched
 * UI renders Audius data natively.
 */
/** Local mirror of the desktop's `BackendYtHomeShelf` contract (see src/state/library.svelte.ts). */
export interface BackendYtHomeShelf {
  title: string;
  subtitle?: string;
  tracks?: BackendYtTrack[];
  trackCards?: BackendYtTrack[];
  entities?: BackendYtEntity[];
}

export interface BackendYtTrack {
  videoId: string;
  title: string;
  artist: string;
  album?: string;
  artworkUrl?: string;
  durationSeconds?: number;
  albumBrowseId?: string;
  /** Play count on the source catalog — powers smart ranking. */
  popularity?: number;
}

export interface BackendYtEntity {
  kind: 'artist' | 'album' | 'playlist' | 'mix' | string;
  name: string;
  artist?: string;
  subtitle?: string;
  browseId?: string;
  playlistId?: string;
  artworkUrl?: string;
}

export interface GenreItem {
  id: string;
  name: string;
  color: string;
  subtitle: string;
  trackIds: string[];
}

export interface AudiusUser {
  id: string;
  name?: string;
  handle?: string;
  is_verified?: boolean;
  bio?: string;
  location?: string;
  follower_count?: number;
  track_count?: number;
  album_count?: number;
  playlist_count?: number;
  profile_picture?: Record<string, string> | string | null;
  cover_photo?: Record<string, string> | null;
  website?: string;
  twitter_handle?: string;
  instagram_handle?: string;
}

export interface AudiusTrack {
  id: string;
  title?: string;
  duration?: number;
  genre?: string;
  mood?: string;
  release_date?: string;
  play_count?: number;
  favorite_count?: number;
  repost_count?: number;
  artwork?: Record<string, string> | null;
  user?: AudiusUser;
  album_backlink?: { playlist_id?: string; playlist_name?: string } | null;
  bpm?: number | null;
  musical_key?: string | null;
  is_streamable?: boolean;
  is_downloadable?: boolean;
  tags?: string;
  description?: string;
  isrc?: string;
}

export interface AudiusPlaylist {
  id: string;
  playlist_name?: string;
  description?: string;
  is_album?: boolean;
  track_count?: number;
  favorite_count?: number;
  total_play_count?: number;
  release_date?: string;
  updated_at?: string;
  artwork?: Record<string, string> | null;
  user?: AudiusUser;
  tracks?: AudiusTrack[];
  playlist_contents?: { track_ids: { track: number }[] };
}

const APP_NAME = 'AELOKIA';
const HOSTS = [
  'https://discoveryprovider.audius.co',
  'https://audius-discovery-1.altego.net',
  'https://api.audius.co'.replace('api.audius.co', 'discoveryprovider2.audius.co'),
];
let hostIdx = 0;

export function host(): string {
  return HOSTS[hostIdx] || HOSTS[0];
}

export function streamUrl(trackId: string): string {
  return `${host()}/v1/tracks/${encodeURIComponent(trackId)}/stream?app_name=${encodeURIComponent(APP_NAME)}`;
}

/** All configured discovery hosts, minus known-broken ones (for stream failover). */
export function healthyHostNames(): string[] {
  const now = Date.now();
  for (const [h, t] of brokenUntil) if (t < now) brokenUntil.delete(h);
  const healthy = HOSTS.filter((h) => !brokenUntil.has(h));
  return healthy.length ? healthy : [...HOSTS];
}

/** Stream URL pinned to one host (retry path when the preferred host fails). */
export function streamUrlOn(hostName: string, trackId: string): string {
  return `${hostName}/v1/tracks/${encodeURIComponent(trackId)}/stream?app_name=${encodeURIComponent(APP_NAME)}`;
}

const brokenUntil = new Map<string, number>();
const memCache = new Map<string, { at: number; value: unknown }>();
const inFlight = new Map<string, Promise<unknown>>();
const TTL = 4 * 60 * 1000;

function healthyHosts(): string[] {
  const now = Date.now();
  for (const [h, t] of brokenUntil) if (t < now) brokenUntil.delete(h);
  const healthy = HOSTS.filter((h) => !brokenUntil.has(h));
  return healthy.length ? healthy : HOSTS;
}

async function api<T>(path: string, params: Record<string, string | number | undefined | null> = {}): Promise<T> {
  const qs = new URLSearchParams();
  qs.set('app_name', APP_NAME);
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
      const h = list[hostIdx % list.length];
      const href = `${h}${path}${path.includes('?') ? '&' : '?'}${qsStr}`;
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 14_000);
      try {
        const res = await fetch(href, { signal: ctl.signal });
        clearTimeout(timer);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = (await res.json()) as { data?: unknown };
        const value = (json.data ?? json) as T;
        memCache.set(cacheKey, { at: Date.now(), value });
        return value;
      } catch (e) {
        clearTimeout(timer);
        lastErr = e;
        brokenUntil.set(h, Date.now() + 5 * 60_000);
        hostIdx = (hostIdx + 1) % Math.max(1, HOSTS.length);
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error('Audius API unreachable');
  })();

  inFlight.set(cacheKey, attempt as Promise<unknown>);
  try {
    return await attempt;
  } finally {
    inFlight.delete(cacheKey);
  }
}

/* ─── Basic fetchers ─────────────────────────────────────────── */

export const audius = {
  trending: (genre?: string, time: 'week' | 'month' | 'allTime' = 'week', limit = 20) =>
    api<AudiusTrack[]>('/v1/tracks/trending', { genre, time, limit }),
  undergroundTrending: (limit = 20) => api<AudiusTrack[]>('/v1/tracks/trending/underground', { limit }),
  searchTracks: (query: string, limit = 20) =>
    api<AudiusTrack[]>('/v1/tracks/search', { query, limit }),
  searchUsers: (query: string, limit = 10) =>
    api<AudiusUser[]>('/v1/users/search', { query, limit }),
  searchPlaylists: (query: string, limit = 10) =>
    api<AudiusPlaylist[]>('/v1/playlists/search', { query, limit }),
  playlist: (id: string) => api<AudiusPlaylist[]>(`/v1/playlists/${encodeURIComponent(id)}`),
  userTracks: (id: string, limit = 20, sort: 'plays' | 'date' = 'plays') =>
    api<AudiusTrack[]>(`/v1/users/${encodeURIComponent(id)}/tracks`, { limit, sort }),
  userPlaylists: (id: string) =>
    api<AudiusPlaylist[]>(`/v1/users/${encodeURIComponent(id)}/playlists`),
  track: (id: string) => api<AudiusTrack[]>(`/v1/tracks/${encodeURIComponent(id)}`),
};

/* ─── Mapping into the desktop's BackendYt shapes ────────────── */

export function artworkOf(artwork: Record<string, string> | null | undefined): string {
  if (!artwork) return '';
  return artwork['480x480'] || artwork['1000x1000'] || artwork['640x640'] || artwork['150x150'] || '';
}

export function profilePicOf(user: AudiusUser | null | undefined): string {
  if (!user) return '';
  const p = user.profile_picture;
  if (typeof p === 'string') return p;
  return artworkOf(p as Record<string, string> | null);
}

export function coverOf(user: AudiusUser | null | undefined): string {
  if (!user) return '';
  return artworkOf(user.cover_photo);
}

export function trackArtist(t: AudiusTrack): string {
  return t.user?.name || t.user?.handle || 'Unknown Artist';
}

/** Audius track → desktop `BackendYtTrack`. */
export function mapTrack(t: AudiusTrack) {
  const album = t.album_backlink?.playlist_name || '';
  return {
    videoId: t.id,
    title: t.title || 'Unknown Title',
    artist: trackArtist(t),
    album: album || undefined,
    artworkUrl: artworkOf(t.artwork),
    durationSeconds: Math.max(0, Math.round(t.duration || 0)),
    albumBrowseId: t.album_backlink?.playlist_id || undefined,
  };
}

/** Audius user → desktop `BackendYtEntity` (kind artist). */
export function mapArtistEntity(u: AudiusUser) {
  return {
    kind: 'artist',
    name: u.name || u.handle || 'Unknown Artist',
    subtitle: u.is_verified ? 'Verified Artist' : 'Artist',
    browseId: u.id,
    playlistId: '',
    artworkUrl: profilePicOf(u),
  };
}

/** Audius playlist/album → desktop `BackendYtEntity`. */
export function mapPlaylistEntity(p: AudiusPlaylist) {
  return {
    kind: p.is_album ? 'album' : 'playlist',
    name: p.playlist_name || 'Unknown Playlist',
    artist: p.user?.name || p.user?.handle || '',
    subtitle: p.is_album
      ? `Album · ${p.user?.name ?? 'Unknown Artist'}`
      : `Playlist · ${p.track_count ?? 0} tracks`,
    browseId: p.id,
    playlistId: p.id,
    artworkUrl: artworkOf(p.artwork),
  };
}

export function mapTrackEntityCard(t: AudiusTrack) {
  return {
    kind: 'album',
    name: t.album_backlink?.playlist_name || t.title || 'Unknown',
    artist: trackArtist(t),
    subtitle: `Single · ${trackArtist(t)}`,
    browseId: t.album_backlink?.playlist_id || t.id,
    playlistId: t.id,
    artworkUrl: artworkOf(t.artwork),
  };
}

/* ─── Home shelves (real Audius discovery) ─────────────────────── */

export async function homeShelves(): Promise<BackendYtHomeShelf[]> {
  const [trending, underground] = await Promise.all([
    audius.trending(undefined, 'week', 20),
    audius.undergroundTrending(20).catch(() => [] as AudiusTrack[]),
  ]);
  const month = trending.length > 0 ? await audius.trending(undefined, 'month', 20).catch(() => [] as AudiusTrack[]) : [];

  const shelves: BackendYtHomeShelf[] = [];
  if (trending.length) {
    shelves.push({
      title: 'Trending Now',
      subtitle: 'The hottest tracks on Audius this week',
      trackCards: trending.slice(0, 20).map(mapTrack),
    });
  }
  if (month.length) {
    shelves.push({
      title: 'Trending This Month',
      subtitle: 'What everyone is listening to',
      trackCards: month.slice(0, 20).map(mapTrack),
    });
  }
  if (underground.length) {
    shelves.push({
      title: 'Underground Trending',
      subtitle: 'Rising tracks from independent artists',
      trackCards: underground.slice(0, 20).map(mapTrack),
    });
  }

  // Mood playlists — real, well-known Audius curated playlists.
  const moodQueries = ['chill', 'workout', 'focus', 'party', 'sleep'];
  const moodResults = await Promise.all(
    moodQueries.map((q) => audius.searchPlaylists(q, 6).catch(() => [] as AudiusPlaylist[]))
  );
  const moodEntities = moodResults
    .flat()
    .filter((p) => p.track_count && p.track_count >= 5)
    .slice(0, 20)
    .map(mapPlaylistEntity);
  if (moodEntities.length) {
    shelves.push({
      title: 'Moods & Moments',
      subtitle: 'Playlists for every moment',
      entities: moodEntities,
    });
  }

  // Genre shelves (entities as genre cards route to browse pages).
  const genres = ['Electronic', 'Hip-Hop/Rap', 'Lo-Fi', 'House', 'Techno'];
  const genreShelves: BackendYtHomeShelf[] = [];
  const genreTracks = await Promise.all(
    genres.map((g) => audius.trending(g, 'week', 20).catch(() => [] as AudiusTrack[]))
  );
  genreTracks.forEach((tracks, i) => {
    if (tracks.length > 0) {
      genreShelves.push({
        title: `${genres[i]} Radio`,
        subtitle: `Trending ${genres[i]}`,
        trackCards: tracks.slice(0, 14).map(mapTrack),
      });
    }
  });

  return [...shelves, ...genreShelves.slice(0, 4)];
}

/* ─── Genre stations (for the Moods & Genres page) ─────────────── */

export const AUDIUS_GENRES: Array<{ name: string; id: string; color: string; subtitle: string }> = [
  { name: 'Electronic', id: 'Electronic', color: '#7C5CFF', subtitle: 'Synths, beats and beyond' },
  { name: 'Hip-Hop/Rap', id: 'Hip-Hop%2FRap', color: '#FF5C7C', subtitle: 'Bars and flows' },
  { name: 'Lo-Fi', id: 'Lo-Fi', color: '#5CB8FF', subtitle: 'Chill beats to relax to' },
  { name: 'House', id: 'House', color: '#5CFFB8', subtitle: 'Four on the floor' },
  { name: 'Techno', id: 'Techno', color: '#B85CFF', subtitle: 'Underground grooves' },
  { name: 'Dubstep', id: 'Dubstep', color: '#FFB85C', subtitle: 'Heavy bass weight' },
  { name: 'Drum & Bass', id: 'Drum%20%26%20Bass', color: '#5CFF5C', subtitle: 'Breakbeats at 174' },
  { name: 'Ambient', id: 'Ambient', color: '#5CB8B8', subtitle: 'Soundscapes and calm' },
  { name: 'Rock', id: 'Rock', color: '#FF7C5C', subtitle: 'Guitars that matter' },
  { name: 'Pop', id: 'Pop', color: '#FF5CC8', subtitle: 'Hooks and hits' },
  { name: 'R&B/Soul', id: 'R%26B%2FSoul', color: '#C85CFF', subtitle: 'Smooth and soulful' },
  { name: 'Jazz', id: 'Jazz', color: '#FFC85C', subtitle: 'Improvised brilliance' },
  { name: 'Classical', id: 'Classical', color: '#8CB8FF', subtitle: 'Timeless compositions' },
  { name: 'Metal', id: 'Metal', color: '#8C8C8C', subtitle: 'Loud and proud' },
  { name: 'Alternative', id: 'Alternative', color: '#B8FF5C', subtitle: 'Off the main road' },
  { name: 'Trap', id: 'Trap', color: '#FF8C5C', subtitle: '808s and hi-hats' },
];

export async function genreStations(): Promise<GenreItem[]> {
  const stations = await Promise.all(
    AUDIUS_GENRES.map(async (g) => {
      try {
        const tracks = await audius.trending(decodeURIComponent(g.id), 'week', 8);
        return {
          id: g.id,
          name: g.name,
          color: g.color,
          subtitle: g.subtitle,
          trackIds: tracks.map((t) => t.id),
        } satisfies GenreItem;
      } catch {
        return null;
      }
    })
  );
  return stations.filter((s): s is GenreItem => s !== null);
}
