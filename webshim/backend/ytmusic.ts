/**
 * YouTube Music engine client — the browser half of api/yt.ts.
 *
 * Search/autocomplete/browse go straight to the serverless InnerTube proxy;
 * stream resolution wraps the ladder's candidates with the direct-vs-proxy
 * decision (CORS-capable googlevideo URLs play directly, everything else
 * routes through the range-chunked /api/yt-audio proxy) and keeps a candidate
 * cursor so the player's recovery ladder can demote a failing URL the same
 * way it steps down saavn quality.
 */
import { lsGet, lsSet } from './idb';
import type { BackendYtTrack, BackendYtEntity } from './audius';

const API = '/api/yt';
const PROXY = '/api/yt-audio';
const LS_KEY = 'ytStreams';
const LS_TTL = 45 * 60 * 1000; // URLs live ~6h; 45min stays safely inside.

/** YouTube video ids are exactly 11 chars of [A-Za-z0-9_-]; saavn (`S_…`) and Audius ids never match that shape. */
export function isYouTubeId(id: string | undefined | null): boolean {
  return typeof id === 'string' && /^[A-Za-z0-9_-]{11}$/.test(id);
}

export interface YtCandidate {
  url: string;
  mime: string;
  itag: number;
  kbps: number;
  clen?: number;
  drc?: boolean;
  acao?: string | null;
}

interface YtStreamEntry {
  videoId: string;
  at: number;
  candidates: YtCandidate[];
  cursor: number;
}

async function apiGet<T>(params: Record<string, string>): Promise<T | null> {
  const qs = new URLSearchParams(params).toString();
  try {
    const r = await fetch(`${API}?${qs}`, { headers: { Accept: 'application/json' } });
    if (!r.ok) return null;
    return (await r.json().catch(() => null)) as T | null;
  } catch {
    return null;
  }
}

/* ─── stream cache: memory + localStorage ─────────────────────────────── */

const streamMem = new Map<string, YtStreamEntry>();
const inflight = new Map<string, Promise<YtStreamEntry | null>>();

function loadPersisted(): void {
  const rows = lsGet<Record<string, Omit<YtStreamEntry, 'cursor'>>>(LS_KEY, {});
  const now = Date.now();
  for (const [id, v] of Object.entries(rows)) {
    if (v && Array.isArray(v.candidates) && v.candidates.length && now - v.at < LS_TTL) {
      streamMem.set(id, { videoId: id, at: v.at, candidates: v.candidates, cursor: 0 });
    }
  }
}
try {
  loadPersisted();
} catch {
  /* storage unavailable */
}

function persist(entry: YtStreamEntry): void {
  try {
    const rows = lsGet<Record<string, Omit<YtStreamEntry, 'cursor'>>>(LS_KEY, {});
    if (rows[entry.videoId]?.at === entry.at) return;
    rows[entry.videoId] = { videoId: entry.videoId, at: entry.at, candidates: entry.candidates };
    // Bound the persisted set to 120 entries.
    const ids = Object.keys(rows);
    if (ids.length > 120) {
      ids.sort((a, b) => rows[a].at - rows[b].at);
      for (const id of ids.slice(0, ids.length - 120)) delete rows[id];
    }
    lsSet(LS_KEY, rows);
  } catch {
    /* storage full — memory cache still applies */
  }
}

/** Decide the URL the audio element should load: direct when CORS-capable, proxied otherwise. */
function playableUrl(cand: YtCandidate): string {
  if (cand.acao === '*') return cand.url;
  return `${PROXY}?u=${encodeURIComponent(cand.url)}`;
}

async function fetchStreamEntry(videoId: string, refresh = false): Promise<YtStreamEntry | null> {
  const mem = streamMem.get(videoId);
  if (!refresh && mem && Date.now() - mem.at < LS_TTL && mem.candidates.length) return mem;
  const running = inflight.get(videoId);
  if (running && !refresh) return running;
  const task = (async (): Promise<YtStreamEntry | null> => {
    const res = await apiGet<{ videoId: string; candidates: YtCandidate[] }>(refresh
      ? { action: 'player', id: videoId, refresh: '1' }
      : { action: 'player', id: videoId });
    if (!res || !Array.isArray(res.candidates) || !res.candidates.length) return null;
    const entry: YtStreamEntry = { videoId, at: Date.now(), candidates: res.candidates, cursor: 0 };
    streamMem.set(videoId, entry);
    persist(entry);
    return entry;
  })().finally(() => {
    inflight.delete(videoId);
  });
  inflight.set(videoId, task);
  return task;
}

/* ─── public API ───────────────────────────────────────────────────────── */

export const ytmusic = {
  async searchSongs(q: string, limit = 20): Promise<BackendYtTrack[]> {
    const rows = await apiGet<BackendYtTrack[]>({ action: 'songs', q, limit: String(limit) });
    return Array.isArray(rows) ? rows.filter((t) => t?.videoId && t?.title) : [];
  },

  async searchArtists(q: string, limit = 8): Promise<BackendYtEntity[]> {
    const rows = await apiGet<BackendYtEntity[]>({ action: 'artists', q, limit: String(limit) });
    return Array.isArray(rows) ? rows.filter((a) => a?.browseId) : [];
  },

  async searchAlbums(q: string, limit = 8): Promise<BackendYtEntity[]> {
    const rows = await apiGet<BackendYtEntity[]>({ action: 'albums', q, limit: String(limit) });
    return Array.isArray(rows) ? rows.filter((a) => a?.browseId) : [];
  },

  async searchPlaylists(q: string, limit = 8): Promise<Array<{ id: string; title: string; author: string; trackCountText: string; artworkUrl: string }>> {
    const rows = await apiGet<Array<{ id: string; title: string; author: string; trackCountText?: string; artworkUrl?: string }>>({ action: 'playlists', q, limit: String(limit) });
    return Array.isArray(rows) ? rows.filter((p) => p?.id) : [];
  },

  async suggest(q: string): Promise<string[]> {
    const rows = await apiGet<string[]>({ action: 'suggest', q });
    return Array.isArray(rows) ? rows : [];
  },

  /** Browse a playlist/album/artist page (VL/PL/MP/UC ids). */
  async browse(id: string): Promise<{ id: string; title: string; author: string; description: string; tracks: BackendYtTrack[] } | null> {
    const res = await apiGet<{ id: string; title: string; author: string; description?: string; tracks?: BackendYtTrack[] }>({ action: 'browse', id });
    if (!res) return null;
    return { id: res.id, title: res.title || 'YouTube', author: res.author || 'YouTube Music', description: res.description ?? '', tracks: Array.isArray(res.tracks) ? res.tracks.filter((t) => t?.videoId) : [] };
  },

  /**
   * Resolve the best playable URL for a YouTube videoId.
   * Throws only when the ladder produced nothing at all.
   */
  async resolveStream(videoId: string): Promise<{ url: string; mime: string; kbps: number }> {
    const entry = await fetchStreamEntry(videoId);
    if (!entry) throw new Error('YouTube stream unavailable');
    const cand = entry.candidates[entry.cursor] ?? entry.candidates[0];
    return { url: playableUrl(cand), mime: cand.mime, kbps: cand.kbps };
  },

  /** Step to the next candidate after a stream failure; null when exhausted. */
  demote(videoId: string): string | null {
    const entry = streamMem.get(videoId);
    if (!entry) return null;
    if (entry.cursor + 1 >= entry.candidates.length) return null;
    entry.cursor += 1;
    const cand = entry.candidates[entry.cursor];
    return playableUrl(cand);
  },

  /** Force a fresh ladder run (used when every candidate has failed). */
  async reResolve(videoId: string): Promise<string | null> {
    streamMem.delete(videoId);
    const entry = await fetchStreamEntry(videoId, true);
    if (!entry) return null;
    return playableUrl(entry.candidates[0]);
  },

  invalidate(videoId: string): void {
    streamMem.delete(videoId);
    try {
      const rows = lsGet<Record<string, unknown>>(LS_KEY, {});
      delete rows[videoId];
      lsSet(LS_KEY, rows);
    } catch {
      /* ignore */
    }
  },

  /** Candidate info of the currently chosen stream (for quality reporting). */
  currentCandidate(videoId: string): YtCandidate | null {
    const entry = streamMem.get(videoId);
    if (!entry) return null;
    return entry.candidates[entry.cursor] ?? entry.candidates[0] ?? null;
  },
};
