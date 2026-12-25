/**
 * AELOKIA Web player engine — the browser equivalent of the desktop's Rust
 * player. Implements the exact `player_*` command surface and emits
 * `player:snapshot` events shaped identically, so the untouched frontend
 * queue, seek bar, now playing view, lyrics and mini player all work.
 *
 * Streaming source: the Audius public API (see audius.ts).
 * Crossfade: two HTMLAudioElements routed through the shared Web Audio graph.
 */
import { audioGraph } from './audio';
import { eventBus } from './bus';
import { idbGet, idbPut, STORE } from './idb';
import { prefs } from './prefs';
import { audius, streamUrl, streamUrlOn, healthyHostNames, type BackendYtTrack } from './audius';
import { decodeEntities, isSaavnSong, saavn, saavnDownloadLadder } from './saavn';
import { ytmusic, isYouTubeId } from './ytmusic';
import { stats } from './stats';
import { library } from './library';
import { resolvePlayability, type PlayabilityEntry } from './playability';

/**
 * §2.4/2.5: record a play outcome against the playability service so the
 * search UI can gate Play buttons on real outcomes and the metrics report
 * `play_success_rate` from actual clicks, not guesses.
 */
async function notePlayOutcome(track: BackendPlayableTrack, state: 'playable' | 'preview' | 'unavailable', stage: string, reason?: string): Promise<void> {
  const key = track.videoId ?? track.playbackUrl ?? '';
  if (!key) return;
  try {
    await resolvePlayability(key, async () => ({ state, stage, reason }));
  } catch { /* metrics only — never block playback */ }
}

/** Consult the playability service from UI-side code (gate Top results). */
export async function probePlayability(key: string, probe: () => Promise<{ state: 'playable' | 'preview' | 'unavailable'; stage: string; reason?: string }>): Promise<PlayabilityEntry> {
  return resolvePlayability(key, probe);
}

/** Resolve a saavn song record for stream URL extraction (raw saavn shape). */
async function saavnSongLookup(videoId: string) {
  const raw = videoId.startsWith('S_') ? videoId.slice(2) : videoId;
  const song = await saavn.song(raw).catch(() => null);
  return song as { id: string; downloadUrl?: Array<{ quality: string; link: string }> } | null;
}

// saavnDownloadLadder moved to saavn.ts (shared with the search-side
// playability gate) — imported above with the other saavn exports.

export interface BackendPlayableTrack {
  title: string;
  artist: string;
  album: string;
  artworkUrl: string;
  videoId: string;
  playbackUrl: string;
  playbackMimeType: string;
  durationMs: number;
  isPodcast?: boolean;
}

export type RepeatMode = 'off' | 'all' | 'one';

interface SessionSnapshot {
  queue: BackendPlayableTrack[];
  currentIndex: number;
  positionMs: number;
  shuffle: boolean;
  repeat: RepeatMode;
  volume: number;
}

const QUALITY = {
  codec: 'MP3',
  bitrateKbps: 320,
  isLossless: false,
  sampleRateKhz: 44.1,
  bitDepth: 16,
};

function log(...args: unknown[]): void {
  if (prefs.get<boolean>('verboseLogs', false)) console.debug('[player]', ...args);
}

class PlayerEngine {
  queue: BackendPlayableTrack[] = [];
  currentIndex = 0;
  isPlaying = false;
  isBuffering = false;
  volume = prefs.get<number>('playerVolume', 0.82);
  private preMuteVolume = 0.82;
  muted = false;
  shuffle = false;
  repeat: RepeatMode = 'off';
  speed = 1.0;
  sleepMinutes: number | null = null;
  private sleepDeadline: number | null = null;
  error: string | null = null;

  private crossfadeSec = 0;
  private automix = false;
  private skipSilence = false;

  private elA = this.makeElement();
  private elB = this.makeElement();
  private active: HTMLAudioElement = this.elA;
  private standby: HTMLAudioElement = this.elB;
  private gainA = this.makeGain(this.elA);
  private gainB = this.makeGain(this.elB);
  private gainMap = new Map<HTMLAudioElement, GainNode>();
  private crossfading = false;
  private blobUrls = new Map<string, string>();
  private snapTimer: ReturnType<typeof setInterval> | null = null;
  private silentSince: number | null = null;
  private persistTimer: ReturnType<typeof setTimeout> | null = null;
  private trackStartedAt = 0;
  private currentLogged = false;
  private streamRetries = 0;
  private preloadTimer: ReturnType<typeof setTimeout> | null = null;
  private preloadedKey: string | null = null;
  private waitingSince: number | null = null;
  private pendingShuffleNext: number | null = null;
  private tickCount = 0;

  constructor() {
    this.gainMap.set(this.elA, this.gainA);
    this.gainMap.set(this.elB, this.gainB);
    for (const el of [this.elA, this.elB]) {
      el.preload = 'auto';
      el.addEventListener('ended', () => {
        if (el === this.active) this.onTrackEnded();
      });
      el.addEventListener('waiting', () => {
        if (el === this.active) {
          this.isBuffering = true;
          if (this.waitingSince === null) this.waitingSince = Date.now();
          this.emitSnapshot();
        }
      });
      el.addEventListener('playing', () => {
        if (el === this.active) {
          this.isBuffering = false;
          this.waitingSince = null;
          this.error = null;
          this.streamRetries = 0;
          this.emitSnapshot();
        }
      });
      el.addEventListener('error', () => {
        if (el !== this.active || el.src.includes('about:blank')) return;
        void this.recoverStreamError();
      });
    }
  }

  /**
   * A stream failed mid-playback. Recovery ladder:
   *   1. saavn tracks: step down the cached quality ladder (320→160→96…) —
   *      instant, no API round-trip.
   *   2. YouTube tracks: step down the engine's candidate ladder (instant),
   *      then a fresh ladder run, then the re-release search — the same
   *      recording found on saavn keeps the song playing (Native's
   *      resolveCatalogTrackId behaviour).
   *   3. Audius tracks: retry on the next healthy host (keeping the position).
   *   4. only after every option failed, skip to the next track.
   */
  private async recoverStreamError(): Promise<void> {
    const track = this.queue[this.currentIndex];
    const at = this.active.currentTime;
    if (track?.videoId && isYouTubeId(track.videoId)) {
      const swap = async (url: string): Promise<boolean> => {
        try {
          this.setSrc(this.active, url);
          if (at > 1) this.active.currentTime = Math.max(0, at - 1);
          await this.active.play();
          this.error = null;
          this.isBuffering = false;
          this.streamRetries = 0;
          this.emitSnapshot();
          return true;
        } catch {
          return false;
        }
      };
      // 1. Next candidate in the ladder — same instant quality as saavn demotion.
      const demoted = ytmusic.demote(track.videoId);
      if (demoted) {
        this.error = 'Stream hiccup — switching source';
        this.isBuffering = true;
        this.emitSnapshot();
        if (await swap(demoted)) return;
      }
      // 2. Fresh engine run (cache-busted) — the ladder may pick another client.
      this.error = 'Stream hiccup — re-resolving';
      this.isBuffering = true;
      this.emitSnapshot();
      const fresh = await ytmusic.reResolve(track.videoId).catch(() => null);
      if (fresh && (await swap(fresh))) return;
      // 3. Re-release: same recording on saavn keeps the song playing in place.
      const rerelease = await this.resolveSaavnReRelease(track).catch(() => null);
      if (rerelease) {
        this.sourceOverrides.set(track.videoId, rerelease);
        this.error = 'Stream hiccup — alternate source';
        this.isBuffering = true;
        this.emitSnapshot();
        if (await swap(rerelease)) return;
        this.sourceOverrides.delete(track.videoId);
      }
      ytmusic.invalidate(track.videoId);
      this.error = 'Playback failed — trying the next track';
      this.emitSnapshot();
      setTimeout(() => void this.advance(true, true), 900);
      return;
    }
    if (track?.videoId && isSaavnSong(track.videoId)) {
      const demoted = this.demoteSaavnSource(track.videoId);
      if (demoted) {
        this.error = 'Stream hiccup — switching quality';
        this.isBuffering = true;
        this.emitSnapshot();
        try {
          this.setSrc(this.active, demoted);
          if (at > 1) this.active.currentTime = Math.max(0, at - 1);
          await this.active.play();
          this.error = null;
          this.isBuffering = false;
          this.streamRetries = 0;
          this.emitSnapshot();
          return;
        } catch {
          /* keep demoting / fall through */
        }
      }
      this.error = 'Playback failed — trying the next track';
      this.emitSnapshot();
      setTimeout(() => void this.advance(true, true), 900);
      return;
    }
    if (!track?.videoId || this.streamRetries >= healthyHostNames().length) {
      this.error = 'Playback failed — trying the next track';
      this.emitSnapshot();
      setTimeout(() => void this.advance(true, true), 900);
      return;
    }
    this.streamRetries += 1;
    const hosts = healthyHostNames();
    const nextHost = hosts[this.streamRetries % hosts.length];
    this.error = `Stream hiccup — retrying (${this.streamRetries})`;
    this.isBuffering = true;
    this.emitSnapshot();
    try {
      this.setSrc(this.active, streamUrlOn(nextHost, track.videoId));
      if (at > 1) this.active.currentTime = Math.max(0, at - 1);
      await this.active.play();
      this.error = null;
      this.isBuffering = false;
      this.emitSnapshot();
    } catch {
      // That host failed too — keep cycling before giving up.
      void this.recoverStreamError();
    }
  }

  /**
   * Re-release fallback (Native: resolveCatalogTrackId): the same recording
   * found on the saavn catalog, duration-checked within ±30 s.
   */
  private async resolveSaavnReRelease(track: BackendPlayableTrack): Promise<string | null> {
    try {
      const query = `${track.title} ${track.artist}`.trim();
      if (!query) return null;
      const results = await saavn.searchSongs(query, 5);
      if (!results.length) return null;
      const expectedSec = (track.durationMs || 0) / 1000;
      const best = results.find((s) => expectedSec > 0 && Math.abs((Number(s.duration) || 0) - expectedSec) <= 30) ?? results[0];
      if (!best?.id) return null;
      const song = await saavn.song(best.id).catch(() => null);
      if (!song) return null;
      const ladder = saavnDownloadLadder(song as { downloadUrl?: Array<{ quality: string; link: string }> });
      const url = ladder[0] ?? '';
      if (url) this.streamCache.set(`S_${best.id}`, { url, ladder });
      return url || null;
    } catch {
      return null;
    }
  }

  private makeElement(): HTMLAudioElement {
    // NO crossOrigin here: googlevideo serves media without ACAO and
    // <audio> playback itself needs no CORS — a blanket 'anonymous' makes
    // every direct URL fail to load. CORS mode is chosen per source instead
    // (setSrc below) so the Web Audio analyser only gets fed CORS-clean
    // sources (proxy / instance-local URLs).
    const el = new Audio();
    return el;
  }

  /** Assign a source with the right CORS mode per URL class. */
  private setSrc(el: HTMLAudioElement, src: string): void {
    const proxied = src.includes('/api/yt-audio?') || src.includes('/api/audio-proxy?');
    const instanceLocal = /^https?:\/\/[^/]*(invidious|inv\.|yewtu\.|nadeko|chocolatemoo|tiekoetter|f5\.si)/i.test(src);
    if (proxied || instanceLocal) el.crossOrigin = 'anonymous';
    else el.crossOrigin = null;
    el.src = src;
    el.load();
  }

  private makeGain(el: HTMLAudioElement): GainNode {
    // Created lazily once the AudioContext exists (first user gesture).
    void el;
    return null as unknown as GainNode;
  }

  private ensureGains(): void {
    audioGraph.ensure();
    for (const [el] of this.gainMap) {
      if (!this.gainMap.get(el)) {
        const src = audioGraph.attach(el);
        const g = audioGraph.ctx!.createGain();
        try {
          src.disconnect();
        } catch {
          /* ignore */
        }
        src.connect(g);
        g.connect(audioGraph.input!);
        this.gainMap.set(el, g);
      }
    }
  }

  private gainOf(el: HTMLAudioElement): GainNode {
    return this.gainMap.get(el)!;
  }

  /* ─── source resolution ─────────────────────────────────── */

  /**
   * Resolve the best playable URL for a track.
   *
   * saavn tracks (`S_`-prefixed videoId): the song lookup returns direct
   * CDN links at 320/160/96 kbps. We cache the resolved URL + the quality
   * ladder so retries can step down instead of re-fetching, and so the
   * next-track preload can warm the exact same URL.
   */
  private streamCache = new Map<string, { url: string; ladder: string[] }>();
  /** Re-released sources per videoId — a working stream after mid-song failures. */
  private sourceOverrides = new Map<string, string>();

  private async resolveSaavnSource(videoId: string): Promise<string> {
    const hit = this.streamCache.get(videoId);
    if (hit) return hit.url;
    const song = await saavnSongLookup(videoId);
    if (!song) return '';
    const ladder = saavnDownloadLadder(song);
    const url = ladder[0] ?? '';
    if (url) this.streamCache.set(videoId, { url, ladder });
    return url;
  }

  /** Step down the cached quality ladder after a stream error. */
  private demoteSaavnSource(videoId: string): string | null {
    const hit = this.streamCache.get(videoId);
    if (!hit) return null;
    const idx = hit.ladder.indexOf(hit.url);
    const next = idx >= 0 ? hit.ladder.slice(idx + 1) : [];
    if (!next.length) return null;
    hit.url = next[0];
    return hit.url;
  }

  private async resolveSource(track: BackendPlayableTrack): Promise<string> {
    if (track.playbackUrl) {
      if (track.playbackUrl.startsWith('idb://')) {
        const key = track.playbackUrl.slice('idb://'.length);
        const cached = this.blobUrls.get(key);
        if (cached) return cached;
        const blob = await idbGet<Blob>(STORE.BLOBS, key);
        if (blob) {
          const url = URL.createObjectURL(blob);
          this.blobUrls.set(key, url);
          return url;
        }
        // Download evicted — fall back to streaming the same track.
        const entry = await library.downloadByKey(key).catch(() => undefined);
        const videoId = track.videoId || entry?.videoId;
        if (videoId && isSaavnSong(videoId)) return this.resolveSaavnSource(videoId);
        if (videoId && isYouTubeId(videoId)) return ytmusic.resolveStream(videoId).then((s) => s.url);
        if (videoId) return streamUrl(videoId);
        throw new Error('Downloaded copy is no longer available');
      }
      return track.playbackUrl; // http(s) URL or object URL
    }
    if (track.videoId && isSaavnSong(track.videoId)) {
      const url = await this.resolveSaavnSource(track.videoId);
      if (url) return url;
      throw new Error('Could not resolve stream');
    }
    // YouTube (the global catalog): the engine's candidate ladder with the
    // direct-vs-proxy decision is resolved inside ytmusic.resolveStream.
    if (track.videoId && isYouTubeId(track.videoId)) {
      // A source override holds a re-released copy (same recording found on
      // another catalog) after the original resolution failed mid-song.
      const override = this.sourceOverrides.get(track.videoId);
      if (override) return override;
      // §2.2 stage 5 — query-variant expansion: when the canonical InnerTube
      // ladder yields nothing (embed-restricted, DRM-flagged, deleted), retry
      // the same song as a normalized text search before giving up. The
      // sanity gate (§2.3) is applied by the search-side matcher; the player
      // only retries and plays what the catalog itself returned for the query.
      const s = await ytmusic.resolveStream(track.videoId).catch(() => null);
      if (s?.url) return s.url;
      const alt = await this.resolveViaQueryVariants(track);
      if (alt) return alt;
      throw new Error('Could not resolve stream');
    }
    if (track.videoId) return streamUrl(track.videoId);
    throw new Error('Track has no playable source');
  }

  /**
   * §2.2 stage 5: alternate query expansion for resolution. Strips
   * parenthetical noise ("(Official Video)", "(Audio)", "(Lyrics)") and
   * version markers, tries `title + artist`, `title + "official audio"`,
   * `title + "topic"` on the global catalog, and accepts the first hit that
   * passes the §2.3 metadata sanity check (title ≥ 0.75 trigram, primary
   * artist, duration ±3–5s). Returns null when nothing sane matches —
   * better to fail than play the wrong song.
   */
  private async resolveViaQueryVariants(track: BackendPlayableTrack): Promise<string | null> {
    const { metadataSanity } = await import('./playability');
    const rawTitle = track.title || '';
    const stripped = rawTitle
      .replace(/\((official\s+(video|audio|music\s*video|lyric[s]?\s*video)|audio|lyrics|lyric|hd|hq)\)/gi, ' ')
      .replace(/\[(official\s+(video|audio)|audio|lyrics)\]/gi, ' ')
      .replace(/\b(official\s+(video|audio))\b/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const primaryArtist = (track.artist || '').split(/,\s*/)[0]?.split(/\s*•\s*/)[0] ?? '';
    const queries = [
      `${stripped} ${primaryArtist}`.trim(),
      `${stripped} official audio`,
      `${stripped} topic`,
      stripped,
    ].filter((q) => q.length > 2);
    const seen = new Set<string>([track.videoId ?? '']);
    for (const query of [...new Set(queries)]) {
      try {
        const results = await ytmusic.searchSongs(query, 5);
        const best = results
          .filter((r) => r.videoId && !seen.has(r.videoId))
          .find((r) => metadataSanity(
            { title: stripped, artist: primaryArtist, durationSec: (track.durationMs || 0) / 1000 || undefined },
            { title: r.title, artist: r.artist, durationSec: r.durationSeconds || undefined },
            { remix: /remix|slowed|sped|edit|acoustic/i.test(rawTitle) },
          ));
        if (best) {
          const s = await ytmusic.resolveStream(best.videoId);
          if (track.videoId) this.sourceOverrides.set(track.videoId, s.url);
          return s.url;
        }
        for (const r of results) if (r.videoId) seen.add(r.videoId);
      } catch { /* variant exhausted — try the next */ }
    }
    return null;
  }

  /* ─── playback core ─────────────────────────────────────── */

  private async load(el: HTMLAudioElement, track: BackendPlayableTrack, force = false): Promise<void> {
    // C4 hedged fallback: primary resolution starts immediately; if it
    // doesn't produce a URL within ~120 ms (saavn CDN hits land in ~60 ms,
    // so the common path never hedges), race the re-release leg (the same
    // recording found on another catalog) in parallel. First URL wins;
    // the re-release override is remembered for future failures.
    const primary = this.resolveSource(track).then(
      (url) => ({ leg: 'primary', url }),
      (err) => ({ leg: 'primary', url: '', err }),
    ) as Promise<{ leg: string; url: string; err?: unknown }>;
    let hedge: Promise<{ leg: string; url: string }> | null = null;
    const startHedge = () => {
      if (hedge) return hedge;
      hedge = this.resolveSaavnReRelease(track)
        .then((url) => ({ leg: 're-release', url: url ?? '' }))
        .catch(() => ({ leg: 're-release', url: '' }));
      return hedge;
    };
    const timer = setTimeout(startHedge, 120);
    try {
      let winner = await primary;
      if (!winner.url && hedge) {
        const alt = await hedge;
        if (alt.url) winner = { leg: alt.leg, url: alt.url };
      }
      if (winner.url) {
        if (winner.leg !== 'primary' && track.videoId) {
          this.sourceOverrides.set(track.videoId, winner.url);
          this.noteFallbackUsed(track, winner.leg);
        }
        if (force || el.src !== winner.url) this.setSrc(el, winner.url);
        return;
      }
      const err = winner.err;
      throw err instanceof Error ? err : new Error('Could not resolve stream');
    } finally {
      clearTimeout(timer);
    }
  }

  /** C8: fallback_used beacon (best-effort, never blocks playback). */
  private noteFallbackUsed(track: BackendPlayableTrack, leg: string): void {
    try {
      eventBus.emit('player:beacon', { kind: 'fallback_used', leg, videoId: track.videoId ?? '', ts: Date.now() });
    } catch { /* instrumentation only */ }
  }

  /** Seconds of playable runway an element currently holds. */
  private bufferedAhead(el: HTMLAudioElement): number {
    try {
      const t = el.currentTime;
      for (let i = 0; i < el.buffered.length; i++) {
        if (el.buffered.start(i) <= t + 0.5 && el.buffered.end(i) > t) {
          return el.buffered.end(i) - t;
        }
      }
      return 0;
    } catch {
      return 0;
    }
  }

  /** True when the standby element already holds a healthy buffer. */
  private standbyIsWarm(): boolean {
    return this.standby.readyState >= 2 && this.bufferedAhead(this.standby) > 10;
  }

  private async playTrackAt(index: number): Promise<void> {
    if (index < 0 || index >= this.queue.length) return;
    this.currentIndex = index;
    this.pendingShuffleNext = null;
    const track = this.queue[index];
    this.ensureGains();
    audioGraph.resume();
    this.isBuffering = true;
    this.trackStartedAt = Date.now();
    this.currentLogged = false;
    this.emitSnapshot();
    // If the standby element already holds this exact track (preloaded),
    // swap elements instead of re-loading: playback starts with no gap.
    const preloadKey = `${index}:${track.videoId ?? track.playbackUrl ?? ''}`;
    if (this.preloadedKey === preloadKey) {
      const from = this.active;
      const to = this.standby;
      this.active = to;
      this.standby = from;
      this.preloadedKey = null;
      try {
        to.playbackRate = this.speed;
        this.gainOf(to).gain.value = 1;
        this.gainOf(from).gain.value = 0;
        from.pause();
        from.currentTime = 0;
        await to.play();
        this.isPlaying = true;
        this.isBuffering = false;
        this.error = null;
        this.streamRetries = 0;
        this.updateMediaSession(track);
        this.startSnapshotLoop();
        this.schedulePersist();
        this.scheduleNextPreload();
        this.emitSnapshot();
        return;
      } catch {
        // Preload went stale (evicted buffer) — fall through to a fresh load.
        this.active = from;
        this.standby = to;
      }
    }
    try {
      await this.load(this.active, track);
      this.active.playbackRate = this.speed;
      this.gainOf(this.active).gain.value = 1;
      await this.active.play();
      this.isPlaying = true;
      this.isBuffering = false;
      this.error = null;
      this.streamRetries = 0;
      this.preloadedKey = null;
      void notePlayOutcome(track, 'playable', 'primary');
      this.updateMediaSession(track);
      this.startSnapshotLoop();
      this.schedulePersist();
      this.scheduleNextPreload();
    } catch (err) {
      this.isPlaying = false;
      this.isBuffering = false;
      this.error = err instanceof Error ? err.message : 'Playback failed';
      void notePlayOutcome(track, 'unavailable', 'primary', this.error);
    }
    this.emitSnapshot();
  }

  /**
   * Warm the standby element with the next track's stream so switches are
   * instant (the browser has already negotiated the range request). saavn
   * tracks resolve to direct CDN links within ~60 ms, so the first warm
   * fires early (400 ms after track start). Near the track's end the sweep
   * re-warms a buffer the browser evicted during a long play, and the track
   * after next gets its stream URL pre-resolved so the following swap skips
   * the API round-trip entirely.
   */
  private scheduleNextPreload(delayMs = 400): void {
    if (this.preloadTimer) clearTimeout(this.preloadTimer);
    this.preloadTimer = setTimeout(() => {
      this.preloadTimer = null;
      try {
        const nextIdx = this.nextIndex(false);
        if (nextIdx < 0) return;
        const next = this.queue[nextIdx];
        if (!next) return;
        const key = `${nextIdx}:${next.videoId ?? next.playbackUrl ?? ''}`;
        const cold = !this.standbyIsWarm();
        if (key !== this.preloadedKey || cold) {
          this.preloadedKey = key;
          // `force` matters when the src string is unchanged but the buffer
          // went cold — load() alone would skip the request entirely.
          void this.load(this.standby, next, cold).catch(() => {
            /* preload is best-effort */
          });
        }
        // Deep warm (linear queues): pre-resolve the track after next so the
        // next swap's resolveSource() is a cache hit.
        if (!this.shuffle && nextIdx + 1 < this.queue.length) {
          const after = this.queue[nextIdx + 1];
          if (after?.videoId && isSaavnSong(after.videoId)) {
            void this.resolveSaavnSource(after.videoId).catch(() => undefined);
          }
          if (after?.videoId && isYouTubeId(after.videoId)) {
            void ytmusic.resolveStream(after.videoId).then((s) => s.url).catch(() => undefined);
          }
        }
      } catch {
        /* preload is best-effort */
      }
    }, delayMs);
  }

  /** The index advance() would move to, or -1 when playback would stop. */
  private nextIndex(allowAutomix: boolean): number {
    if (this.queue.length === 0) return -1;
    if (this.shuffle && this.queue.length > 1) {
      // Pre-commit the shuffle pick so the standby preload and the actual
      // transition agree — otherwise the warmed track and the played track
      // would differ and shuffle handoffs could never be gapless.
      if (this.pendingShuffleNext === null || this.pendingShuffleNext >= this.queue.length) {
        let n = this.currentIndex;
        while (n === this.currentIndex) n = Math.floor(Math.random() * this.queue.length);
        this.pendingShuffleNext = n;
      }
      return this.pendingShuffleNext;
    }
    if (this.currentIndex + 1 < this.queue.length) return this.currentIndex + 1;
    if (this.repeat === 'all') return 0;
    if (allowAutomix && this.automix) return this.currentIndex + 1; // queue grows in advance()
    return -1;
  }

  async toggle(): Promise<void> {
    if (this.isPlaying) return this.pause();
    return this.resume();
  }

  async resume(): Promise<void> {
    if (!this.queue.length) return;
    audioGraph.resume();
    try {
      await this.active.play();
      this.isPlaying = true;
      this.error = null;
      this.startSnapshotLoop();
    } catch (err) {
      this.error = err instanceof Error ? err.message : 'Cannot play';
    }
    this.emitSnapshot();
  }

  async pause(): Promise<void> {
    this.active.pause();
    this.isPlaying = false;
    this.silentSince = null;
    this.emitSnapshot();
    this.schedulePersist();
  }

  /**
   * Part C — pre-resolve on intent. Warms the stream cache for a track
   * WITHOUT touching any audio element (the playing element is never
   * disturbed). The next playTrackAt/load for this track becomes a
   * cache hit: zero network wait on the common path.
   *
   * Called from hover/focus/touchstart on result rows, from the stable
   * top guess suggestion, and for the top search results.
   */
  async prefetch(args: { track: BackendPlayableTrack }): Promise<boolean> {
    const track = args?.track;
    const videoId = track?.videoId;
    if (!videoId) return false;
    try {
      if (isSaavnSong(videoId)) {
        const url = await this.resolveSaavnSource(videoId);
        return Boolean(url);
      }
      if (isYouTubeId(videoId)) {
        const s = await ytmusic.resolveStream(videoId);
        return Boolean(s?.url);
      }
    } catch {
      return false; // prefetch is best-effort, never surface errors
    }
    return false;
  }

  seek(positionMs: number): void {
    const target = Math.max(0, positionMs) / 1000;
    this.active.currentTime = target;
    this.silentSince = null;
    this.emitSnapshot();
  }

  async next(userInitiated = true): Promise<void> {
    return this.advance(userInitiated, false);
  }

  private async advance(userInitiated: boolean, forceSkip: boolean): Promise<void> {
    if (this.queue.length === 0) return;
    const idx = this.nextIndex(true);
    if (idx < 0) {
      this.isPlaying = false;
      this.active.pause();
      this.emitSnapshot();
      return;
    }
    // Smart Automix: nextIndex() returns currentIndex+1 when the queue ran
    // dry and automix is on — grow the queue first so the index is valid.
    if (idx >= this.queue.length) {
      const last = this.queue[this.queue.length - 1];
      try {
        const radio = await this.radioFor(last, 8);
        if (radio.length > 0) {
          this.queue = [...this.queue, ...radio];
          this.emitSnapshot();
        } else {
          this.isPlaying = false;
          this.emitSnapshot();
          return;
        }
      } catch {
        this.isPlaying = false;
        this.emitSnapshot();
        return;
      }
    }

    if (this.crossfadeSec > 0 && !forceSkip && this.isPlaying) {
      return this.crossfadeTo(idx);
    }
    // Manual skip: quick 350 ms fade, then switch.
    if (userInitiated && this.isPlaying && this.crossfadeSec >= 0) {
      return this.crossfadeTo(idx, Math.min(0.35, Math.max(0.2, this.crossfadeSec)));
    }
    return this.playTrackAt(idx);
  }

  private async crossfadeTo(nextIndex: number, durationSec = this.crossfadeSec): Promise<void> {
    if (this.crossfading) {
      return this.playTrackAt(nextIndex);
    }
    this.crossfading = true;
    // Natural transition — count the finishing track as played (only tracks
    // under 30 s are still unlogged at this point).
    this.logCurrentPlay(true);
    const from = this.active;
    const fromGain = this.gainOf(from);
    const to = this.standby;
    const toGain = this.gainOf(to);
    const track = this.queue[nextIndex];
    this.currentIndex = nextIndex;
    this.pendingShuffleNext = null;
    this.ensureGains();
    audioGraph.resume();
    this.isBuffering = true;
    this.emitSnapshot();
    try {
      await this.load(to, track);
      to.playbackRate = this.speed;
      toGain.gain.setValueAtTime(0, audioGraph.ctx!.currentTime);
      await to.play();
      const now = audioGraph.ctx!.currentTime;
      fromGain.gain.setValueAtTime(fromGain.gain.value, now);
      fromGain.gain.linearRampToValueAtTime(0, now + durationSec);
      toGain.gain.setValueAtTime(0, now);
      toGain.gain.linearRampToValueAtTime(1, now + durationSec);
      this.active = to;
      this.standby = from;
      this.isPlaying = true;
      this.isBuffering = false;
      this.error = null;
      this.streamRetries = 0;
      this.preloadedKey = null;
      this.trackStartedAt = Date.now();
      this.currentLogged = false;
      this.updateMediaSession(track);
      this.emitSnapshot();
      this.schedulePersist();
      this.scheduleNextPreload();
      setTimeout(() => {
        from.pause();
        from.currentTime = 0;
        this.crossfading = false;
      }, durationSec * 1000 + 150);
    } catch (err) {
      this.crossfading = false;
      return this.playTrackAt(nextIndex);
    }
  }

  private onTrackEnded(): void {
    this.logCurrentPlay(true);
    if (this.repeat === 'one') {
      this.active.currentTime = 0;
      void this.active.play();
      return;
    }
    void this.advance(false, false);
  }

  /* ─── queue commands ─────────────────────────────────── */

  async play(args: { track: BackendPlayableTrack; startRadio?: boolean }): Promise<void> {
    this.applyAudioPrefs();
    if (args.startRadio) {
      const radio = await this.radioFor(args.track, 12).catch(() => [] as BackendPlayableTrack[]);
      this.queue = [args.track, ...radio];
    } else {
      this.queue = [args.track];
    }
    return this.playTrackAt(0);
  }

  async playQueue(args: { tracks: BackendPlayableTrack[]; startIndex: number }): Promise<void> {
    this.applyAudioPrefs();
    this.queue = [...(args.tracks ?? [])];
    return this.playTrackAt(Math.max(0, args.startIndex ?? 0));
  }

  async playNext(args: { track: BackendPlayableTrack }): Promise<void> {
    this.queue.splice(this.currentIndex + 1, 0, args.track);
    this.emitSnapshot();
    // Warm the newly inserted next track right away.
    this.scheduleNextPreload();
  }

  async playNextAll(args: { tracks: BackendPlayableTrack[] }): Promise<void> {
    this.queue.splice(this.currentIndex + 1, 0, ...(args.tracks ?? []));
    this.emitSnapshot();
    this.scheduleNextPreload();
  }

  async addToQueue(args: { track: BackendPlayableTrack }): Promise<void> {
    this.queue.push(args.track);
    this.emitSnapshot();
  }

  async addToQueueAll(args: { tracks: BackendPlayableTrack[] }): Promise<void> {
    this.queue.push(...(args.tracks ?? []));
    this.emitSnapshot();
  }

  async removeAt(args: { index: number }): Promise<void> {
    const idx = args.index;
    if (idx < 0 || idx >= this.queue.length) return;
    this.queue.splice(idx, 1);
    if (idx < this.currentIndex) this.currentIndex -= 1;
    if (this.currentIndex >= this.queue.length) this.currentIndex = Math.max(0, this.queue.length - 1);
    this.emitSnapshot();
  }

  async moveInQueue(args: { oldIndex: number; newIndex: number }): Promise<void> {
    const { oldIndex, newIndex } = args;
    if (oldIndex === newIndex || oldIndex < 0 || oldIndex >= this.queue.length) return;
    const [item] = this.queue.splice(oldIndex, 1);
    const insertAt = Math.max(0, Math.min(newIndex, this.queue.length));
    this.queue.splice(insertAt, 0, item);
    // Keep the current pointer on the same track.
    const currentId = this.queue[this.currentIndex]?.videoId ?? null;
    if (currentId !== null) {
      const nextIdx = this.queue.findIndex((t) => t.videoId === currentId);
      if (nextIdx >= 0) this.currentIndex = nextIdx;
    }
    this.emitSnapshot();
  }

  async clearUpcoming(): Promise<void> {
    this.queue = this.queue.slice(0, this.currentIndex + 1);
    this.emitSnapshot();
  }

  async seekToQueueItem(args: { index: number }): Promise<void> {
    return this.playTrackAt(args.index);
  }

  async toggleShuffle(): Promise<void> {
    this.shuffle = !this.shuffle;
    this.pendingShuffleNext = null;
    this.emitSnapshot();
    this.scheduleNextPreload();
  }

  async cycleRepeat(): Promise<void> {
    this.repeat = this.repeat === 'off' ? 'all' : this.repeat === 'all' ? 'one' : 'off';
    this.emitSnapshot();
  }

  async stopAndClear(): Promise<void> {
    this.active.pause();
    this.queue = [];
    this.currentIndex = 0;
    this.isPlaying = false;
    this.positionMs = 0;
    this.emitSnapshot();
  }

  async setSpeed(args: { speed: number }): Promise<void> {
    this.speed = Math.max(0.5, Math.min(2.5, args.speed ?? 1));
    this.active.playbackRate = this.speed;
    this.emitSnapshot();
  }

  async setSleepTimer(args: { minutes: number | null }): Promise<void> {
    if (args.minutes === null || args.minutes <= 0) {
      this.sleepMinutes = null;
      this.sleepDeadline = null;
    } else {
      this.sleepMinutes = args.minutes;
      this.sleepDeadline = Date.now() + args.minutes * 60_000;
    }
    this.emitSnapshot();
  }

  setVolume(volume: number): void {
    const clamped = Math.max(0, Math.min(1, volume));
    this.volume = clamped;
    this.muted = clamped === 0;
    if (clamped > 0) this.preMuteVolume = clamped;
    audioGraph.setMasterGain(clamped);
    prefs.set('playerVolume', clamped);
    this.emitSnapshot();
  }

  toggleMute(): void {
    this.setVolume(this.muted ? this.preMuteVolume || 0.82 : 0);
  }

  applyAudioPrefs(): void {
    this.crossfadeSec = prefs.get<boolean>('crossfadeEnabled', false)
      ? Math.max(0, prefs.get<number>('crossfadeSeconds', 6))
      : 0;
    this.automix = prefs.get<boolean>('autoMixEnabled', false) || prefs.get<boolean>('autoplaySimilar', true);
    this.skipSilence = prefs.get<boolean>('skipSilence', false);
    audioGraph.setLoudness(prefs.get<'off' | 'track' | 'album'>('loudnessMode', 'off'));
  }

  refreshOverlapPrefs(): void {
    this.applyAudioPrefs();
  }

  cancelCrossfade(): void {
    if (this.crossfading) {
      this.gainOf(this.standby).gain.value = 0;
      this.standby.pause();
      this.gainOf(this.active).gain.value = 1;
      this.crossfading = false;
    }
  }

  /* ─── radio (Audius artist radio) ───────────────────── */

  private async radioFor(track: BackendPlayableTrack, limit: number): Promise<BackendPlayableTrack[]> {
    const out: BackendPlayableTrack[] = [];
    const seen = new Set([track.videoId]);
    // saavn first: more real songs by the same artist.
    try {
      const artists = await saavn.searchArtists(track.artist, 3);
      const exact = artists.find((a) => (a.name || '').toLowerCase() === (track.artist || '').toLowerCase()) ?? artists[0];
      if (exact?.id) {
        const songs = await saavn.artistSongs(exact.id, 1);
        for (const s of songs) {
          const playable = toPlayableSaavn(s);
          if (seen.has(playable.videoId)) continue;
          seen.add(playable.videoId);
          out.push(playable);
          if (out.length >= limit) return out;
        }
      }
    } catch {
      /* continue with the global catalog */
    }
    // YouTube radio: the global catalog fills artist radios for music the
    // regional catalogs lack.
    try {
      const ytSongs = await ytmusic.searchSongs(`${track.artist}`.trim(), 24);
      for (const s of ytSongs) {
        const playable = toPlayableYt(s);
        if (seen.has(playable.videoId)) continue;
        seen.add(playable.videoId);
        out.push(playable);
        if (out.length >= limit) return out;
      }
    } catch {
      /* continue with audius */
    }
    try {
      const byArtist = await audius.searchTracks(track.artist, 24);
      for (const t of byArtist) {
        if (seen.has(t.id)) continue;
        seen.add(t.id);
        out.push(toPlayable(t));
        if (out.length >= limit) return out;
      }
    } catch {
      /* continue with trending */
    }
    try {
      const trending = await saavn.searchSongs('top hits', 24);
      for (const s of trending) {
        const playable = toPlayableSaavn(s);
        if (seen.has(playable.videoId)) continue;
        seen.add(playable.videoId);
        out.push(playable);
        if (out.length >= limit) return out;
      }
    } catch {
      /* fall through to audius trending */
    }
    try {
      const trending = await audius.trending(undefined, 'week', 24);
      for (const t of trending) {
        if (seen.has(t.id)) continue;
        seen.add(t.id);
        out.push(toPlayable(t));
        if (out.length >= limit) return out;
      }
    } catch {
      /* give up quietly */
    }
    return out;
  }

  /* ─── snapshots ───────────────────────────────────── */

  get positionMs(): number {
    return this.active.currentTime * 1000;
  }
  private set positionMs(_v: number) {
    /* read-only view of the active element */
  }

  get durationMs(): number {
    if (Number.isFinite(this.active.duration) && this.active.duration > 0) {
      return this.active.duration * 1000;
    }
    return this.queue[this.currentIndex]?.durationMs ?? 0;
  }

  snapshot(): Record<string, unknown> {
    const track = this.queue[this.currentIndex] ?? null;
    // Quality reporting matches the source: saavn streams are AAC up to
    // 320 kbps; Audius serves MP3 320; YouTube reports the engine's chosen
    // candidate (Opus ~160 kbps by default).
    const isSaavn = Boolean(track?.videoId && isSaavnSong(track.videoId));
    const ytCand = track?.videoId && isYouTubeId(track.videoId) ? ytmusic.currentCandidate(track.videoId) : null;
    const q = isSaavn
      ? { ...QUALITY, codec: 'AAC', bitrateKbps: 320 }
      : ytCand
        ? {
            ...QUALITY,
            codec: (ytCand.mime || '').includes('opus') ? 'OPUS' : 'AAC',
            bitrateKbps: ytCand.kbps || 130,
            sampleRateKhz: (ytCand.mime || '').includes('opus') ? 48 : 44.1,
          }
        : { ...QUALITY };
    return {
      current: track,
      queue: this.queue,
      currentIndex: this.currentIndex,
      isPlaying: this.isPlaying,
      isBuffering: this.isBuffering,
      positionMs: this.active.currentTime * 1000,
      durationMs: this.durationMs,
      volume: this.muted ? 0 : this.volume,
      shuffleEnabled: this.shuffle,
      repeatMode: this.repeat,
      speed: this.speed,
      sleepMinutes: this.sleepMinutes,
      error: this.error,
      quality: { ...q },
      stream: {
        audioCodec: q.codec,
        bitrateKbps: q.bitrateKbps,
        isLossless: q.isLossless,
        bitDepth: q.bitDepth,
        samplingRateKhz: q.sampleRateKhz,
      },
    };
  }

  emitSnapshot(): void {
    eventBus.emit('player:snapshot', this.snapshot());
  }

  private startSnapshotLoop(): void {
    if (this.snapTimer) return;
    this.snapTimer = setInterval(() => {
      this.tick();
    }, 250);
  }

  private tick(): void {
    if (!this.isPlaying) {
      if (this.snapTimer) {
        clearInterval(this.snapTimer);
        this.snapTimer = null;
      }
      return;
    }
    // Sleep timer
    if (this.sleepDeadline !== null && Date.now() >= this.sleepDeadline) {
      const target = this.active;
      const g = this.gainOf(this.active);
      const now = audioGraph.ctx?.currentTime ?? 0;
      if (g && now) {
        g.gain.setValueAtTime(g.gain.value, now);
        g.gain.linearRampToValueAtTime(0, now + 2.5);
      } else {
        target.volume = 0;
      }
      setTimeout(() => {
        void this.pause();
        this.sleepDeadline = null;
        if (g) g.gain.value = 1;
        target.volume = 1;
        this.emitSnapshot();
      }, 2600);
      this.sleepDeadline = null;
      return;
    }
    // Stall watchdog: a 'waiting' state that never resolves is healed by
    // reloading at the same position — quicker than waiting for the error
    // event, and the listener recovers from real failures either way.
    if (this.isBuffering && this.waitingSince !== null && Date.now() - this.waitingSince > 4000) {
      this.waitingSince = null;
      void this.healStall();
      return;
    }
    // Crossfade trigger near track end.
    if (
      this.crossfadeSec > 0 &&
      !this.crossfading &&
      this.active.duration > 0 &&
      this.active.currentTime >= this.active.duration - this.crossfadeSec - 0.25
    ) {
      const idx = this.nextIndex(false);
      if (idx >= 0) {
        void this.crossfadeTo(idx);
        return;
      }
      if (this.automix) {
        void this.advance(false, false);
        return;
      }
    }
    // No-crossfade gapless: keep the next stream warm near the end; the
    // preload sweep re-loads cold buffers by itself.
    if (
      this.crossfadeSec <= 0 &&
      this.active.duration > 0 &&
      this.active.currentTime >= this.active.duration - 20
    ) {
      this.scheduleNextPreload();
    }
    // True gapless handoff: with no crossfade configured and the standby
    // fully warmed, start the next track a beat before the active element
    // fires 'ended' — the audible gap between tracks disappears.
    if (
      this.crossfadeSec <= 0 &&
      this.active.duration > 0 &&
      !this.crossfading &&
      this.repeat !== 'one' &&
      !this.isBuffering
    ) {
      const remaining = this.active.duration - this.active.currentTime;
      if (remaining <= 0.35) {
        const idx = this.nextIndex(false);
        if (
          idx >= 0 &&
          idx < this.queue.length &&
          this.standby.readyState >= 3 &&
          this.bufferedAhead(this.standby) > 4 &&
          this.preloadedKey === `${idx}:${this.queue[idx]?.videoId ?? this.queue[idx]?.playbackUrl ?? ''}`
        ) {
          this.logCurrentPlay(true); // the 'ended' event will never fire now
          void this.playTrackAt(idx); // instant swap onto the warm element
          return;
        }
      }
    }
    // Skip silence.
    if (this.skipSilence && audioGraph.analyser && !this.isBuffering) {
      const frame = audioGraph.spectrumFrame();
      if (frame) {
        const rms = new DataView(frame).getFloat32(4, true);
        if (rms < 0.012) {
          if (this.silentSince === null) this.silentSince = Date.now();
          else if (Date.now() - this.silentSince > 1200 && this.active.currentTime > 1) {
            this.active.currentTime += 1.5; // jump over the silent patch
            this.silentSince = null;
          }
        } else {
          this.silentSince = null;
        }
      }
    }
    // Log the play into the listening stats after 30 seconds.
    if (!this.currentLogged && this.active.currentTime > 30) {
      this.logCurrentPlay(false);
    }
    // Idle emission control: the UI interpolates position locally, so the
    // 250ms snapshot is only needed for changes the UI can't predict —
    // emit at full rate for the first 2s after a track change, then 1Hz.
    const elapsedMs = Date.now() - this.trackStartedAt;
    if (elapsedMs > 2000 && this.tickCount % 4 !== 0 && !this.isBuffering) {
      this.tickCount = (this.tickCount + 1) % 4;
      return;
    }
    this.tickCount = (this.tickCount + 1) % 4;
    this.emitSnapshot();
  }

  /** Reload the current position after a prolonged stall (same source). */
  private async healStall(): Promise<void> {
    const track = this.queue[this.currentIndex];
    if (!track || !this.isPlaying) return;
    const at = this.active.currentTime;
    try {
      this.error = 'Rebuffering…';
      this.emitSnapshot();
      await this.load(this.active, track, true);
      this.active.playbackRate = this.speed;
      if (at > 1) this.active.currentTime = Math.max(0, at - 1);
      await this.active.play();
      this.error = null;
      this.emitSnapshot();
    } catch {
      void this.recoverStreamError();
    }
  }

  private logCurrentPlay(completed: boolean): void {
    const track = this.queue[this.currentIndex];
    if (!track || this.currentLogged) return;
    this.currentLogged = true;
    stats.notePlay({
      title: track.title,
      artist: track.artist,
      album: track.album || '',
      durationSec: Math.round((this.durationMs || track.durationMs || 0) / 1000),
      atSec: Math.floor(Date.now() / 1000),
      completed,
    });
  }

  /* ─── persistence ─────────────────────────────────── */

  async persistNow(): Promise<void> {
    const snap: SessionSnapshot = {
      queue: this.queue.slice(0, 200),
      currentIndex: this.currentIndex,
      positionMs: this.active.currentTime * 1000,
      shuffle: this.shuffle,
      repeat: this.repeat,
      volume: this.volume,
    };
    await idbPut(STORE.SESSION, snap, 'current').catch(() => undefined);
  }

  private schedulePersist(): void {
    if (this.persistTimer) clearTimeout(this.persistTimer);
    this.persistTimer = setTimeout(() => void this.persistNow(), 1500);
  }

  async restoreSession(): Promise<void> {
    const snap = await idbGet<SessionSnapshot>(STORE.SESSION, 'current').catch(() => undefined);
    if (!snap || !Array.isArray(snap.queue) || snap.queue.length === 0) return;
    this.queue = snap.queue;
    this.currentIndex = Math.min(snap.currentIndex ?? 0, snap.queue.length - 1);
    this.shuffle = Boolean(snap.shuffle);
    this.repeat = snap.repeat ?? 'off';
    this.setVolume(snap.volume ?? this.volume);
    try {
      const track = this.queue[this.currentIndex];
      await this.load(this.active, track);
      this.active.currentTime = (snap.positionMs ?? 0) / 1000;
      this.isPlaying = false;
      this.updateMediaSession(track);
      this.scheduleNextPreload(1500);
    } catch {
      /* source no longer available — leave paused */
    }
  }

  /* ─── media session ──────────────────────────────────── */

  private updateMediaSession(track: BackendPlayableTrack): void {
    if (!('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title,
        artist: track.artist,
        album: track.album || 'AELOKIA',
        artwork: track.artworkUrl ? [{ src: track.artworkUrl, sizes: '480x480', type: 'image/jpeg' }] : [],
      });
      navigator.mediaSession.setActionHandler('play', () => void this.resume());
      navigator.mediaSession.setActionHandler('pause', () => void this.pause());
      navigator.mediaSession.setActionHandler('previoustrack', () => void this.previous());
      navigator.mediaSession.setActionHandler('nexttrack', () => void this.advance(true, false));
      navigator.mediaSession.setActionHandler('seekto', (d) => {
        if (d.seekTime != null) this.seek(d.seekTime * 1000);
      });
    } catch {
      /* MediaSession unsupported */
    }
  }

  async previous(): Promise<void> {
    if (this.active.currentTime > 3) {
      this.seek(0);
      return;
    }
    const prev = this.currentIndex > 0 ? this.currentIndex - 1 : this.queue.length - 1;
    return this.playTrackAt(prev);
  }

  debugMixState(): string {
    return JSON.stringify({
      queue: this.queue.length,
      index: this.currentIndex,
      crossfading: this.crossfading,
      playing: this.isPlaying,
    });
  }
}

/** Audius track → playable queue item. */
export function toPlayable(t: {
  id: string;
  title?: string;
  duration?: number;
  artwork?: Record<string, string> | null;
  user?: { name?: string; handle?: string };
  album_backlink?: { playlist_name?: string } | null;
}): BackendPlayableTrack {
  const art = t.artwork?.['480x480'] || t.artwork?.['150x150'] || '';
  return {
    title: t.title || 'Unknown Title',
    artist: t.user?.name || t.user?.handle || 'Unknown Artist',
    album: t.album_backlink?.playlist_name || '',
    artworkUrl: art,
    videoId: t.id,
    playbackUrl: '',
    playbackMimeType: 'audio/mpeg',
    durationMs: Math.round((t.duration || 0) * 1000),
  };
}

/** YouTube track (engine shape) → playable queue item. */
export function toPlayableYt(t: BackendYtTrack): BackendPlayableTrack {
  return {
    title: t.title || 'Unknown Title',
    artist: t.artist || 'YouTube Music',
    album: t.album || '',
    artworkUrl: t.artworkUrl || '',
    videoId: t.videoId,
    playbackUrl: '',
    playbackMimeType: '',
    durationMs: Math.round((t.durationSeconds ?? 0) * 1000),
  };
}

/** saavn song (raw API shape) → playable queue item, `S_` id for stream resolution. */
function toPlayableSaavn(s: {
  id: string;
  name?: string;
  duration?: string | number;
  primaryArtists?: string | Array<{ name: string }>;
  featuredArtists?: string | Array<{ name: string }>;
  album?: { name?: string };
  image?: Array<{ quality: string; link: string }>;
}): BackendPlayableTrack {
  const artists = typeof s.primaryArtists === 'string'
    ? s.primaryArtists
    : Array.isArray(s.primaryArtists)
      ? s.primaryArtists.map((a) => a.name).join(', ')
      : 'Unknown Artist';
  const art = s.image?.find((i) => i.quality === '500x500')?.link ?? s.image?.[s.image.length - 1]?.link ?? '';
  return {
    title: decodeEntities(s.name || 'Unknown Title'),
    artist: decodeEntities(artists),
    album: decodeEntities(s.album?.name || ''),
    artworkUrl: art,
    videoId: `S_${s.id}`,
    playbackUrl: '',
    playbackMimeType: 'audio/mp4',
    durationMs: Math.round((Number(s.duration) || 0) * 1000),
  };
}

export const playerEngine = new PlayerEngine();
