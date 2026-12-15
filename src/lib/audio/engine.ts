/**
 * AELOKIA audio engine.
 *
 * Two HTMLAudioElements (A/B) power gapless crossfades. Each element plays
 * natively until a running AudioContext is available, at which point it is
 * routed through the Web Audio graph:
 *
 *   elA ─ MediaElementSource ─ gainA ─┐
 *                                     ├─ mixBus ─ preamp ─ EQ(×15) ─
 *   elB ─ MediaElementSource ─ gainB ─┘
 *            … ─ normalizer ─ analyser ─ master ─ destination
 *
 * The A/B pair powers crossfades, the biquad chain is the 15-band equalizer,
 * the normalizer is a real DynamicsCompressor, and the analyser drives the
 * visualizer and skip-silence detection.
 *
 * Robustness: some environments (embedded webviews, strict autoplay rules)
 * keep an AudioContext suspended, which would freeze any element connected
 * to it. The graph therefore only connects once the context is actually
 * running — until then the elements play directly and EQ / visualizer /
 * skip-silence / crossfade gracefully degrade (hard cuts, element volume).
 */
import { EQ_BANDS, EQ_Q } from './eq';

type EngineEvent = 'ended' | 'error' | 'waiting' | 'playing' | 'swap';

type Listener = (e: Event) => void;

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class AudioEngine {
	private ctx: AudioContext | null = null;
	private els: HTMLAudioElement[] = [];
	private sources: MediaElementAudioSourceNode[] = [];
	private gains: GainNode[] = [];
	private mixBus: GainNode | null = null;
	private preamp: GainNode | null = null;
	private eqNodes: BiquadFilterNode[] = [];
	private normalizer: DynamicsCompressorNode | null = null;
	private analyser: AnalyserNode | null = null;
	private master: GainNode | null = null;

	private listeners = new Map<EngineEvent, Set<Listener>>();
	private gestureBound = false;

	active = 0;
	playing = false;

	private volume = 0.9;
	private muted = false;
	private userTempo = 1;
	private preservePitch = true;
	private skipSilenceOn = false;
	private silenceBoost = false;
	private silenceCheckTimer: ReturnType<typeof setInterval> | null = null;
	private lastSilentAt = 0;

	/** Pending DSP settings, applied as soon as the graph connects. */
	private pendingEqGains: number[] = new Array(EQ_BANDS.length).fill(0);
	private pendingPreamp = 1;
	private pendingNormalization = false;

	private fade: {
		incoming: number;
		timer: ReturnType<typeof setTimeout>;
	} | null = null;

	get el(): HTMLAudioElement {
		return this.els[this.active];
	}
	get other(): HTMLAudioElement {
		return this.els[1 - this.active];
	}
	/** True once elements are routed through the live Web Audio graph. */
	get webAudio(): boolean {
		return this.sources.length === 2 && !!this.ctx && this.ctx.state === 'running';
	}
	get crossfading(): boolean {
		return this.fade !== null;
	}

	on(event: EngineEvent, fn: Listener): () => void {
		if (!this.listeners.has(event)) this.listeners.set(event, new Set());
		this.listeners.get(event)!.add(fn);
		return () => this.listeners.get(event)?.delete(fn);
	}

	private emit(event: EngineEvent) {
		this.listeners.get(event)?.forEach((fn) => fn(new Event(event)));
	}

	/* ── element + context setup ─────────────────────────────── */

	/** Create the two audio elements (idempotent). */
	init() {
		if (this.els.length) return;
		for (let i = 0; i < 2; i++) {
			const el = document.createElement('audio');
			el.preload = 'auto';
			el.crossOrigin = 'anonymous'; // must precede any src assignment (CORS-clean Web Audio)
			el.dataset.slot = String(i);
			el.addEventListener('ended', () => {
				if (Number(el.dataset.slot) === this.active && !this.fade) this.emit('ended');
			});
			el.addEventListener('error', () => {
				if (Number(el.dataset.slot) === this.active) this.emit('error');
			});
			el.addEventListener('waiting', () => {
				if (Number(el.dataset.slot) === this.active) this.emit('waiting');
			});
			el.addEventListener('playing', () => {
				if (Number(el.dataset.slot) === this.active) this.emit('playing');
			});
			this.els.push(el);
		}
		this.applyVolume();
		this.applyTempo();
	}

	/** Create the AudioContext and static chain (sources connect later). */
	private ensureCtx() {
		if (this.ctx) return;
		try {
			const AC =
				window.AudioContext ||
				(window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
			if (!AC) return;
			this.ctx = new AC();
			this.mixBus = this.ctx.createGain();
			this.preamp = this.ctx.createGain();
			this.normalizer = this.ctx.createDynamicsCompressor();
			this.analyser = this.ctx.createAnalyser();
			this.analyser.fftSize = 2048;
			this.analyser.smoothingTimeConstant = 0.72;
			this.master = this.ctx.createGain();

			let node: AudioNode = this.mixBus;
			node = node.connect(this.preamp);
			for (let b = 0; b < EQ_BANDS.length; b++) {
				const f = this.ctx.createBiquadFilter();
				f.type = 'peaking';
				f.frequency.value = EQ_BANDS[b];
				f.Q.value = EQ_Q;
				f.gain.value = 0;
				this.eqNodes.push(f);
				node = node.connect(f);
			}
			node.connect(this.normalizer).connect(this.analyser).connect(this.master).connect(this.ctx.destination);

			// Any user gesture anywhere on the page un-suspends the context.
			if (!this.gestureBound && typeof document !== 'undefined') {
				this.gestureBound = true;
				const resume = () => {
					if (this.ctx && this.ctx.state === 'suspended') {
						void this.ctx.resume().catch(() => undefined);
					}
				};
				document.addEventListener('pointerdown', resume, { capture: true, passive: true });
				document.addEventListener('keydown', resume, { capture: true });
			}
		} catch {
			this.ctx = null;
		}
	}

	/** Route both elements into the graph — one-way, only done once. */
	private connectGraph() {
		if (!this.ctx || this.sources.length === 2) return false;
		try {
			for (let i = 0; i < 2; i++) {
				this.sources[i] = this.ctx.createMediaElementSource(this.els[i]);
				this.gains[i] = this.ctx.createGain();
				this.sources[i].connect(this.gains[i]).connect(this.mixBus!);
				// Hand volume control over to the master gain.
				this.els[i].volume = 1;
				this.els[i].muted = false;
			}
			this.gains[0].gain.value = 1;
			this.gains[1].gain.value = 0;
			this.eqNodes.forEach((f, i) => {
				f.gain.value = this.pendingEqGains[i] ?? 0;
			});
			this.preamp!.gain.value = this.pendingPreamp;
			this.applyNormalization(this.pendingNormalization);
			this.applyVolume();
			return true;
		} catch {
			this.sources = [];
			this.gains = [];
			return false;
		}
	}

	/**
	 * Resume the context (race-guarded: some environments never settle the
	 * resume promise), then connect the graph if it is actually running.
	 */
	private async activateGraph(): Promise<boolean> {
		this.init();
		this.ensureCtx();
		if (!this.ctx) return false;
		if (this.ctx.state === 'suspended') {
			try {
				await Promise.race([this.ctx.resume().catch(() => undefined), delay(300)]);
			} catch {
				/* keep going — elements can still play directly */
			}
		}
		if (this.ctx.state === 'running' && this.sources.length !== 2) {
			this.connectGraph();
		}
		return this.webAudio;
	}

	// Kept for API compatibility with earlier call sites.
	async unlock(): Promise<void> {
		await this.activateGraph();
	}

	/* ── transport ────────────────────────────────────────────── */

	async loadTrack(url: string): Promise<void> {
		this.init();
		await this.activateGraph();
		this.abortCrossfade();
		const el = this.el;
		el.src = url;
		this.applyTempo();
		return new Promise((resolve, reject) => {
			let settled = false;
			const ok = () => {
				if (settled) return;
				settled = true;
				cleanup();
				resolve();
			};
			const fail = () => {
				if (settled) return;
				settled = true;
				cleanup();
				reject(new Error('Failed to load audio stream'));
			};
			const cleanup = () => {
				el.removeEventListener('canplaythrough', ok);
				el.removeEventListener('loadeddata', ok);
				el.removeEventListener('error', fail);
				clearTimeout(timer);
			};
			el.addEventListener('canplaythrough', ok, { once: true });
			el.addEventListener('loadeddata', ok, { once: true });
			el.addEventListener('error', fail, { once: true });
			// Bail out instead of hanging forever on a dead CDN edge.
			const timer = setTimeout(fail, 20_000);
			el.load();
		});
	}

	async play(): Promise<void> {
		this.init();
		await this.activateGraph();
		await this.el.play();
		this.playing = true;
		this.startSilenceWatch();
	}

	pause(): void {
		this.el?.pause();
		this.playing = false;
		this.stopSilenceWatch();
	}

	seek(sec: number): void {
		const el = this.el;
		if (el && isFinite(sec)) {
			try {
				el.currentTime = Math.max(0, Math.min(sec, (el.duration || sec) - 0.05));
			} catch {
				/* seek before metadata */
			}
		}
	}

	get currentTime(): number {
		return this.el?.currentTime ?? 0;
	}
	get duration(): number {
		const d = this.el?.duration;
		return d && isFinite(d) ? d : 0;
	}

	/* ── crossfade ────────────────────────────────────────────── */

	/**
	 * Fade to `url` on the standby element. When the swap completes (old
	 * element paused, gains switched), `onSwap` fires once. Without the Web
	 * Audio graph this degrades to a hard cut.
	 */
	async startCrossfade(url: string, seconds: number, onSwap: () => void): Promise<void> {
		this.init();
		await this.activateGraph();
		if (!this.webAudio || !this.ctx) {
			await this.loadTrack(url);
			await this.play();
			onSwap();
			return;
		}
		if (this.fade) this.abortCrossfade();

		const incoming = 1 - this.active;
		const inEl = this.els[incoming];
		const outEl = this.el;
		const dur = Math.max(0.6, Math.min(seconds, (outEl.duration || seconds) - 0.4));

		await new Promise<void>((resolve) => {
			let done = false;
			const ok = () => {
				if (done) return;
				done = true;
				cleanup();
				resolve();
			};
			const cleanup = () => {
				inEl.removeEventListener('canplaythrough', ok);
				inEl.removeEventListener('loadeddata', ok);
				clearTimeout(timer);
			};
			inEl.addEventListener('canplaythrough', ok, { once: true });
			inEl.addEventListener('loadeddata', ok, { once: true });
			const timer = setTimeout(ok, 6000); // don't stall the queue on a slow fetch
			inEl.src = url;
			this.applyTempo(inEl);
			inEl.load();
		});

		try {
			await inEl.play();
		} catch {
			// Autoplay refused on the standby element — fall back to a hard cut.
			this.abortCrossfade();
			await this.loadTrack(url);
			await this.play();
			onSwap();
			return;
		}

		const t = this.ctx.currentTime;
		this.gains[incoming].gain.setValueAtTime(0, t);
		this.gains[this.active].gain.setValueAtTime(this.gains[this.active].gain.value, t);
		this.gains[incoming].gain.linearRampToValueAtTime(1, t + dur);
		this.gains[this.active].gain.linearRampToValueAtTime(0.0001, t + dur);

		const timer = setTimeout(() => {
			outEl.pause();
			outEl.currentTime = 0;
			this.gains[incoming].gain.value = 1;
			this.gains[1 - incoming].gain.value = 0;
			this.active = incoming;
			this.fade = null;
			onSwap();
			this.emit('swap');
		}, Math.max(0, dur * 1000));

		this.fade = { incoming, timer };
	}

	abortCrossfade(): void {
		if (!this.fade) return;
		clearTimeout(this.fade.timer);
		const { incoming } = this.fade;
		this.els[incoming].pause();
		if (this.gains[incoming]) this.gains[incoming].gain.value = 0;
		if (this.gains[this.active]) this.gains[this.active].gain.value = 1;
		this.fade = null;
	}

	/* ── output shaping ───────────────────────────────────────── */

	private applyVolume() {
		const target = this.muted ? 0 : Math.pow(this.volume, 2);
		if (this.webAudio && this.master && this.ctx) {
			this.master.gain.setTargetAtTime(target, this.ctx.currentTime, 0.02);
		} else {
			for (const el of this.els) {
				el.volume = Math.min(1, Math.max(0, target));
				el.muted = this.muted && target === 0;
			}
		}
	}

	setVolume(v: number, muted: boolean): void {
		this.volume = Math.min(1, Math.max(0, v));
		this.muted = muted;
		this.applyVolume();
	}

	setEqGains(gainsDb: number[]): void {
		this.pendingEqGains = gainsDb.map((g) => g ?? 0);
		if (!this.webAudio || !this.ctx) return;
		const t = this.ctx.currentTime;
		this.eqNodes.forEach((f, i) => {
			f.gain.setTargetAtTime(this.pendingEqGains[i] ?? 0, t, 0.03);
		});
	}

	setPreamp(db: number): void {
		this.pendingPreamp = Math.pow(10, db / 20);
		if (!this.webAudio || !this.preamp || !this.ctx) return;
		this.preamp.gain.setTargetAtTime(this.pendingPreamp, this.ctx.currentTime, 0.03);
	}

	/**
	 * Normalization = real dynamic range control. Disabled is a true identity
	 * curve (0 dB threshold, 1:1 ratio).
	 */
	private applyNormalization(on: boolean) {
		if (!this.normalizer || !this.ctx) return;
		const t = this.ctx.currentTime;
		if (on) {
			this.normalizer.threshold.setTargetAtTime(-24, t, 0.05);
			this.normalizer.knee.setTargetAtTime(30, t, 0.05);
			this.normalizer.ratio.setTargetAtTime(4, t, 0.05);
			this.normalizer.attack.setTargetAtTime(0.003, t, 0.05);
			this.normalizer.release.setTargetAtTime(0.25, t, 0.05);
		} else {
			this.normalizer.threshold.setTargetAtTime(0, t, 0.05);
			this.normalizer.knee.setTargetAtTime(0, t, 0.05);
			this.normalizer.ratio.setTargetAtTime(1, t, 0.05);
		}
	}

	setNormalization(on: boolean): void {
		this.pendingNormalization = on;
		this.applyNormalization(on);
	}

	setTempo(rate: number, preservePitch: boolean): void {
		this.userTempo = Math.min(2, Math.max(0.5, rate));
		this.preservePitch = preservePitch;
		this.applyTempo();
	}

	private applyTempo(el?: HTMLAudioElement) {
		const rate = this.userTempo * (this.silenceBoost ? 8 : 1);
		const targets = el ? [el] : this.els;
		for (const e of targets) {
			if (!e) continue;
			try {
				e.playbackRate = rate;
				e.preservesPitch = this.preservePitch;
				(e as HTMLAudioElement & { webkitPreservesPitch?: boolean }).webkitPreservesPitch =
					this.preservePitch;
			} catch {
				/* some browsers reject extreme rates */
			}
		}
	}

	/* ── analysis ─────────────────────────────────────────────── */

	getAnalyser(): AnalyserNode | null {
		return this.webAudio ? this.analyser : null;
	}

	spectrumInto(arr: Uint8Array): boolean {
		if (!this.webAudio || !this.analyser) return false;
		this.analyser.getByteFrequencyData(arr as Uint8Array<ArrayBuffer>);
		return true;
	}

	/** RMS of the current output, 0..1. */
	rms(): number {
		if (!this.webAudio || !this.analyser) return 0;
		const buf = new Uint8Array(this.analyser.fftSize);
		this.analyser.getByteTimeDomainData(buf as Uint8Array<ArrayBuffer>);
		let sum = 0;
		for (let i = 0; i < buf.length; i++) {
			const v = (buf[i] - 128) / 128;
			sum += v * v;
		}
		return Math.sqrt(sum / buf.length);
	}

	setSkipSilence(on: boolean): void {
		this.skipSilenceOn = on;
		if (!on && this.silenceBoost) {
			this.silenceBoost = false;
			this.applyTempo();
		}
		if (on && this.playing) this.startSilenceWatch();
		else if (!on) this.stopSilenceWatch();
	}

	private startSilenceWatch() {
		if (this.silenceCheckTimer || !this.skipSilenceOn) return;
		this.silenceCheckTimer = setInterval(() => {
			if (!this.playing || !this.skipSilenceOn) return;
			const el = this.el;
			if (!el) return;
			const remaining = (el.duration || 0) - el.currentTime;
			const value = this.rms();
			if (value < 0.004 && remaining > 1.2 && el.currentTime > 0.8) {
				if (!this.silenceBoost) {
					// Only kick in once silence has held for a moment.
					if (!this.lastSilentAt) this.lastSilentAt = Date.now();
					else if (Date.now() - this.lastSilentAt > 500) {
						this.silenceBoost = true;
						this.applyTempo();
					}
				}
			} else {
				this.lastSilentAt = 0;
				if (this.silenceBoost) {
					this.silenceBoost = false;
					this.applyTempo();
				}
			}
		}, 220);
	}

	private stopSilenceWatch() {
		if (this.silenceCheckTimer) clearInterval(this.silenceCheckTimer);
		this.silenceCheckTimer = null;
		this.lastSilentAt = 0;
		if (this.silenceBoost) {
			this.silenceBoost = false;
			this.applyTempo();
		}
	}
}

/** Single shared instance. */
export const engine = new AudioEngine();
