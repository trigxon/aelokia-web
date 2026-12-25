/**
 * webshim/backend/playability.ts — Part 2.4/2.5 of the master prompt.
 *
 * Track playability state machine (`unknown → resolving → playable |
 * preview | unavailable`) with TTL persistence, metadata sanity checks
 * (§2.3: title similarity ≥ 0.75, primary-artist match, duration ±3–5s),
 * and the `play_success_rate` / `fallback_stage_used` / `resolve_latency`
 * metrics (§2.5). The player and the search UI both consult this service;
 * nothing else decides whether a Play button may be trusted.
 */

import { idbGet, idbPut, STORE } from './idb';
import { eventBus } from './bus';
import { normalizeText } from '$src/ui/search/fuzzy';
import { trigramSimilarity } from '$src/ui/search/guessSearch';

/** §2.4 states. `resolving` is transient; outcomes are sticky (TTL). */
export type PlayabilityState = 'unknown' | 'resolving' | 'playable' | 'preview' | 'unavailable';

export interface PlayabilityEntry {
  state: Exclude<PlayabilityState, 'resolving'>;
  stage: string;          // which resolver stage produced the outcome
  reason?: string;        // human-readable failure reason when unavailable
  at: number;             // epoch ms — outcomes expire and get re-probed
  latencyMs?: number;     // resolve latency for the metrics
}

/** How long an outcome stays trusted before a fresh probe is required. */
const TTL = {
  playable: 15 * 60 * 1000,      // URLs live comfortably; re-probe after 15 min
  preview: 15 * 60 * 1000,
  unavailable: 60 * 1000,         // failing sources get a short cool-down only
} as const;

const IDB_KV_PREFIX = 'play:'; // stored in the generic KV store

/** §2.5 metrics — cumulative, reported through the beacon bus. */
const metrics = {
  attempts: 0,
  successes: 0,
  previews: 0,
  failures: 0,
  stageCounts: new Map<string, number>(),
  failureReasons: new Map<string, number>(),
};
/** Live in-flight resolutions, so a second consumer reuses the same probe. */
const inFlight = new Map<string, Promise<PlayabilityEntry>>();

const store = new Map<string, PlayabilityEntry>();

export function playSuccessRate(): number {
  return metrics.attempts ? (metrics.successes + metrics.previews) / metrics.attempts : 0;
}

export function stageCounts(): Record<string, number> {
  return Object.fromEntries([...metrics.stageCounts.entries()].sort((a, b) => b[1] - a[1]));
}

export function failureReasons(): Record<string, number> {
  return Object.fromEntries([...metrics.failureReasons.entries()].sort((a, b) => b[1] - a[1]));
}

function record(entry: PlayabilityEntry, key: string): PlayabilityEntry {
  store.set(key, entry);
  metrics.attempts += 1;
  metrics.stageCounts.set(entry.stage, (metrics.stageCounts.get(entry.stage) ?? 0) + 1);
  if (entry.state === 'playable') metrics.successes += 1;
  else if (entry.state === 'preview') metrics.previews += 1;
  else {
    metrics.failures += 1;
    if (entry.reason) metrics.failureReasons.set(entry.reason, (metrics.failureReasons.get(entry.reason) ?? 0) + 1);
  }
  eventBus.emit('player:beacon', {
    kind: 'playability',
    state: entry.state,
    stage: entry.stage,
    latencyMs: entry.latencyMs ?? 0,
    key,
  });
  void idbPut(STORE.KV, entry, `${IDB_KV_PREFIX}${key}`).catch(() => undefined);
  return entry;
}

export function lookupPlayability(key: string): PlayabilityEntry | null {
  return store.get(key) ?? null;
}

/** Async read of a persisted outcome (boot rehydrate / cold UI consult). */
export async function readPlayability(key: string): Promise<PlayabilityEntry | null> {
  const live = store.get(key);
  if (live) return live;
  const saved = await idbGet<PlayabilityEntry>(STORE.KV, `${IDB_KV_PREFIX}${key}`).catch(() => undefined);
  if (!saved) return null;
  if (Date.now() - saved.at < (TTL[saved.state] ?? 0)) store.set(key, saved);
  return saved;
}

/**
 * §2.3 metadata sanity: a resolved stream is only accepted when the title
 * still looks like the track we asked for (trigram ≥ 0.75 on the normalized
 * title, or the query is contained), the primary artist matches (or the
 * candidate row simply omits it), and duration agrees within ±3s (±5s
 * default; remixes tolerate ±10s upstream of this check).
 */
export function metadataSanity(expected: { title: string; artist?: string; durationSec?: number },
  actual: { title: string; artist?: string; durationSec?: number },
  opts: { remix?: boolean } = {}): boolean {
  const et = normalizeText(expected.title);
  const at = normalizeText(actual.title);
  if (et && at) {
    const sim = trigramSimilarity(et, at);
    const contains = at.includes(et) || et.includes(at);
    if (sim < 0.75 && !contains) return false;
  }
  if (expected.artist && actual.artist) {
    const ea = normalizeText(expected.artist).split(/\s+/)[0] ?? '';
    const aa = normalizeText(actual.artist).split(/\s+/)[0] ?? '';
    if (ea && aa && !ea.startsWith(aa) && !aa.startsWith(ea) && !at.includes(ea)) return false;
  }
  if (expected.durationSec && actual.durationSec) {
    const tol = opts.remix ? 10 : expected.durationSec < 60 ? 3 : 5;
    if (Math.abs(expected.durationSec - actual.durationSec) > tol) return false;
  }
  return true;
}

/**
 * Resolve the playability of one key with the caller-supplied probe chain.
 * The probe returns a stage-labeled outcome: either a URL (playable /
 * preview) or a failure reason. Coalesces concurrent probes for the same
 * key, honors TTL, and records metrics exactly once per outcome.
 */
export async function resolvePlayability(
  key: string,
  probe: () => Promise<{ state: 'playable' | 'preview' | 'unavailable'; stage: string; reason?: string }>,
): Promise<PlayabilityEntry> {
  const existing = store.get(key);
  if (existing && Date.now() - existing.at < (TTL[existing.state] ?? 0)) return existing;
  const live = inFlight.get(key);
  if (live) return live;
  const started = Date.now();
  const p = (async () => {
    try {
      const outcome = await probe();
      return record({ state: outcome.state, stage: outcome.stage, reason: outcome.reason, at: Date.now(), latencyMs: Date.now() - started }, key);
    } catch (err) {
      return record({ state: 'unavailable', stage: 'probe-error', reason: err instanceof Error ? err.message.slice(0, 80) : 'unknown', at: Date.now(), latencyMs: Date.now() - started }, key);
    } finally {
      inFlight.delete(key);
    }
  })();
  inFlight.set(key, p);
  return p;
}

/** Rehydrate a batch of persisted outcomes once at boot (best-effort, silent). */
export async function initPlayability(keys: string[]): Promise<void> {
  for (const key of keys.slice(0, 64)) {
    await readPlayability(key).catch(() => null);
  }
}
