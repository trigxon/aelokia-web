/**
 * AELOKIA anonymous usage beacon — privacy-first.
 *
 * - No PII: a random visitor id (localStorage), event type and coarse context only.
 * - Opt-out: 'aelokia:share-stats' = '0', or the browser Do-Not-Track signal.
 * - Batching: events queue up and flush every 30 s, every 10 events, or on pagehide.
 */

type BeaconType =
  | 'app_open'
  | 'pageview'
  | 'play'
  | 'search'
  | 'download'
  | 'error'
  | 'play_latency'
  | 'search_latency';

interface BeaconEvent {
  type: BeaconType;
  ts: number;
  track?: string;
  artist?: string;
  query?: string;
  /** Measured duration in ms (latency beacons). */
  ms?: number;
}

const VISITOR_KEY = 'aelokia:visitor-id';
const OPT_OUT_KEY = 'aelokia:share-stats';
const QUEUE_LIMIT = 10;
const FLUSH_MS = 30_000;

function optOut(): boolean {
  try {
    if (localStorage.getItem(OPT_OUT_KEY) === '0') return true;
  } catch {
    return true;
  }
  const dnt =
    typeof navigator !== 'undefined' &&
    (navigator.doNotTrack === '1' || (navigator as { msDoNotTrack?: boolean }).msDoNotTrack === true);
  return dnt;
}

function visitorId(): string {
  try {
    const existing = localStorage.getItem(VISITOR_KEY);
    if (existing) return existing;
    const fresh =
      typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID().replace(/-/g, '').slice(0, 24)
        : Math.random().toString(36).slice(2) + Date.now().toString(36);
    localStorage.setItem(VISITOR_KEY, fresh);
    return fresh;
  } catch {
    return 'anon';
  }
}

let queue: BeaconEvent[] = [];
let timer: ReturnType<typeof setInterval> | null = null;
let sending = false;

function flushSyncish() {
  if (!queue.length) return;
  const events = queue.slice(0, 40);
  queue = [];
  const body = JSON.stringify({ v: 1, visitor: visitorId(), events });
  try {
    if (navigator.sendBeacon) {
      navigator.sendBeacon('/api/telemetry', new Blob([body], { type: 'application/json' }));
      return;
    }
  } catch {
    // fall through to fetch
  }
  void fetch('/api/telemetry', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
    keepalive: true,
  }).catch(() => undefined);
}

async function flush() {
  if (sending || !queue.length) return;
  sending = true;
  const events = queue.slice(0, 40);
  queue = queue.slice(events.length);
  try {
    await fetch('/api/telemetry', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ v: 1, visitor: visitorId(), events }),
      keepalive: true,
    });
  } catch {
    // silently drop — telemetry must never disturb the app
  } finally {
    sending = false;
  }
}

function ensureTimer() {
  if (timer) return;
  timer = setInterval(() => void flush(), FLUSH_MS);
  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', flushSyncish, { passive: true });
  }
}

export function track(
  type: BeaconType,
  extra?: { track?: string; artist?: string; query?: string; ms?: number },
) {
  if (optOut()) return;
  queue.push({ type, ts: Date.now(), ...extra });
  ensureTimer();
  if (queue.length >= QUEUE_LIMIT) void flush();
}

/** Current opt-out state, for a settings surface. */
export function telemetryEnabled(): boolean {
  return !optOut();
}

export function setTelemetryEnabled(on: boolean) {
  try {
    localStorage.setItem(OPT_OUT_KEY, on ? '1' : '0');
  } catch {
    // ignore
  }
}
