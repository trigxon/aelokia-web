/**
 * AELOKIA player state — queue, shuffle/repeat, crossfade orchestration,
 * sleep timer, lyrics loading, Media Session and session persistence.
 */
import { browser } from '$app/environment';
import { engine } from '$lib/audio/engine';
import { findLyrics } from '$lib/api/lrclib';
import { streamUrl } from '$lib/api/audius';
import type { Lyrics, RepeatMode, SleepTimer, Track } from '$lib/types';
import { shuffled } from '$lib/utils';
import { library } from './library.svelte';
import { settings } from './settings.svelte';
import { toasts } from './toast.svelte';

const SESSION_KEY = 'aelokia.session.v1';

interface PersistedSession {
        queue: Track[];
        index: number;
        shuffle: boolean;
        repeat: RepeatMode;
        position: number;
        savedAt: number;
}

class PlayerState {
        queue: Track[] = $state([]);
        original: Track[] = $state([]);
        index = $state(-1);
        playing = $state(false);
        loading = $state(false);
        position = $state(0);
        duration = $state(0);
        buffered = $state(0);
        shuffle = $state(false);
        repeat: RepeatMode = $state('off');
        lyrics: Lyrics | null = $state(null);
        lyricsStatus = $state<'idle' | 'loading' | 'found' | 'none'>('idle');
        sleepTimer: SleepTimer | null = $state(null);
        sleepRemainingMin = $state(0);

        private booted = false;
        private token = 0;
        private fadeArmed = false;
        private errorStreak = 0;
        private playedFor = 0;
        private recordedIds = new Set<string>();
        private sleepEndOfTrack = false;
        private sessionSaveT: ReturnType<typeof setTimeout> | null = null;

        get current(): Track | null {
                return this.queue[this.index] ?? null;
        }

        /** What would play next (crossfade target / next button), honoring repeat. */
        peekNext(): { track: Track; index: number } | null {
                if (!this.queue.length) return null;
                if (this.repeat === 'one') return { track: this.queue[this.index], index: this.index };
                const nextIdx = this.index + 1;
                if (nextIdx < this.queue.length) return { track: this.queue[nextIdx], index: nextIdx };
                if (this.repeat === 'all' && this.queue.length) return { track: this.queue[0], index: 0 };
                return null;
        }

        get volume(): number {
                return settings.current.volume;
        }
        get muted(): boolean {
                return settings.current.muted;
        }

        /* ── boot & wiring ─────────────────────────────────────────── */

        boot() {
                if (!browser || this.booted) return;
                this.booted = true;

                engine.on('ended', () => this.onEnded());
                engine.on('error', () => {
                        this.loading = false;
                        this.errorStreak++;
                        toasts.push('Playback error — skipping this track', 'error');
                        if (this.errorStreak < 4) setTimeout(() => this.next(false), 900);
                        else {
                                this.playing = false;
                                this.errorStreak = 0;
                        }
                });
                engine.on('waiting', () => {
                        this.loading = true;
                });
                engine.on('playing', () => {
                        this.loading = false;
                        this.errorStreak = 0;
                });

                this.attachMediaHandlers();
                this.restoreSession();
                setInterval(() => this.tick(), 150);
        }

        private attachMediaHandlers() {
                if (!('mediaSession' in navigator)) return;
                const ms = navigator.mediaSession;
                try {
                        ms.setActionHandler('play', () => void this.playPause());
                        ms.setActionHandler('pause', () => void this.playPause());
                        ms.setActionHandler('previoustrack', () => this.prev());
                        ms.setActionHandler('nexttrack', () => this.next(true));
                        ms.setActionHandler('seekbackward', () => this.seek(Math.max(0, this.position - 10)));
                        ms.setActionHandler('seekforward', () => this.seek(this.position + 10));
                        ms.setActionHandler('stop', () => {
                                engine.pause();
                                this.playing = false;
                        });
                        ms.setActionHandler('seekto', (e) => {
                                if (typeof e.seekTime === 'number') this.seek(e.seekTime);
                        });
                } catch {
                        /* partial support is fine */
                }
        }

        private updateMediaSession() {
                if (!browser || !('mediaSession' in navigator)) return;
                const t = this.current;
                if (!t) return;
                try {
                        navigator.mediaSession.metadata = new MediaMetadata({
                                title: t.title,
                                artist: t.artist.name,
                                album: t.albumName ?? 'AELOKIA',
                                artwork: t.artwork
                                        ? [
                                                        { src: t.artwork.sm, sizes: '150x150', type: 'image/jpeg' },
                                                        { src: t.artwork.md, sizes: '480x480', type: 'image/jpeg' },
                                                        { src: t.artwork.lg, sizes: '1000x1000', type: 'image/jpeg' }
                                                ]
                                        : []
                        });
                } catch {
                        /* ignore */
                }
        }

        /* ── core loading ───────────────────────────────────────────── */

        /** Load `track` into the engine. Safe against races via tokens. */
        private async load(track: Track, autoplay: boolean): Promise<void> {
                this.token++;
                const my = this.token;
                this.fadeArmed = false;
                this.playedFor = 0;
                this.recordedIds = new Set<string>();
                this.lyrics = null;
                this.lyricsStatus = 'loading';
                this.loading = true;
                this.position = 0;
                this.buffered = 0;

                try {
                        await engine.loadTrack(streamUrl(track.id));
                        if (my !== this.token) return;
                        this.duration = engine.duration || track.duration;
                        this.loading = false;
                        if (autoplay) {
                                await engine.play();
                                this.playing = true;
                                this.updateMediaSession();
                        }
                        void this.fetchLyrics(track, my);
                        this.persistSession();
                } catch {
                        if (my !== this.token) return;
                        this.loading = false;
                        this.lyricsStatus = 'none';
                        this.errorStreak++;
                        toasts.push('Could not load this track', 'error');
                        if (this.errorStreak < 4 && this.queue.length > 1) {
                                setTimeout(() => this.next(false), 900);
                        } else {
                                this.playing = false;
                                this.errorStreak = 0;
                        }
                }
        }

        private async fetchLyrics(track: Track, my: number) {
                const result = await findLyrics(track);
                if (my !== this.token || this.current?.id !== track.id) return;
                this.lyrics = result;
                this.lyricsStatus = result ? 'found' : 'none';
        }

        /* ── public transport ───────────────────────────────────────── */

        async playContext(tracks: Track[], startIndex = 0, forceShuffle = false) {
                const list = tracks.filter((t) => t?.id);
                if (!list.length) return;
                engine.abortCrossfade();
                if (forceShuffle || (this.shuffle && !forceShuffle)) {
                        this.original = [...list];
                        const first = list[startIndex];
                        const rest = shuffled(list.filter((_, i) => i !== startIndex));
                        this.queue = first ? [first, ...rest] : rest;
                        this.index = 0;
                } else {
                        this.queue = [...list];
                        this.index = Math.min(Math.max(0, startIndex), list.length - 1);
                }
                await this.load(this.queue[this.index], true);
        }

        /** Play a single track immediately in its own queue context. */
        async playNow(track: Track, context?: Track[]) {
                if (context?.length) {
                        const idx = Math.max(0, context.findIndex((t) => t.id === track.id));
                        await this.playContext(context, idx);
                } else {
                        this.queue = [track];
                        this.original = [track];
                        this.index = 0;
                        await this.load(track, true);
                }
        }

        async playPause() {
                if (!this.current) {
                        // Nothing loaded — if a restored queue exists, resume it.
                        if (this.queue.length && this.index >= 0) {
                                await engine.play();
                                this.playing = true;
                        }
                        return;
                }
                if (this.playing) {
                        engine.pause();
                        this.playing = false;
                } else {
                        await engine.play();
                        this.playing = true;
                        this.updateMediaSession();
                }
                this.persistSession();
        }

        next(userInitiated = true) {
                if (!this.queue.length) return;
                if (this.index + 1 >= this.queue.length) {
                        if (this.repeat === 'all' || userInitiated) {
                                this.jumpTo(0);
                        } else {
                                // Natural end of queue with repeat off — stop at the top.
                                engine.pause();
                                this.playing = false;
                                this.jumpTo(0, { autoplay: false });
                        }
                } else {
                        this.jumpTo(this.index + 1);
                }
        }

        prev() {
                if (!this.queue.length) return;
                if (this.position > 3 || this.index <= 0) {
                        this.seek(0);
                        return;
                }
                this.jumpTo(this.index - 1);
        }

        /** Hard jump (no crossfade) to a queue index. */
        async jumpTo(idx: number, opts: { autoplay?: boolean } = {}) {
                if (idx < 0 || idx >= this.queue.length) return;
                this.index = idx;
                const autoplay = opts.autoplay ?? true;
                if (autoplay) {
                        await this.load(this.queue[idx], true);
                } else {
                        this.token++;
                        this.fadeArmed = false;
                        await this.load(this.queue[idx], false);
                }
        }

        seek(sec: number) {
                engine.seek(sec);
                this.position = Math.max(0, sec);
                this.persistSession();
        }

        setVolume(v: number) {
                settings.patchLive({ volume: Math.min(1, Math.max(0, v)), muted: false });
        }

        toggleMute() {
                settings.patchLive({ muted: !settings.current.muted });
        }

        /* ── queue management ──────────────────────────────────────── */

        toggleShuffle() {
                const cur = this.current;
                if (!this.shuffle) {
                        this.original = [...this.queue];
                        const rest = this.queue.filter((_, i) => i !== this.index);
                        this.queue = cur ? [cur, ...shuffled(rest)] : shuffled(this.queue);
                        this.index = cur ? 0 : 0;
                        this.shuffle = true;
                } else {
                        const list = this.original.length ? this.original : this.queue;
                        this.queue = [...list];
                        this.index = cur ? Math.max(0, this.queue.findIndex((t) => t.id === cur.id)) : 0;
                        this.shuffle = false;
                }
                this.persistSession();
        }

        cycleRepeat() {
                this.repeat = this.repeat === 'off' ? 'all' : this.repeat === 'all' ? 'one' : 'off';
                this.persistSession();
        }

        addToQueue(track: Track) {
                if (!track?.id) return;
                this.queue = [...this.queue, track];
                if (this.original.length) this.original = [...this.original, track];
                if (this.index === -1) {
                        void this.load(track, false);
                }
                toasts.push(`Added "${track.title}" to queue`);
        }

        playNext(track: Track) {
                if (!track?.id) return;
                if (!this.queue.length) {
                        void this.playNow(track);
                        return;
                }
                this.queue.splice(this.index + 1, 0, track);
                this.queue = [...this.queue];
                if (this.original.length) this.original.splice(this.index + 1, 0, track);
                toasts.push(`Playing "${track.title}" next`);
        }

        removeAt(i: number) {
                if (i < 0 || i >= this.queue.length) return;
                const wasCurrent = i === this.index;
                this.queue.splice(i, 1);
                this.queue = [...this.queue];
                if (i < this.index) this.index--;
                else if (wasCurrent) {
                        if (this.index >= this.queue.length) {
                                this.index = this.queue.length - 1;
                                this.playing = false;
                                engine.pause();
                        }
                }
        }

        moveInQueue(from: number, to: number) {
                if (from === to || from < 0 || to < 0 || from >= this.queue.length || to >= this.queue.length) return;
                const q = [...this.queue];
                const currentId = this.current?.id;
                const [m] = q.splice(from, 1);
                q.splice(to, 0, m);
                this.queue = q;
                this.index = Math.max(0, q.findIndex((t) => t.id === currentId));
        }

        clearQueue() {
                const cur = this.current;
                this.queue = cur ? [cur] : [];
                this.original = [];
                this.index = cur ? 0 : -1;
                toasts.push('Queue cleared — keeping the current track');
        }

        /* ── sleep timer ───────────────────────────────────────────── */

        startSleepTimer(kind: SleepTimer['kind'], minutes = 0) {
                if (kind === 'track') {
                        this.sleepEndOfTrack = true;
                        this.sleepTimer = { kind, minutes: 0, endsAt: 0 };
                        this.sleepRemainingMin = 0;
                        toasts.push('Sleep timer: stopping after this track');
                } else {
                        this.sleepEndOfTrack = false;
                        this.sleepTimer = { kind, minutes, endsAt: Date.now() + minutes * 60_000 };
                        this.sleepRemainingMin = minutes;
                        toasts.push(`Sleep timer set for ${minutes} minutes`);
                }
        }

        cancelSleepTimer() {
                this.sleepTimer = null;
                this.sleepEndOfTrack = false;
                this.sleepRemainingMin = 0;
                toasts.push('Sleep timer cancelled');
        }

        /* ── events / watcher ───────────────────────────────────────── */

        private onEnded() {
                const t = this.current;
                if (t) library.recordPlay(t);

                if (this.sleepEndOfTrack) {
                        engine.pause();
                        this.playing = false;
                        this.sleepTimer = null;
                        this.sleepEndOfTrack = false;
                        this.sleepRemainingMin = 0;
                        toasts.push('Sleep timer ended — good night');
                        return;
                }
                if (this.repeat === 'one') {
                        this.seek(0);
                        void engine.play();
                        this.playing = true;
                        return;
                }
                this.next(false);
        }

        private lastPosStateAt = 0;

        private tick() {
                if (!browser) return;
                if (this.playing || this.loading) {
                        this.position = engine.currentTime;
                        const d = engine.duration;
                        if (d && isFinite(d)) this.duration = d;
                        try {
                                const b = engine.el?.buffered;
                                if (b?.length) this.buffered = b.end(b.length - 1);
                        } catch {
                                /* not loaded yet */
                        }
                        this.playedFor += 0.15;
                }

                // Record a play once the track is meaningfully underway.
                const t = this.current;
                if (
                        this.playing &&
                        t &&
                        this.playedFor >= Math.min(30, Math.max(5, t.duration / 2)) &&
                        !this.recordedIds.has(t.id)
                ) {
                        this.recordedIds.add(t.id);
                        library.recordPlay(t);
                }

                // Crossfade trigger.
                if (
                        this.playing &&
                        settings.current.crossfadeSec > 0 &&
                        !engine.crossfading &&
                        !this.fadeArmed &&
                        this.duration > 0
                ) {
                        const remaining = this.duration - engine.currentTime;
                        if (remaining > 0 && remaining <= settings.current.crossfadeSec) {
                                const nxt = this.peekNext();
                                if (nxt && nxt.track.id !== t?.id) {
                                        this.fadeArmed = true;
                                        this.beginCrossfade(nxt.track, nxt.index);
                                } else if (nxt && this.repeat === 'one') {
                                        this.fadeArmed = true;
                                        this.beginCrossfade(nxt.track, nxt.index);
                                }
                        }
                }

                // Sleep timer countdown.
                if (this.sleepTimer && this.sleepTimer.kind === 'minutes') {
                        const left = Math.ceil((this.sleepTimer.endsAt - Date.now()) / 60_000);
                        if (left !== this.sleepRemainingMin) this.sleepRemainingMin = Math.max(0, left);
                        if (Date.now() >= this.sleepTimer.endsAt) {
                                this.fadeOutAndSleep();
                        }
                }

                // Media Session position state (≈ once per second).
                const now = performance.now();
                if (this.playing && now - this.lastPosStateAt > 1000) {
                        this.lastPosStateAt = now;
                        try {
                                if ('mediaSession' in navigator && 'setPositionState' in navigator.mediaSession) {
                                        navigator.mediaSession.setPositionState({
                                                duration: this.duration || 1,
                                                position: Math.min(this.position, this.duration || 1),
                                                playbackRate: settings.current.tempo || 1
                                        });
                                }
                        } catch {
                                /* ignore */
                        }
                }
        }

        private fadeOutAndSleep() {
                const steps = 8;
                const base = settings.current.volume;
                let i = 0;
                const iv = setInterval(() => {
                        i++;
                        engine.setVolume(base * (1 - i / steps), false);
                        if (i >= steps) {
                                clearInterval(iv);
                                engine.pause();
                                engine.setVolume(base, settings.current.muted);
                                this.playing = false;
                                this.sleepTimer = null;
                                this.sleepRemainingMin = 0;
                                toasts.push('Sleep timer ended — good night');
                        }
                }, 250);
        }

        private async beginCrossfade(track: Track, targetIdx: number) {
                this.token++;
                const my = this.token;
                this.playedFor = 0;
                this.recordedIds = new Set<string>();
                this.lyrics = null;
                this.lyricsStatus = 'loading';
                try {
                        await engine.startCrossfade(streamUrl(track.id), settings.current.crossfadeSec, () => {
                                if (my !== this.token) return;
                                this.index = targetIdx;
                                this.duration = engine.duration || track.duration;
                                this.position = engine.currentTime;
                                this.playing = true;
                                this.loading = false;
                                this.fadeArmed = false;
                                this.updateMediaSession();
                                void this.fetchLyrics(track, my);
                                this.persistSession();
                        });
                } catch {
                        this.fadeArmed = false;
                }
        }

        /* ── persistence ────────────────────────────────────────────── */

        private persistSession() {
                if (!browser || this.sessionSaveT) return;
                this.sessionSaveT = setTimeout(() => {
                        this.sessionSaveT = null;
                        const session: PersistedSession = {
                                queue: this.queue.slice(0, 150),
                                index: this.index,
                                shuffle: this.shuffle,
                                repeat: this.repeat,
                                position: this.position,
                                savedAt: Date.now()
                        };
                        try {
                                localStorage.setItem(SESSION_KEY, JSON.stringify(session));
                        } catch {
                                /* quota — skip */
                        }
                }, 1200);
        }

        private restoreSession() {
                try {
                        const raw = localStorage.getItem(SESSION_KEY);
                        if (!raw) return;
                        const s = JSON.parse(raw) as PersistedSession;
                        if (!s?.queue?.length || !s.queue[s.index]?.id) return;
                        this.queue = s.queue;
                        this.original = this.shuffle ? [] : [...s.queue];
                        this.index = s.index;
                        this.shuffle = s.shuffle;
                        this.repeat = s.repeat ?? 'off';
                        this.position = 0;
                        // Load the restored track paused at its last position (no autoplay).
                        const track = this.queue[this.index];
                        void (async () => {
                                try {
                                        await engine.loadTrack(streamUrl(track.id));
                                        engine.seek(s.position);
                                        this.position = s.position;
                                        this.duration = engine.duration || track.duration;
                                        void this.fetchLyrics(track, ++this.token);
                                } catch {
                                        /* offline — leave the queue visible, playable on retry */
                                }
                        })();
                } catch {
                        /* corrupt session — ignore */
                }
        }
}

export const player = new PlayerState();
