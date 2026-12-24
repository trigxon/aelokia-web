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

/** Decide the URL the audio element should load.
 *
 * The <audio> element does NOT need CORS to play a media URL (media playback
 * is not a CORS-gated fetch), so the DIRECT googlevideo URL is always the
 * first choice — the user's browser IP fetches it, exactly like the YouTube
 * site itself does, and no server bandwidth is spent. The /api/yt-audio proxy
 * is only the fallback (server datacenter IPs are flow-blocked by
 * googlevideo, so the proxy is a last resort, not the primary path).
 *
 * Invidious `local=true` candidate URLs point at the instance's own
 * CORS-open proxy — always direct. */
function playableUrl(cand: YtCandidate): string {
  // Invidious instance-local URLs: direct (CORS-open for Web Audio too).
  if (cand.acao && /^https?:\/\//i.test(cand.acao) && cand.url.startsWith(cand.acao)) return cand.url;
  // googlevideo from the server resolver: play DIRECT — <audio> media
  // playback needs no CORS, and the user's IP is not bot-walled.
  if (/(^|\.)googlevideo\.com$/i.test(new URL(cand.url).hostname)) return cand.url;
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
    const candidates = res && Array.isArray(res.candidates) ? res.candidates : [];
    // Server resolver bot-walled or dead? The user's residential browser can
    // reach instances that 403 our datacenter function — race the browser-side
    // legs before giving up (Invidious → Cobalt → saavn mirrors).
    const resolved = candidates.length ? candidates : await clientResolveLadder(videoId);
    if (!resolved.length) return null;
    const entry: YtStreamEntry = { videoId, at: Date.now(), candidates: resolved, cursor: 0 };
    streamMem.set(videoId, entry);
    persist(entry);
    return entry;
  })().finally(() => {
    inflight.delete(videoId);
  });
  inflight.set(videoId, task);
  return task;
}

/* ─── browser-side fallback legs (residential IP) ──────────────────────── */

const INV_TIMEOUT = 5000;
const CLIENT_INV = [
  'https://yewtu.be',
  'https://inv.nadeko.net',
  'https://yt.chocolatemoo53.com',
  'https://invidious.tiekoetter.com',
  'https://invidious.nerdvpn.de',
  'https://invidious.f5.si',
];
let invReg = { at: 0, list: [] as string[] };

async function clientInvBases(): Promise<string[]> {
  if (Date.now() - invReg.at < 10 * 60 * 1000) return invReg.list;
  try {
    const r = await fetch('https://api.invidious.io/instances.json?sort_by=health', { signal: AbortSignal.timeout(INV_TIMEOUT) });
    if (r.ok) {
      const d = (await r.json().catch(() => [])) as Array<[string, { type?: string; api?: boolean }]>;
      const list = d.filter((x) => Array.isArray(x) && x[1]?.type === 'https' && x[1]?.api)
        .map((x) => `https://${x[0]}`).slice(0, 4);
      if (list.length) { invReg = { at: Date.now(), list }; return list; }
    }
  } catch { /* registry down — hardcoded pool only */ }
  return [];
}

async function clientInvidiousStreams(videoId: string): Promise<YtCandidate[]> {
  const bases = [...CLIENT_INV.slice(0, 4), ...(await clientInvBases()).slice(0, 3)];
  for (const base of bases) {
    try {
      const r = await fetch(`${base}/api/v1/videos/${videoId}?local=true`, { signal: AbortSignal.timeout(INV_TIMEOUT) });
      if (!r.ok) continue;
      const d = (await r.json().catch(() => null)) as {
        adaptiveFormats?: Array<{ type?: string; url?: string; bitrate?: number; itag?: string | number; clen?: string | number }>;
      } | null;
      const audio = (d?.adaptiveFormats ?? [])
        .filter((f) => String(f.type ?? '').startsWith('audio/') && f.url)
        .sort((x, y) => (y.bitrate ?? 0) - (x.bitrate ?? 0));
      if (audio.length) {
        return audio.slice(0, 4).map((f) => ({
          url: f.url as string,
          mime: String(f.type ?? 'audio/mp4').split(';')[0],
          itag: Number(f.itag ?? 0),
          kbps: Math.round((f.bitrate ?? 128000) / 1000),
          clen: f.clen ? Number(f.clen) : undefined,
          // Invidious `local=true` URLs are the instance's own CORS-open proxy.
          acao: base,
        }));
      }
    } catch { /* CORS/network — try the next instance */ }
  }
  return [];
}

let cobaltReg = { at: 0, list: [] as string[] };

async function clientCobaltBases(): Promise<string[]> {
  if (Date.now() - cobaltReg.at < 10 * 60 * 1000) return cobaltReg.list;
  try {
    const r = await fetch('https://instances.cobalt.best/instances.json', { signal: AbortSignal.timeout(INV_TIMEOUT) });
    if (r.ok) {
      const d = (await r.json().catch(() => [])) as Array<{ online?: boolean; api?: string; services?: Array<{ turnstile?: boolean; key?: string }> }>;
      const list = d
        .filter((i) => i && i.online !== false && i.api &&
          (!i.services?.[0]?.turnstile) && (!i.services?.[0]?.key || i.services[0].key === 'none'))
        .map((i) => i.api as string).slice(0, 5);
      if (list.length) { cobaltReg = { at: Date.now(), list }; return list; }
    }
  } catch { /* registry down — no cobalt leg */ }
  return [];
}

async function clientCobaltStreams(videoId: string): Promise<YtCandidate[]> {
  const bases = await clientCobaltBases();
  for (const base of bases) {
    try {
      const r = await fetch(base, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ url: `https://www.youtube.com/watch?v=${videoId}`, downloadMode: 'audio', audioFormat: 'best' }),
        signal: AbortSignal.timeout(8000),
      });
      if (!r.ok) continue;
      const d = (await r.json().catch(() => null)) as { status?: string; url?: string } | null;
      if (d?.status && (d.status === 'redirect' || d.status === 'tunnel') && d.url) {
        return [{ url: d.url, mime: 'audio/ogg', itag: 0, kbps: 160, acao: d.status === 'tunnel' ? '*' : null }];
      }
    } catch { /* try next instance */ }
  }
  return [];
}

/** Ordered: Invidious first (catalog-quality streams), Cobalt second, the
 * allorigins CORS relay as the last-chance leg (verified working even from
 * bot-walled datacenter IPs — it resolves Invidious API data from its own
 * clean network, and the googlevideo URLs it returns route through our
 * server-side /api/yt-audio proxy so browser CORS never matters). */
async function clientResolveLadder(videoId: string): Promise<YtCandidate[]> {
  const inv = await clientInvidiousStreams(videoId).catch(() => [] as YtCandidate[]);
  if (inv.length) return inv;
  const cobalt = await clientCobaltStreams(videoId).catch(() => [] as YtCandidate[]);
  if (cobalt.length) return cobalt;
  return clientAllOriginsStreams(videoId).catch(() => [] as YtCandidate[]);
}

/* Final leg: allorigins.win relay over an Invidious API call. Targets use
 * `local=true` so the returned URLs point at the INSTANCE's own CORS-open
 * proxy (not IP-bound googlevideo links): raw googlevideo URLs resolved on
 * the instance's server carry `pot=` tokens bound to the INSTANCE's IP and
 * 403 for every other client (browser or our proxy). */
async function clientAllOriginsStreams(videoId: string): Promise<YtCandidate[]> {
  const targets = [
    `https://yewtu.be/api/v1/videos/${videoId}?local=true`,
    `https://yt.chocolatemoo53.com/api/v1/videos/${videoId}?local=true`,
    `https://invidious.f5.si/api/v1/videos/${videoId}?local=true`,
  ];
  for (const target of targets) {
    try {
      const r = await fetch(`https://api.allorigins.win/raw?url=${encodeURIComponent(target)}`, {
        signal: AbortSignal.timeout(12000),
        headers: { Accept: 'application/json' },
      });
      if (!r.ok) continue;
      const d = (await r.json().catch(() => null)) as {
        adaptiveFormats?: Array<{ type?: string; url?: string; bitrate?: number; itag?: string | number; clen?: string | number }>;
      } | null;
      const audio = (d?.adaptiveFormats ?? [])
        .filter((f) => String(f.type ?? '').startsWith('audio/') && f.url)
        .sort((x, y) => (y.bitrate ?? 0) - (x.bitrate ?? 0));
      if (audio.length) {
        // Mark candidates with the instance origin so playableUrl() plays
        // them direct (instance-local URLs, CORS-open, not IP-bound).
        let origin = '';
        try { origin = new URL(target).origin; } catch { /* keep '' */ }
        return audio.slice(0, 4).map((f) => ({
          url: f.url as string,
          mime: String(f.type ?? 'audio/mp4').split(';')[0],
          itag: Number(f.itag ?? 0),
          kbps: Math.round((f.bitrate ?? 128000) / 1000),
          clen: f.clen ? Number(f.clen) : undefined,
          acao: origin || undefined,
        }));
      }
    } catch { /* next target */ }
  }
  return [];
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
