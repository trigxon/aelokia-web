/**
 * AELOKIA Telemetry — anonymous usage beacons + admin snapshot (classic signature).
 *
 * POST /api/telemetry            public beacon ingestion (rate-limited)
 *   body: { v: 1, visitor: 'id', events: [{ type, ts, track?, artist?, query? }] }
 *   types: app_open | pageview | play | search | download | error
 *
 * GET /api/telemetry             admin snapshot (Bearer admin token)
 *   → live visitors, today's counters, top tracks/searches, recent events
 *
 * Storage: in-memory aggregation on the warm instance. Honest about the
 * limits of a serverless runtime: counters reset when the instance recycles,
 * which the snapshot labels via `since`.
 */
const TOKEN_SECRET = 'aelokia-admin-session-v1-8f4d2c91b7e35a6d';
const te = new TextEncoder();

interface Req {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
}
interface Res {
  status(code: number): Res;
  setHeader(key: string, value: string): Res;
  json(data: unknown): void;
}

function send(res: Res, status: number, data: unknown): void {
  res.status(status);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.json(data);
}

// --------------------------------------------------------------- rate limiter
const buckets = new Map<string, number[]>();
function rateLimit(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  const arr = (buckets.get(key) ?? []).filter((t) => now - t < windowMs);
  if (arr.length >= limit) {
    buckets.set(key, arr);
    return false;
  }
  arr.push(now);
  buckets.set(key, arr);
  return true;
}

// ------------------------------------------------------------- signed tokens
async function hmacKey(): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', te.encode(TOKEN_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
    'verify',
  ]);
}
function b64url(buf: ArrayBuffer | Uint8Array): string {
  const b = new Uint8Array(buf as ArrayBuffer);
  let s = '';
  for (const c of b) s += String.fromCharCode(c);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
async function verifyToken(token: string | null | undefined): Promise<Record<string, unknown> | null> {
  if (!token) return null;
  const dot = token.lastIndexOf('.');
  if (dot <= 0) return null;
  const data = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  let expected = '';
  try {
    expected = b64url(await crypto.subtle.sign('HMAC', await hmacKey(), te.encode(data)));
  } catch {
    return null;
  }
  if (expected !== sig) return null;
  try {
    const pad = data.length % 4 === 0 ? '' : '='.repeat(4 - (data.length % 4));
    const body = JSON.parse(atob(data.replace(/-/g, '+').replace(/_/g, '/') + pad));
    if (typeof body.exp !== 'number' || body.exp < Date.now()) return null;
    return body;
  } catch {
    return null;
  }
}

// ----------------------------------------------------------------- aggregate
interface TelemetryEvent {
  type: string;
  ts?: number;
  track?: string;
  artist?: string;
  query?: string;
  /** Measured duration in ms (play_latency / search_latency). */
  ms?: number;
}
interface Counters {
  appOpen: number;
  pageview: number;
  play: number;
  search: number;
  download: number;
  error: number;
}

const START = Date.now();
const dayKeyOf = (d = new Date()) => d.toISOString().slice(0, 10);
let dayKey = dayKeyOf();
let counters: Counters = { appOpen: 0, pageview: 0, play: 0, search: 0, download: 0, error: 0 };
let lifetime = { events: 0, visitors: 0, firstSeen: START };

const visitors = new Map<string, number>();
const topTracks = new Map<string, { track: string; artist: string; count: number }>();
const topSearches = new Map<string, { query: string; count: number }>();
const recentEvents: TelemetryEvent[] = [];
const RECENT_MAX = 200;

// Latency aggregation (rolling, all-time on the warm instance): total ms and
// sample count per probe, so the console can show avg + worst.
const latency = {
  play: { totalMs: 0, count: 0, worstMs: 0 },
  search: { totalMs: 0, count: 0, worstMs: 0 },
};

function rollDayIfNeeded() {
  const today = dayKeyOf();
  if (today !== dayKey) {
    dayKey = today;
    counters = { appOpen: 0, pageview: 0, play: 0, search: 0, download: 0, error: 0 };
    visitors.clear();
  }
}
function bumpCounter(type: string) {
  switch (type) {
    case 'app_open': counters.appOpen++; break;
    case 'pageview': counters.pageview++; break;
    case 'play': counters.play++; break;
    case 'search': counters.search++; break;
    case 'download': counters.download++; break;
    case 'error': counters.error++; break;
  }
}
function ingest(event: TelemetryEvent, visitor: string) {
  rollDayIfNeeded();
  bumpCounter(event.type);
  lifetime.events++;
  if (!visitors.has(visitor)) lifetime.visitors++;
  visitors.set(visitor, Date.now());

  // Latency probes (separate from the counter types above).
  if (typeof event.ms === 'number' && event.ms >= 0 && event.ms < 120_000) {
    if (event.type === 'play_latency') {
      latency.play.totalMs += event.ms;
      latency.play.count++;
      if (event.ms > latency.play.worstMs) latency.play.worstMs = event.ms;
    } else if (event.type === 'search_latency') {
      latency.search.totalMs += event.ms;
      latency.search.count++;
      if (event.ms > latency.search.worstMs) latency.search.worstMs = event.ms;
    }
  }

  if (event.type === 'play' && event.track) {
    const key = `${event.track} :: ${event.artist ?? ''}`;
    const e = topTracks.get(key) ?? { track: event.track, artist: event.artist ?? '', count: 0 };
    e.count++;
    topTracks.set(key, e);
  }
  if (event.type === 'search' && event.query) {
    const q = event.query.slice(0, 80);
    const e = topSearches.get(q) ?? { query: q, count: 0 };
    e.count++;
    topSearches.set(q, e);
  }
  if (['play', 'search', 'download', 'error', 'app_open', 'play_latency', 'search_latency'].includes(event.type)) {
    recentEvents.unshift(event);
    if (recentEvents.length > RECENT_MAX) recentEvents.length = RECENT_MAX;
  }
}
function snapshot() {
  rollDayIfNeeded();
  const now = Date.now();
  let live = 0;
  for (const [id, last] of visitors) {
    if (now - last < 5 * 60_000) live++;
    else visitors.delete(id);
  }
  return {
    ok: true,
    since: new Date(START).toISOString(),
    day: dayKey,
    live,
    todayVisitors: visitors.size,
    lifetime: { ...lifetime },
    counters: { ...counters },
    latency: {
      play: {
        avgMs: latency.play.count ? Math.round(latency.play.totalMs / latency.play.count) : 0,
        worstMs: latency.play.worstMs,
        samples: latency.play.count,
      },
      search: {
        avgMs: latency.search.count ? Math.round(latency.search.totalMs / latency.search.count) : 0,
        worstMs: latency.search.worstMs,
        samples: latency.search.count,
      },
    },
    topTracks: [...topTracks.values()].sort((a, b) => b.count - a.count).slice(0, 10),
    topSearches: [...topSearches.values()].sort((a, b) => b.count - a.count).slice(0, 10),
    recentEvents: recentEvents.slice(0, 50),
  };
}

export const config = { runtime: 'nodejs' };

const ALLOWED = new Set(['app_open', 'pageview', 'play', 'search', 'download', 'error', 'play_latency', 'search_latency']);

export default async function handler(req: Req, res: Res): Promise<void> {
  if (req.method === 'OPTIONS') {
    res.status(204);
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
    res.json(null);
    return;
  }

  if (req.method === 'GET') {
    const auth = req.headers['authorization'];
    const token = typeof auth === 'string' && auth.startsWith('Bearer ') ? auth.slice(7).trim() : null;
    const payload = await verifyToken(token);
    if (!payload || payload.role !== 'admin') {
      send(res, 401, { ok: false, error: 'unauthorized' });
      return;
    }
    send(res, 200, snapshot());
    return;
  }

  if (req.method !== 'POST') {
    send(res, 405, { ok: false, error: 'method-not-allowed' });
    return;
  }

  const ip = String(req.headers['x-forwarded-for'] ?? '').split(',')[0]?.trim() || 'unknown';
  if (!rateLimit(`beacon:${ip}`, 120, 60_000)) {
    send(res, 429, { ok: false, error: 'rate-limited' });
    return;
  }

  const body = (req.body ?? {}) as { v?: number; visitor?: string; events?: TelemetryEvent[] };
  if (typeof body !== 'object') {
    send(res, 400, { ok: false, error: 'bad-request' });
    return;
  }

  const visitor = String(body.visitor ?? '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) || 'anon';
  const events = Array.isArray(body.events) ? body.events.slice(0, 40) : [];
  for (const e of events) {
    if (!e || typeof e.type !== 'string' || !ALLOWED.has(e.type)) continue;
    ingest(
      {
        type: e.type,
        ts: typeof e.ts === 'number' ? e.ts : Date.now(),
        track: typeof e.track === 'string' ? e.track.slice(0, 120) : undefined,
        artist: typeof e.artist === 'string' ? e.artist.slice(0, 120) : undefined,
        query: typeof e.query === 'string' ? e.query.slice(0, 120) : undefined,
        ms: typeof e.ms === 'number' && Number.isFinite(e.ms) ? Math.max(0, Math.min(120_000, e.ms)) : undefined,
      },
      visitor
    );
  }
  send(res, 200, { ok: true, accepted: events.length });
}
