/**
 * AELOKIA Web audio graph — the browser equivalent of the desktop's Rust
 * audio pipeline (minus the bit-perfect WASAPI path, which has no browser
 * counterpart).
 *
 * Chain:  [media element] → [eq input]
 *         → graphic EQ (15 peaking biquads, 25 Hz–16 kHz)
 *         → AutoEq parametric chain (+ preamp)
 *         → clarity presence shelf
 *         → loudness compressor (normalization)
 *         → master volume gain
 *         → analyser (spectrum)  → destination
 */
import { prefs } from './prefs';

export const EQ_FREQUENCIES = [25, 40, 63, 100, 160, 250, 400, 630, 1000, 1600, 2500, 4000, 6300, 10000, 16000];

export interface PeqFilter {
  kind: 'peaking' | 'lowShelf' | 'highShelf';
  freqHz: number;
  gainDb: number;
  q: number;
}

export interface ParametricEq {
  name: string;
  source: string;
  preampDb: number;
  filters: PeqFilter[];
}

export interface UserEqPreset {
  name: string;
  gainsDb: number[];
}

export interface BackendEqState {
  enabled?: boolean;
  presetName?: string;
  gainsDb?: number[];
  autoeq?: ParametricEq | null;
  userPresets?: UserEqPreset[];
  clarity?: boolean;
}

const SPECTRUM_BINS = 32;

class AudioGraph {
  ctx: AudioContext | null = null;
  input: GainNode | null = null;
  master: GainNode | null = null;
  analyser: AnalyserNode | null = null;
  private graphicFilters: BiquadFilterNode[] = [];
  private autoeqInput: GainNode | null = null;
  private autoeqChain: BiquadFilterNode[] = [];
  private autoeqPreamp: GainNode | null = null;
  private clarityShelf: BiquadFilterNode | null = null;
  private loudness: DynamicsCompressorNode | null = null;
  private sources = new WeakSet<HTMLMediaElement>();
  private sourceNodes = new Map<HTMLMediaElement, MediaElementAudioSourceNode>();

  // Spectrum state
  private spectrumData: Uint8Array | null = null;
  private spectrumSeq = 0;
  private spectrumBuf = new ArrayBuffer(8 + SPECTRUM_BINS * 4);
  private spectrumView = new DataView(this.spectrumBuf);

  ensure(): AudioContext {
    if (this.ctx) return this.ctx;
    const Ctor = window.AudioContext || (window as any).webkitAudioContext;
    const ctx = new Ctor();
    this.ctx = ctx;
    this.input = ctx.createGain();

    // Graphic EQ: 15 peaking biquads in series.
    let node: AudioNode = this.input;
    for (const freq of EQ_FREQUENCIES) {
      const f = ctx.createBiquadFilter();
      f.type = 'peaking';
      f.frequency.value = freq;
      f.Q.value = 1.1;
      f.gain.value = 0;
      node.connect(f);
      node = f;
      this.graphicFilters.push(f);
    }

    // AutoEq parametric chain (variable length, rebuilt when applied).
    this.autoeqInput = ctx.createGain();
    this.autoeqPreamp = ctx.createGain();
    this.autoeqPreamp.gain.value = 1;
    node.connect(this.autoeqInput);
    this.autoeqInput.connect(this.autoeqPreamp);
    node = this.autoeqPreamp;

    // Clarity: gentle presence lift.
    this.clarityShelf = ctx.createBiquadFilter();
    this.clarityShelf.type = 'highshelf';
    this.clarityShelf.frequency.value = 5200;
    this.clarityShelf.gain.value = 0;
    this.clarityShelf.Q.value = 0.7;
    node.connect(this.clarityShelf);
    node = this.clarityShelf;

    // Loudness normalization (compressor) — engaged per setting.
    this.loudness = ctx.createDynamicsCompressor();
    this.loudness.threshold.value = -18;
    this.loudness.knee.value = 24;
    this.loudness.ratio.value = 2.5;
    this.loudness.attack.value = 0.01;
    this.loudness.release.value = 0.3;
    node.connect(this.loudness);
    node = this.loudness;

    // Master volume + analyser.
    this.master = ctx.createGain();
    this.master.gain.value = prefs.get<number>('playerVolume', 0.82);
    node.connect(this.master);

    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 256;
    this.analyser.smoothingTimeConstant = 0.75;
    this.master.connect(this.analyser);
    this.analyser.connect(ctx.destination);

    this.spectrumData = new Uint8Array(this.analyser.frequencyBinCount);
    return ctx;
  }

  /** Route a media element through the graph. Safe to call repeatedly. */
  attach(el: HTMLMediaElement): MediaElementAudioSourceNode {
    this.ensure();
    if (this.sources.has(el)) return this.sourceNodes.get(el)!;
    const src = this.ctx!.createMediaElementSource(el);
    src.connect(this.input!);
    this.sources.add(el);
    this.sourceNodes.set(el, src);
    return src;
  }

  detachGraphOnly(el: HTMLMediaElement): void {
    const src = this.sourceNodes.get(el);
    if (src) {
      try {
        src.disconnect();
      } catch {
        /* already disconnected */
      }
      this.sourceNodes.delete(el);
      this.sources.delete(el);
    }
  }

  setMasterGain(value: number): void {
    if (this.master) this.master.gain.value = Math.max(0, Math.min(1.5, value));
  }

  applyEqGains(gainsDb: number[]): void {
    for (let i = 0; i < this.graphicFilters.length && i < gainsDb.length; i++) {
      this.graphicFilters[i].gain.setTargetAtTime(
        Math.max(-18, Math.min(18, gainsDb[i])),
        this.ctx!.currentTime,
        0.02
      );
    }
  }

  setEqBypassed(bypassed: boolean): void {
    for (const f of this.graphicFilters) f.gain.value = bypassed ? 0 : f.gain.value;
    if (!bypassed) {
      const gains = prefs.get<number[]>('eqGains', EQ_FREQUENCIES.map(() => 0));
      this.applyEqGains(gains);
    } else {
      this.applyEqGains(EQ_FREQUENCIES.map(() => 0));
    }
  }

  applyAutoEq(peq: ParametricEq | null): void {
    this.ensure();
    for (const f of this.autoeqChain) {
      try {
        f.disconnect();
      } catch {
        /* ignore */
      }
    }
    this.autoeqChain = [];
    if (!peq) {
      this.autoeqPreamp!.gain.value = 1;
      return;
    }
    this.autoeqPreamp!.gain.value = dbToGain(peq.preampDb);
    let node: AudioNode = this.autoeqPreamp!;
    for (const filter of peq.filters) {
      const f = this.ctx!.createBiquadFilter();
      f.type = filter.kind === 'lowShelf' ? 'lowshelf' : filter.kind === 'highShelf' ? 'highshelf' : 'peaking';
      f.frequency.value = filter.freqHz;
      f.gain.value = filter.gainDb;
      f.Q.value = filter.q || 0.71;
      node.connect(f);
      node = f;
      this.autoeqChain.push(f);
    }
    node.connect(this.clarityShelf!);
  }

  setClarity(enabled: boolean): void {
    if (this.clarityShelf) {
      this.clarityShelf.gain.setTargetAtTime(enabled ? 2.5 : 0, this.ctx!.currentTime, 0.05);
    }
  }

  setLoudness(mode: 'off' | 'track' | 'album'): void {
    if (!this.loudness) return;
    const on = mode !== 'off';
    this.loudness.threshold.value = on ? -18 : 0;
    this.loudness.ratio.value = on ? 2.5 : 1;
  }

  /** Spectrum frame: [u32 seq][f32 rms][f32 bins × 32] — matches the desktop contract. */
  spectrumFrame(): ArrayBuffer | null {
    if (!this.analyser || !this.spectrumData) return null;
    this.analyser.getByteFrequencyData(this.spectrumData as any);
    const bins = new Array<number>(SPECTRUM_BINS);
    const usable = Math.floor(this.spectrumData.length * 0.75); // drop the near-empty top
    let sum = 0;
    for (let i = 0; i < SPECTRUM_BINS; i++) {
      const lo = Math.floor((i / SPECTRUM_BINS) * usable);
      const hi = Math.max(lo + 1, Math.floor(((i + 1) / SPECTRUM_BINS) * usable));
      let acc = 0;
      for (let j = lo; j < hi; j++) acc += this.spectrumData[j];
      const v = acc / (hi - lo) / 255;
      bins[i] = v;
      sum += v * v;
    }
    this.spectrumSeq = (this.spectrumSeq + 1) >>> 0;
    const rms = Math.sqrt(sum / SPECTRUM_BINS);
    this.spectrumView.setUint32(0, this.spectrumSeq, true);
    this.spectrumView.setFloat32(4, rms, true);
    for (let i = 0; i < SPECTRUM_BINS; i++) {
      this.spectrumView.setFloat32(8 + i * 4, bins[i], true);
    }
    return this.spectrumBuf;
  }

  resume(): void {
    if (this.ctx && this.ctx.state === 'suspended') void this.ctx.resume();
  }
}

export function dbToGain(db: number): number {
  return 10 ** (db / 20);
}

export const audioGraph = new AudioGraph();
