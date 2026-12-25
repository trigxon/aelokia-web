/**
 * JioSaavn public API client — AELOKIA's primary music catalog.
 *
 * Why: Audius only hosts independent uploads, so mainstream queries
 * ("blinding lights") returned covers/remixes instead of the real song.
 * The JioSaavn catalog (served by the open-source jiosaavn-api on Vercel)
 * has the real recordings — "Blinding Lights | The Weeknd | After Hours" —
 * with direct 320 kbps AAC CDN URLs (CORS-enabled, ~60 ms TTFB).
 *
 * Mirrors: the primary host is a Vercel deployment with a second mirror for
 * failover. `S_` id prefixes keep saavn entities distinguishable from Audius
 * ids in the same frontend store.
 */
import type { BackendYtHomeShelf, BackendYtTrack, BackendYtEntity } from './audius';

const MIRRORS = [
  'https://jiosaavn-api-2.vercel.app',
  'https://saavn.me',
  'https://jiosaavn-api-privatecvc2.vercel.app',
  'https://saavnapi.me',
];

/** Song ids get an `S_` prefix so the player knows to resolve via saavn. */
export function saavnSongId(id: string): string {
  return id.startsWith('S_') ? id : `S_${id}`;
}
export function isSaavnSong(id: string): boolean {
  return id.startsWith('S_');
}
export function rawSaavnId(id: string): string {
  return id.startsWith('S_') ? id.slice(2) : id;
}

/**
 * The saavn mirrors return names with HTML entities (`From &quot;KING&quot;`).
 * Decode them once, at the mapping boundary, so titles never leak entities.
 */
const ENTITY_MAP: Record<string, string> = {
  amp: '&', quot: '"', lt: '<', gt: '>', apos: "'", nbsp: ' ', hellip: '…',
  mdash: '—', ndash: '–', rsquo: "'", lsquo: "'", ldquo: '"', rdquo: '"',
};
export function decodeEntities(value: string): string {
  if (!value || !value.includes('&')) return value;
  return value.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (match, body: string) => {
    if (body[0] === '#') {
      const code = (body[1] === 'x' || body[1] === 'X')
        ? Number.parseInt(body.slice(2), 16)
        : Number.parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : match;
    }
    return ENTITY_MAP[body] ?? match;
  });
}

/* ─── raw response shapes ─────────────────────────────────────── */

interface SaavnImage {
  quality: string;
  link: string;
}
interface SaavnSong {
  id: string;
  name: string;
  type?: string;
  album?: { id: string; name: string; url?: string };
  year?: string;
  duration?: string | number;
  language?: string;
  label?: string;
  primaryArtists?: string | Array<{ id: string; name: string }>;
  featuredArtists?: string | Array<{ id: string; name: string }>;
  playCount?: string;
  explicitContent?: string;
  hasLyrics?: string | boolean;
  url?: string;
  image?: SaavnImage[];
  downloadUrl?: SaavnImage[];
}
interface SaavnAlbum {
  id: string;
  name: string;
  year?: string;
  type?: string;
  playCount?: string;
  language?: string;
  explicitContent?: string;
  songCount?: string;
  primaryArtists?: string | Array<{ id: string; name: string }>;
  artists?: Array<{ id: string; name: string }>;
  url?: string;
  image?: SaavnImage[];
}
interface SaavnArtist {
  id: string;
  name: string;
  role?: string;
  url?: string;
  image?: SaavnImage[];
  followerCount?: string;
  isVerified?: boolean;
  bio?: string;
  dominantLanguage?: string;
}
interface SaavnPlaylist {
  id: string;
  name: string;
  type?: string;
  playCount?: string;
  language?: string;
  songCount?: string;
  artists?: Array<{ id: string; name: string }>;
  user?: string;
  url?: string;
  image?: SaavnImage[];
  songs?: SaavnSong[];
}

interface Envelope<T> {
  status: 'SUCCESS' | 'FAILED';
  message?: unknown;
  data: T;
}

const memCache = new Map<string, { at: number; value: unknown }>();
const inFlight = new Map<string, Promise<unknown>>();
const TTL = 5 * 60 * 1000;

let mirrorIdx = 0;
const brokenUntil = new Map<string, number>();

function healthyMirrors(): string[] {
  const now = Date.now();
  for (const [h, t] of brokenUntil) if (t < now) brokenUntil.delete(h);
  const up = MIRRORS.filter((m) => !brokenUntil.has(m));
  return up.length ? up : MIRRORS;
}

async function api<T>(path: string, params: Record<string, string | number | undefined | null> = {}): Promise<T> {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
  }
  const qsStr = qs.toString();
  const cacheKey = `saavn:${path}?${qsStr}`;
  const hit = memCache.get(cacheKey);
  if (hit && Date.now() - hit.at < TTL) return hit.value as T;
  const existing = inFlight.get(cacheKey);
  if (existing) return existing as Promise<T>;

  const attempt = (async () => {
    let lastErr: unknown = null;
    // Same-origin proxy FIRST: the public mirrors send no ACAO header, so
    // direct browser fetches fail CORS in production ("many songs don't
    // play" root cause). /api/saavn relays the same mirrors with CORS.
    const legs = [
      () => `/api/saavn?path=${encodeURIComponent(path)}${qsStr ? '&' + qsStr : ''}`,
      ...healthyMirrors().map((base) => () => `${base}${path}${path.includes('?') ? '&' : '?'}${qsStr}`),
    ];
    for (const leg of legs) {
      const href = leg();
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 12_000);
      try {
        const res = await fetch(href, { signal: ctl.signal });
        clearTimeout(timer);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = (await res.json()) as Envelope<T>;
        if (json.status === 'FAILED') throw new Error('api-failed');
        const value = (json.data ?? json) as T;
        memCache.set(cacheKey, { at: Date.now(), value });
        return value;
      } catch (e) {
        clearTimeout(timer);
        lastErr = e;
        const base = new URL(href, location.origin).origin;
        brokenUntil.set(base, Date.now() + 2 * 60_000);
        if (base !== location.origin) mirrorIdx = (mirrorIdx + 1) % Math.max(1, MIRRORS.length);
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error('saavn api unreachable');
  })();
  inFlight.set(cacheKey, attempt);
  attempt.finally(() => inFlight.delete(cacheKey)).catch(() => {});
  return attempt;
}

/* ─── field helpers ───────────────────────────────────────── */

export function artistNames(primary?: string | Array<{ id: string; name: string }>, featured?: string | Array<{ id: string; name: string }>): string {
  const names: string[] = [];
  if (typeof primary === 'string' && primary.trim()) names.push(primary.trim());
  else if (Array.isArray(primary)) names.push(...primary.map((a) => a.name).filter(Boolean));
  if (typeof featured === 'string' && featured.trim() && featured !== primary) names.push(featured.trim());
  else if (Array.isArray(featured)) names.push(...featured.map((a) => a.name).filter(Boolean));
  return names.join(', ') || 'Unknown Artist';
}

function primaryArtistId(primary?: string | Array<{ id: string; name: string }>): string {
  if (Array.isArray(primary) && primary[0]?.id) return primary[0].id;
  return '';
}

function bestImage(images?: SaavnImage[] | string): string {
  if (!images) return '';
  if (typeof images === 'string') return images;
  if (!images.length) return '';
  // Prefer 500x500, else the largest available.
  return (images.find((i) => i.quality === '500x500') ?? images[images.length - 1]).link;
}

function downloadLink(song: SaavnSong, maxKbps = 320): string {
  const ladder = song.downloadUrl ?? [];
  const byKbps = (k: number) => ladder.find((d) => d.quality === `${k}kbps`);
  const pick =
    (maxKbps >= 320 && byKbps(320)) ||
    (maxKbps >= 160 && byKbps(160)) ||
    byKbps(96) ||
    byKbps(48) ||
    byKbps(12) ||
    ladder[ladder.length - 1];
  return pick?.link ?? '';
}

/* ─── mapping into BackendYt* shapes ───────────────────────── */

export function mapSaavnSong(s: SaavnSong): BackendYtTrack {
  return {
    videoId: saavnSongId(s.id),
    title: decodeEntities(s.name || 'Unknown Title'),
    artist: decodeEntities(artistNames(s.primaryArtists, s.featuredArtists)),
    album: decodeEntities(s.album?.name || '') || undefined,
    artworkUrl: bestImage(s.image),
    durationSeconds: Math.max(0, Math.round(Number(s.duration) || 0)),
    albumBrowseId: s.album?.id || undefined,
    popularity: Number(s.playCount) || undefined,
  };
}

export function mapSaavnAlbum(a: SaavnAlbum): BackendYtEntity {
  const artists = decodeEntities(artistNames(a.primaryArtists ?? a.artists));
  return {
    kind: 'album',
    name: decodeEntities(a.name || 'Unknown Album'),
    artist: artists,
    subtitle: `Album · ${a.year || artists}${a.songCount ? ` · ${a.songCount} songs` : ''}`,
    browseId: a.id,
    playlistId: a.id,
    artworkUrl: bestImage(a.image),
  };
}

export function mapSaavnArtist(a: SaavnArtist): BackendYtEntity {
  const followers = Number(a.followerCount) || 0;
  return {
    kind: 'artist',
    name: decodeEntities(a.name || 'Unknown Artist'),
    subtitle: a.isVerified ? 'Verified Artist' : 'Artist',
    browseId: a.id,
    playlistId: '',
    artworkUrl: bestImage(a.image),
    // follower count folded into subtitle would duplicate; keep in name only.
    ...(followers > 0 ? { subtitle: `${a.isVerified ? 'Verified Artist' : 'Artist'} · ${(followers / 1000).toFixed(followers > 999999 ? 0 : 1)}${followers > 999999 ? 'M' : 'K'} followers` } : {}),
  };
}

export function mapSaavnPlaylist(p: SaavnPlaylist): BackendYtEntity {
  return {
    kind: 'playlist',
    name: decodeEntities(p.name || 'Unknown Playlist'),
    artist: decodeEntities(p.artists?.[0]?.name ?? p.user ?? ''),
    subtitle: `Playlist · ${p.songCount ?? (p.songs?.length ?? 0)} songs`,
    browseId: p.id,
    playlistId: p.id,
    artworkUrl: bestImage(p.image),
  };
}

/* ─── public client ───────────────────────────────────────── */

interface SearchResultEnvelope<T> {
  total: number;
  start: number;
  results: T[];
}

export const saavn = {
  async searchSongs(query: string, limit = 20): Promise<SaavnSong[]> {
    if (!query.trim()) return [];
    const d = await api<SearchResultEnvelope<SaavnSong>>('/search/songs', { query, limit });
    return d.results ?? [];
  },
  async searchAlbums(query: string, limit = 10): Promise<SaavnAlbum[]> {
    if (!query.trim()) return [];
    const d = await api<SearchResultEnvelope<SaavnAlbum>>('/search/albums', { query, limit });
    return d.results ?? [];
  },
  async searchArtists(query: string, limit = 10): Promise<SaavnArtist[]> {
    if (!query.trim()) return [];
    const d = await api<SearchResultEnvelope<SaavnArtist>>('/search/artists', { query, limit });
    return d.results ?? [];
  },
  async searchPlaylists(query: string, limit = 10): Promise<SaavnPlaylist[]> {
    if (!query.trim()) return [];
    const d = await api<SearchResultEnvelope<SaavnPlaylist>>('/search/playlists', { query, limit });
    return d.results ?? [];
  },
  async song(id: string): Promise<SaavnSong | null> {
    const d = await api<SaavnSong | SaavnSong[]>('/songs', { id });
    if (Array.isArray(d)) return d[0] ?? null;
    return d;
  },
  async album(id: string): Promise<{ album: SaavnAlbum; songs: SaavnSong[] } | null> {
    const d = await api<SaavnAlbum & { songs?: SaavnSong[] }>('/albums', { id });
    if (!d?.id) return null;
    return { album: d, songs: d.songs ?? [] };
  },
  async artist(id: string): Promise<SaavnArtist | null> {
    const d = await api<SaavnArtist | { results?: SaavnArtist[] }>('/artists', { id });
    if (Array.isArray((d as { results?: SaavnArtist[] })?.results)) {
      return ((d as { results: SaavnArtist[] }).results[0]) ?? null;
    }
    return d && (d as SaavnArtist).id ? (d as SaavnArtist) : null;
  },
  async artistSongs(id: string, page = 1): Promise<SaavnSong[]> {
    const d = await api<SearchResultEnvelope<SaavnSong>>(`/artists/${encodeURIComponent(id)}/songs`, { page });
    return d.results ?? [];
  },
  async artistAlbums(id: string, page = 1): Promise<SaavnAlbum[]> {
    const d = await api<SearchResultEnvelope<SaavnAlbum>>(`/artists/${encodeURIComponent(id)}/albums`, { page });
    return d.results ?? [];
  },
  async playlist(id: string): Promise<SaavnPlaylist | null> {
    const d = await api<SaavnPlaylist>('/playlists', { id });
    return d?.id ? d : null;
  },
  async modules(language = 'hindi,english'): Promise<{
    albums?: SaavnAlbum[];
    playlists?: SaavnPlaylist[];
    charts?: SaavnPlaylist[];
    trending?: SaavnSong[];
  }> {
    return api('/modules', { language });
  },
};

/* ─── stream URL resolution (used by the player) ──────────── */

/**
 * Resolve a playable CDN URL for a saavn track id (`S_`-prefixed or raw),
 * at the highest quality ≤ maxKbps. Returns '' when unresolvable.
 */
export async function resolveSaavnStream(id: string, maxKbps = 320): Promise<string> {
  try {
    const song = await saavn.song(rawSaavnId(id));
    if (!song?.id) return '';
    return downloadLink(song, maxKbps);
  } catch {
    return '';
  }
}

/* ─── home shelves (real JioSaavn discovery) ────────────── */

export async function saavnHomeShelves(): Promise<BackendYtHomeShelf[]> {
  const shelves: BackendYtHomeShelf[] = [];
  try {
    const [mods, trendingSearch] = await Promise.all([
      saavn.modules(),
      saavn.searchSongs('top hits', 20).catch(() => [] as SaavnSong[]),
    ]);
    if (trendingSearch.length) {
      shelves.push({
        title: 'Trending Now',
        subtitle: 'What the world is listening to right now',
        trackCards: trendingSearch.slice(0, 20).map(mapSaavnSong),
      });
    }
    if (mods.albums?.length) {
      shelves.push({
        title: 'New Releases',
        subtitle: 'Fresh albums on JioSaavn',
        entities: mods.albums.slice(0, 18).map(mapSaavnAlbum),
      });
    }
    if (mods.playlists?.length) {
      shelves.push({
        title: 'Playlists for You',
        subtitle: 'Curated mixes for every mood',
        entities: mods.playlists.slice(0, 18).map(mapSaavnPlaylist),
      });
    }
    if (mods.charts?.length) {
      shelves.push({
        title: 'Top Charts',
        subtitle: 'The biggest songs, ranked',
        entities: mods.charts.slice(0, 14).map(mapSaavnPlaylist),
      });
    }
  } catch {
    /* fall back to whatever shelves were built */
  }
  return shelves;
}

/** Quality ladder: best → worst direct CDN URLs for a saavn song. */
export function saavnDownloadLadder(song: { downloadUrl?: Array<{ quality: string; link: string }> }): string[] {
  const ladder = song.downloadUrl ?? [];
  const byKbps = (k: number) => ladder.find((d) => d.quality === `${k}kbps`)?.link;
  const urls = [byKbps(320), byKbps(160), byKbps(96), byKbps(48), byKbps(12)].filter(Boolean) as string[];
  if (!urls.length && ladder.length) urls.push(ladder[ladder.length - 1].link);
  return urls;
}
