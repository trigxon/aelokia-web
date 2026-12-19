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
import { audius, streamUrl, streamUrlOn, healthyHostNames } from './audius';
import { isSaavnSong, saavn } from './saavn';
import { stats } from './stats';
import { library } from './library';

/** Resolve a saavn song record for stream URL extraction (raw saavn shape). */
async function saavnSongLookup(videoId: string) {
  const raw = videoId.startsWith('S_') ? videoId.slice(2) : videoId;
  const song = await saavn.song(raw).catch(() => null);
  return song as { id: string; downloadUrl?: Array<{ quality: string; link: string }> } | null;
}

/** Quality ladder: best → worst direct CDN URLs for a saavn song. */
function saavnDownloadLadder(song: { downloadUrl?: Array<{ quality: string; link: string }> }): string[] {
  const ladder = song.downloadUrl ?? [];
  const byKbps = (k: number) => ladder.find((d) => d.quality === `${k}kbps`)?.link;
  const urls = [byKbps(320), byKbps(160), byKbps(96), byKbps(48), byKbps(12)].filter(Boolean) as string[];
  if (!urls.length && ladder.length) urls.push(ladder[ladder.length - 1].link);
  return urls;
}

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
          this.emitSnapshot();
        }
      });
      el.addEventListener('playing', () => {
        if (el === this.active) {
          this.isBuffering = false;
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
   *   2. retry the same track on the next healthy Audius host (keeping
   *      the position) for Audius-sourced tracks.
   *   3. only after every option failed, skip to the next track.
   */
  private async recoverStreamError(): Promise<void> {
    const track = this.queue[this.currentIndex];
    const at = this.active.currentTime;
    if (track?.videoId && isSaavnSong(track.videoId)) {
      const demoted = this.demoteSaavnSource(track.videoId);
      if (demoted) {
        this.error = 'Stream hiccup — switching quality';
        this.isBuffering = true;
        this.emitSnapshot();
        try {
          this.active.src = demoted;
          this.active.load();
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
      this.active.src = streamUrlOn(nextHost, track.videoId);
      this.active.load();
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

  private makeElement(): HTMLAudioElement {
    const el = new Audio();
    el.crossOrigin = 'anonymous';
    return el;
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

  /* ─── source resolution ─────────────────────────────────────── */

  /**
   * Resolve the best playable URL for a track.
   *
   * saavn tracks (`S_`-prefixed videoId): the song lookup returns direct
   * CDN links at 320/160/96 kbps. We cache the resolved URL + the quality
   * ladder so retries can step down instead of re-fetching, and so the
   * next-track preload can warm the exact same URL.
   */
  private streamCache = new Map<string, { url: string; ladder: string[] }>();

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
    if (track.videoId) return streamUrl(track.videoId);
    throw new Error('Track has no playable source');
  }

  /* ─── playback core ─────────────────────────────────────────── */

  private async load(el: HTMLAudioElement, track: BackendPlayableTrack): Promise<void> {
    const src = await this.resolveSource(track);
    if (el.src !== src) {
      el.src = src;
      el.load();
    }
  }

  private async playTrackAt(index: number): Promise<void> {
    if (index < 0 || index >= this.queue.length) return;
    this.currentIndex = index;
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
      this.updateMediaSession(track);
      this.startSnapshotLoop();
      this.schedulePersist();
      this.scheduleNextPreload();
    } catch (err) {
      this.isPlaying = false;
      this.isBuffering = false;
      this.error = err instanceof Error ? err.message : 'Playback failed';
    }
    this.emitSnapshot();
  }

  /**
   * Warm the standby element with the next track's stream so switches are
   * instant (the browser has already negotiated the range request). saavn
   * tracks warm almost immediately (direct CDN URLs, ~60 ms TTFB), so the
   * first warm fires at 1.5 s; a second sweep near the track's end catches
   * buffer evictions on long plays.
   */
  private scheduleNextPreload(): void {
    if (this.preloadTimer) clearTimeout(this.preloadTimer);
    this.preloadTimer = setTimeout(() => {
      this.preloadTimer = null;
      try {
        const nextIdx = this.nextIndex(false);
        if (nextIdx < 0) return;
        const next = this.queue[nextIdx];
        const key = `${nextIdx}:${next?.videoId ?? next?.playbackUrl ?? ''}`;
        if (!next || key === this.preloadedKey) return;
        this.preloadedKey = key;
        void this.load(this.standby, next).catch(() => {
          /* preload is best-effort */
        });
      } catch {
        /* preload is best-effort */
      }
    }, 1500);
  }

  /** The index advance() would move to, or -1 when playback would stop. */
  private nextIndex(allowAutomix: boolean): number {
    if (this.queue.length === 0) return -1;
    if (this.shuffle && this.queue.length > 1) {
      let n = this.currentIndex;
      while (n === this.currentIndex) n = Math.floor(Math.random() * this.queue.length);
      return n;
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
    let nextIndex: number;
    if (this.shuffle && this.queue.length > 1) {
      do {
        nextIndex = Math.floor(Math.random() * this.queue.length);
      } while (nextIndex === this.currentIndex);
    } else if (this.currentIndex + 1 < this.queue.length) {
      nextIndex = this.currentIndex + 1;
    } else if (this.repeat === 'all') {
      nextIndex = 0;
    } else if (this.automix && this.queue.length > 0) {
      // Smart Automix: queue ran dry — extend with a radio of the last track.
      const last = this.queue[this.queue.length - 1];
      try {
        const radio = await this.radioFor(last, 8);
        if (radio.length > 0) {
          this.queue = [...this.queue, ...radio];
          nextIndex = this.currentIndex + 1;
          this.emitSnapshot();
          return this.playTrackAt(nextIndex);
        }
      } catch {
        /* fall through */
      }
      this.isPlaying = false;
      this.emitSnapshot();
      return;
    } else {
      this.isPlaying = false;
      this.active.pause();
      this.emitSnapshot();
      return;
    }

    if (this.crossfadeSec > 0 && !forceSkip && this.isPlaying) {
      return this.crossfadeTo(nextIndex);
    }
    // Manual skip: quick 350 ms fade, then switch.
    if (userInitiated && this.isPlaying && this.crossfadeSec >= 0) {
      return this.crossfadeTo(nextIndex, Math.min(0.35, Math.max(0.2, this.crossfadeSec)));
    }
    return this.playTrackAt(nextIndex);
  }

  private async crossfadeTo(nextIndex: number, durationSec = this.crossfadeSec): Promise<void> {
    if (this.crossfading) {
      return this.playTrackAt(nextIndex);
    }
    this.crossfading = true;
    const from = this.active;
    const fromGain = this.gainOf(from);
    const to = this.standby;
    const toGain = this.gainOf(to);
    const track = this.queue[nextIndex];
    this.currentIndex = nextIndex;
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

  /* ─── queue commands ─────────────────────────────────────────── */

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
  }

  async playNextAll(args: { tracks: BackendPlayableTrack[] }): Promise<void> {
    this.queue.splice(this.currentIndex + 1, 0, ...(args.tracks ?? []));
    this.emitSnapshot();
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
    this.emitSnapshot();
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

  /* ─── radio (Audius artist radio) ───────────────────────────── */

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

  /* ─── snapshots ─────────────────────────────────────────────── */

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
    // 320 kbps; Audius serves MP3 320.
    const isSaavn = Boolean(track?.videoId && isSaavnSong(track.videoId));
    const q = isSaavn
      ? { ...QUALITY, codec: 'AAC', bitrateKbps: 320 }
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
    // Crossfade trigger near track end.
    if (
      this.crossfadeSec > 0 &&
      !this.crossfading &&
      this.active.duration > 0 &&
      this.active.currentTime >= this.active.duration - this.crossfadeSec - 0.25
    ) {
      let nextIndex = -1;
      if (this.shuffle && this.queue.length > 1) {
        do {
          nextIndex = Math.floor(Math.random() * this.queue.length);
        } while (nextIndex === this.currentIndex);
      } else if (this.currentIndex + 1 < this.queue.length) {
        nextIndex = this.currentIndex + 1;
      } else if (this.repeat === 'all') {
        nextIndex = 0;
      } else if (this.automix) {
        void this.advance(false, false);
        return;
      }
      if (nextIndex >= 0) {
        void this.crossfadeTo(nextIndex);
        return;
      }
    }
    // No-crossfade gapless: make sure the next stream is warm before the end.
    if (
      this.crossfadeSec <= 0 &&
      this.active.duration > 0 &&
      this.active.currentTime >= this.active.duration - 20 &&
      !this.preloadTimer
    ) {
      this.scheduleNextPreload();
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

  /* ─── persistence ───────────────────────────────────────────── */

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
    } catch {
      /* source no longer available — leave paused */
    }
  }

  /* ─── media session ──────────────────────────────────────────── */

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
    playbackMimeType: 'audio/mpeg',    durationMs: Math.round((t.duration || 0) * 1000),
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
    title: s.name || 'Unknown Title',
    artist: artists,
    album: s.album?.name || '',
    artworkUrl: art,
    videoId: `S_${s.id}`,
    playbackUrl: '',
    playbackMimeType: 'audio/mp4',
    durationMs: Math.round((Number(s.duration) || 0) * 1000),
  };
}

export const playerEngine = new PlayerEngine();
