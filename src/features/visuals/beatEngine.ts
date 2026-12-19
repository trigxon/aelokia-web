/**
 * Beat engine — real-time beat detection from the master analyser.
 *
 * Lumn's core idea, translated to the web audio graph: the app already
 * routes every playing stream through `audioGraph` (input → EQ → master →
 * analyser → destination), so the frequency spectrum of whatever is
 * playing is available without touching the stream itself. No microphone,
 * no screen capture — identical privacy story to the original.
 *
 * Detection: energy-flux onset in the bass band (kick drums) with an
 * adaptive threshold from the recent energy history, plus:
 *   - `level`   — smoothed overall loudness (0..1) for ambient glow
 *   - `pulse`   — 1 at each beat, decaying exponentially (~180 ms)
 *   - `bpm`     — median of recent inter-beat intervals (0 until stable)
 */
import { audioGraph } from '../../../webshim/backend/audio';
interface BeatListener {
  (beat: BeatSnapshot): void;
}

export interface BeatSnapshot {
  /** Overall loudness 0..1 (smoothed). */
  level: number;
  /** Beat envelope: 1 at the kick, decaying to 0. */
  pulse: number;
  /** Estimated tempo; 0 until at least 4 intervals are collected. */
  bpm: number;
}

const BASS_BIN_RANGE = 8; // ~25–250 Hz with fftSize 256 @ 44.1 kHz
const HISTORY = 43; // ~1 s of frames at 25 fps
const FLUX_THRESHOLD = 1.35; // beat when bass energy jumps 35% over the mean
const MIN_INTERVAL_MS = 240; // 250 BPM ceiling
const PULSE_DECAY = 0.88; // per frame at ~25 fps
const BPM_WINDOW = 12; // intervals considered for the median

class BeatEngine {
  private frame = 0;
  private bassHistory: number[] = [];
  private lastBeatAt = 0;
  private prevBass = 0;
  private intervals: number[] = [];
  private pulseLevel = 0;
  private levelSmoothed = 0;
  private running = false;
  private listeners = new Set<BeatListener>();
  private freq: Uint8Array<ArrayBuffer> | null = null;

  get snapshot(): BeatSnapshot {
    return {
      level: this.levelSmoothed,
      pulse: this.pulseLevel,
      bpm: this.estimateBpm(),
    };
  }

  subscribe(fn: BeatListener): () => void {
    this.listeners.add(fn);
    fn(this.snapshot);
    return () => {
      this.listeners.delete(fn);
    };
  }

  /** Start the detection loop (idempotent; one rAF loop serves everyone). */
  start(): void {
    if (this.running) return;
    if (typeof requestAnimationFrame === 'undefined') return;
    this.running = true;
    const loop = () => {
      if (!this.running) return;
      this.tick();
      if (this.frame % 2 === 0) {
        // ~25 fps is plenty for a glow; the visuals interpolate themselves.
        const snap = this.snapshot;
        for (const fn of this.listeners) fn(snap);
      }
      this.frame++;
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  stop(): void {
    this.running = false;
  }

  private tick(): void {
    const ctx = audioGraph.ctx;
    if (!ctx || ctx.state !== 'running') {
      this.pulseLevel *= 0.9;
      this.levelSmoothed *= 0.9;
      return;
    }
    // A private analyser with minimal smoothing: the shared spectrum
    // analyser smooths at 0.75 (nice for bars, lethal for beat detection —
    // kick transients average away into a saturated plateau). Tapping the
    // master directly keeps kicks visible as sharp energy jumps.
    const analyser = this.ensureAnalyser(ctx);
    if (!analyser) return;
    if (!this.freq || this.freq.length !== analyser.frequencyBinCount) {
      this.freq = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
    }
    analyser.getByteFrequencyData(this.freq);
    this.detect(this.freq);
  }

  private ownAnalyser: AnalyserNode | null = null;

  private ensureAnalyser(ctx: AudioContext): AnalyserNode | null {
    if (this.ownAnalyser) return this.ownAnalyser;
    const master = (audioGraph as unknown as { master?: GainNode }).master;
    if (!master) return null;
    const an = ctx.createAnalyser();
    an.fftSize = 256;
    an.smoothingTimeConstant = 0.12; // fast: transients stay transients
    master.connect(an);
    // Not connected to destination — pure tap, silent.
    this.ownAnalyser = an;
    return an;
  }

  /** Detection math over a frequency spectrum (pure; testable). */
  /** Debug: last raw bass energy (support/diagnostics). */
  get debugBass(): number {
    return this.prevBass;
  }

  private detect(freq: Uint8Array<ArrayBuffer>): void {
    // Bass energy 0..1.
    let sum = 0;
    for (let i = 0; i < BASS_BIN_RANGE; i++) sum += freq[i]!;
    const bass = sum / (BASS_BIN_RANGE * 255);

    // Overall level 0..1.
    let all = 0;
    for (let i = 0; i < freq.length; i++) all += freq[i]!;
    const level = all / (freq.length * 255);
    this.levelSmoothed = this.levelSmoothed * 0.85 + level * 0.15;

    const now = performance.now();
    // Two detectors, either can fire a beat:
    //  1. Positive flux: the bass just rose sharply vs the previous frame
    //     (works even when the whole mix is bass-heavy, because a kick is a
    //     *change*, not a level).
    //  2. Adaptive threshold: bass jumped above the ~1 s rolling mean.
    const flux = bass - this.prevBass;
    this.prevBass = bass;

    this.bassHistory.push(bass);
    if (this.bassHistory.length > HISTORY) this.bassHistory.shift();
    const mean = this.bassHistory.reduce((a, b) => a + b, 0) / this.bassHistory.length;

    // No beats until the rolling mean has settled (first ~10 frames) —
    // otherwise a cold start fires a spurious beat that then eats the
    // refractory window of the first real kick.
    const warmed = this.bassHistory.length >= 10;
    // lastBeatAt = 0 means "no beat yet" — do not treat process start as a
    // beat (performance.now() can still be tiny on a fresh page/process).
    const sinceLast = this.lastBeatAt > 0 ? now - this.lastBeatAt : Number.MAX_SAFE_INTEGER;
    const isBeat =
      warmed &&
      sinceLast > MIN_INTERVAL_MS &&
      bass > 0.04 &&
      (flux > 0.06 || bass > mean * FLUX_THRESHOLD);

    if (isBeat) {
      if (this.lastBeatAt > 0) {
        const interval = now - this.lastBeatAt;
        if (interval < 2500) {
          this.intervals.push(interval);
          if (this.intervals.length > BPM_WINDOW) this.intervals.shift();
        }
      }
      this.lastBeatAt = now;
      this.pulseLevel = 1;
    } else {
      this.pulseLevel *= PULSE_DECAY;
      if (this.pulseLevel < 0.003) this.pulseLevel = 0;
    }
  }

  private estimateBpm(): number {
    if (this.intervals.length < 4) return 0;
    const sorted = [...this.intervals].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)]!;
    let bpm = 60000 / median;
    // Fold into the human 70–180 range (double/half tempo correction).
    while (bpm < 70) bpm *= 2;
    while (bpm > 180) bpm /= 2;
    return Math.round(bpm);
  }

  /** For tests: feed a synthetic spectrum without an AudioContext. */
  _testInject(freq: Uint8Array<ArrayBuffer>): void {
    // Tests bypass the analyser entirely: run the detection math directly.
    this.freq = freq;
    if (!this.running) this.running = true;
    this.detect(freq);
  }

  /** For tests. */
  _testReset(): void {
    this.bassHistory = [];
    this.intervals = [];
    this.lastBeatAt = 0;
    this.prevBass = 0;
    this.pulseLevel = 0;
    this.levelSmoothed = 0;
    this.freq = null;
  }

  get _testState(): { history: number[]; intervals: number[] } {
    return { history: this.bassHistory, intervals: this.intervals };
  }
}

export const beatEngine = new BeatEngine();
