/**
 * AELOKIA Telemetry — anonymous usage beacons + admin snapshot.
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
import { bearerFrom, clientIp, json, preflight, rateLimit, verifyToken } from './_lib';

export const config = { runtime: 'nodejs' };

interface TelemetryEvent {
  type: string;
  ts?: number;
  track?: string;
  artist?: string;
  query?: string;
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

const visitors = new Map<string, number>(); // visitorId → lastSeen
const topTracks = new Map<string, { track: string; artist: string; count: number }>();
const topSearches = new Map<string, { query: string; count: number }>();
const recentEvents: TelemetryEvent[] = [];
const RECENT_MAX = 200;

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
  if (['play', 'search', 'download', 'error', 'app_open'].includes(event.type)) {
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
    topTracks: [...topTracks.values()].sort((a, b) => b.count - a.count).slice(0, 10),
    topSearches: [...topSearches.values()].sort((a, b) => b.count - a.count).slice(0, 10),
    recentEvents: recentEvents.slice(0, 50),
  };
}

export default async function handler(request: Request): Promise<Response> {
  if (request.method === 'OPTIONS') return preflight();

  if (request.method === 'GET') {
    const payload = await verifyToken(bearerFrom(request));
    if (!payload || payload.role !== 'admin') {
      return json({ ok: false, error: 'unauthorized' }, 401);
    }
    return json(snapshot());
  }

  if (request.method !== 'POST') return json({ ok: false, error: 'method-not-allowed' }, 405);

  const ip = clientIp(request);
  if (!rateLimit(`beacon:${ip}`, 120, 60_000)) {
    return json({ ok: false, error: 'rate-limited' }, 429);
  }

  let body: { v?: number; visitor?: string; events?: TelemetryEvent[] };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return json({ ok: false, error: 'bad-request' }, 400);
  }

  const visitor = String(body.visitor ?? '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) || 'anon';
  const events = Array.isArray(body.events) ? body.events.slice(0, 40) : [];
  const ALLOWED = new Set(['app_open', 'pageview', 'play', 'search', 'download', 'error']);
  for (const e of events) {
    if (!e || typeof e.type !== 'string' || !ALLOWED.has(e.type)) continue;
    ingest(
      {
        type: e.type,
        ts: typeof e.ts === 'number' ? e.ts : Date.now(),
        track: typeof e.track === 'string' ? e.track.slice(0, 120) : undefined,
        artist: typeof e.artist === 'string' ? e.artist.slice(0, 120) : undefined,
        query: typeof e.query === 'string' ? e.query.slice(0, 120) : undefined,
      },
      visitor
    );
  }
  return json({ ok: true, accepted: events.length });
}
