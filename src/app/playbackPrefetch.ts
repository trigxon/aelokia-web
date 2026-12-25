/**
 * AELOKIA playback prefetch — frontend side of Part C.
 *
 * Central helper for intent-based pre-resolve: hover / focus / touchstart
 * on a track row, the stable top guess suggestion, and the top search
 * results all warm the engine's stream cache so the later click plays
 * with zero network wait.
 *
 * All calls are best-effort, debounced per-videoId, and never throw.
 */
import { ipcInvoke } from '$src/lib/ipc';
import { LATENCY_CONFIG, LATENCY_DEBUG } from '$src/ui/search/ranking.config';

/** Track-ish shape the backend prefetch accepts. */
export interface PrefetchableTrack {
  videoId?: string;
  playbackUrl?: string;
  title?: string;
  artist?: string;
  artworkUrl?: string;
  durationSec?: number;
  albumId?: string;
}

/** In-flight + recently-prefetched guard (per videoId). */
const inflight = new Map<string, Promise<boolean>>();
const done = new Set<string>();
let hoverTimer: ReturnType<typeof setTimeout> | null = null;

/** Clear the "already prefetched" set (e.g. after a stream error forced a re-resolve). */
export function invalidatePrefetch(videoId: string): void {
  done.delete(videoId);
}

/** Pre-resolve a track's stream URL (hover/focus/touchstart intent). */
export function prefetchTrack(track: PrefetchableTrack | null | undefined): boolean {
  const id = track?.videoId;
  if (!id || done.has(id)) return false;
  if (inflight.has(id)) return false;
  const started = performance.now();
  const p = ipcInvoke<boolean>('player_prefetch', {
    track: {
      videoId: track.videoId,
      title: track.title,
      artist: track.artist,
      artworkUrl: track.artworkUrl,
      durationSec: track.durationSec ?? 0,
      albumBrowseId: track.albumId ?? '',
    },
  })
    .then((ok) => {
      inflight.delete(id);
      if (ok) done.add(id);
      if (LATENCY_DEBUG.on) {
        console.info(`[aelokia:latency] prefetch ${track?.title ?? id} → ${ok ? 'warm' : 'miss'} in ${Math.round(performance.now() - started)}ms`);
      }
      return Boolean(ok);
    })
    .catch(() => {
      inflight.delete(id);
      return false;
    });
  inflight.set(id, p);
  return true;
}

/** Hover/touchstart prefetch with the C2 debounce (~50 ms). */
export function prefetchOnHover(track: PrefetchableTrack | null | undefined): void {
  if (hoverTimer) clearTimeout(hoverTimer);
  hoverTimer = setTimeout(() => {
    hoverTimer = null;
    prefetchTrack(track);
  }, LATENCY_CONFIG.HOVER_DEBOUNCE_MS);
}

/** Prefetch the top N search/guess results (C2: search results render → warm top 3–5). */
export function prefetchTopResults(tracks: Array<PrefetchableTrack | null | undefined>, top = 3): void {
  let n = 0;
  for (const t of tracks) {
    if (n >= top) break;
    if (t && prefetchTrack(t)) n++;
  }
}

/** Cache read for tests: has this id been prefetched? */
export function isPrefetched(videoId: string): boolean {
  return done.has(videoId);
}
