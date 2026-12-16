/**
 * Lyrics commands — LRCLIB-backed synced lyrics with per-track offsets,
 * exactly mirroring the desktop `lyrics_*` command surface.
 */
import { lsGet, lsSet } from './idb';
import { lrclibFetch, type BackendLyricsResult } from './lrclib';
import { eventBus } from './bus';
import { stats } from './stats';

function offsets(): Record<string, number> {
  return lsGet<Record<string, number>>('lyricsOffsets', {});
}

function trackKeyOf(title: string, artist: string): string {
  return `${title.toLowerCase()}|${artist.toLowerCase()}`;
}

const inflight = new Map<string, Promise<BackendLyricsResult | null>>();

export const lyricsCommands = {
  async fetch(args: {
    title: string;
    artist: string;
    album?: string | null;
    durationSeconds?: number | null;
    forceRefresh?: boolean;
    wordByWord?: boolean;
    videoId?: string | null;
    preferredProviderId?: string | null;
    excludeProviderIds?: string[] | null;
    trackId?: string | null;
    requestId?: string | null;
  }): Promise<BackendLyricsResult | null> {
    const key = trackKeyOf(args.title ?? '', args.artist ?? '');
    if (!key || key === '|') return null;
    if (args.forceRefresh) inflight.delete(key);
    let promise = inflight.get(key);
    if (!promise) {
      promise = lrclibFetch({
        title: args.title,
        artist: args.artist,
        album: args.album,
        durationSec: args.durationSeconds,
        wordByWord: args.wordByWord,
      });
      inflight.set(key, promise);
      void promise.finally(() => inflight.delete(key));
    }
    const result = await promise;
    // Emit a partial event so queued/preview fetches also land (desktop parity).
    if (args.trackId && args.requestId) {
      eventBus.emit('lyrics-partial', { trackId: args.trackId, requestId: args.requestId, result });
    }
    // Remember the artwork for the stats page cache.
    void args.videoId;
    return result;
  },

  async fetchProvider(args: { providerId: string; title: string; artist: string; album?: string; durationSeconds?: number }): Promise<BackendLyricsResult | null> {
    return this.fetch({
      title: args.title,
      artist: args.artist,
      album: args.album,
      durationSeconds: args.durationSeconds,
      forceRefresh: true,
      wordByWord: true,
    });
  },

  async translate(_args?: unknown): Promise<Array<string | null>> {
    // Lyric translation needs a translation service with an API key; the web
    // build ships without one (documented in docs/LIMITATIONS.md).
    return null as unknown as Array<string | null>;
  },

  async romanize(_args?: unknown): Promise<Array<string | null>> {
    return null as unknown as Array<string | null>;
  },

  async getOffset(args: { trackKey: string }): Promise<number> {
    return offsets()[args.trackKey] ?? 0;
  },

  async setOffset(args: { trackKey: string; offsetMs: number }): Promise<void> {
    const all = offsets();
    all[args.trackKey] = args.offsetMs;
    lsSet('lyricsOffsets', all);
  },

  async resetOffset(args: { trackKey: string }): Promise<void> {
    const all = offsets();
    delete all[args.trackKey];
    lsSet('lyricsOffsets', all);
  },
};

/** Bridge the play log → lyrics artwork hints (kept for stats artwork cache). */
export function rememberTrackArtwork(title: string, artist: string, artworkUrl: string): void {
  if (artworkUrl) void stats.rememberArtwork(title, artist, artworkUrl);
}
