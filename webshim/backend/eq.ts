/**
 * Equalizer commands — the browser equivalent of the desktop's Rust DSP.
 * The 15-band graphic EQ, clarity presence shelf and AutoEq parametric chain
 * run on real BiquadFilterNodes in webshim/backend/audio.ts; this module
 * wires the `eq_*` command surface and the AutoEq database search (the
 * same github.com/jaakkopasanen/AutoEq index the desktop uses).
 */
import { audioGraph, EQ_FREQUENCIES, type ParametricEq, type PeqFilter, type UserEqPreset, type BackendEqState } from './audio';
import { prefs } from './prefs';

interface AutoEqEntry {
  name: string;
  source: string;
  path: string;
}

const RESULTS_URL = 'https://raw.githubusercontent.com/jaakkopasanen/AutoEq/master/results';
let indexCache: Promise<AutoEqEntry[]> | null = null;

/** Parse `results/INDEX.md` lines like `- [Sennheiser HD 600](./oratory1990/over-ear/Sennheiser%20HD%20600) by oratory1990`. */
function parseIndex(md: string): AutoEqEntry[] {
  const out: AutoEqEntry[] = [];
  for (const line of md.split(/\r?\n/)) {
    const m = line.trim().match(/^-\s*\[(.+?)\]\((.+?)\)(?:\s+by\s+(.+?))?$/);
    if (!m) continue;
    const path = m[2].replace(/^\.\//, '');
    const source = (m[3] || path.split('/')[0] || '').trim();
    out.push({ name: m[1].trim(), source, path });
  }
  return out;
}

async function autoeqIndex(): Promise<AutoEqEntry[]> {
  if (!indexCache) {
    indexCache = (async () => {
      const res = await fetch(`${RESULTS_URL}/INDEX.md`);
      if (!res.ok) throw new Error('AutoEq index unavailable');
      return parseIndex(await res.text());
    })().catch((err) => {
      indexCache = null;
      throw err;
    });
  }
  return indexCache;
}

/** Parse an AutoEq `ParametricEQ.txt` into a parametric profile. */
function parseParametricEq(text: string, name: string): ParametricEq {
  let preampDb = 0;
  const filters: PeqFilter[] = [];
  for (const line of text.split(/\r?\n/)) {
    const pre = line.match(/^Preamp:\s*(-?[\d.]+)\s*dB/i);
    if (pre) {
      preampDb = Number(pre[1]);
      continue;
    }
    const m = line.match(/^(PeakingEQ|LowShelf|HighShelf|LowShelfEQ|HighShelfEQ)\s*\(\d+\):.*?fc=\s*([\d.]+);\s*gain=\s*(-?[\d.]+);\s*q=\s*([\d.]+)/i);
    if (!m) continue;
    const kindRaw = m[1].toLowerCase();
    const kind: PeqFilter['kind'] = kindRaw.startsWith('low') ? 'lowShelf' : kindRaw.startsWith('high') ? 'highShelf' : 'peaking';
    filters.push({
      kind,
      freqHz: Number(m[2]),
      gainDb: Number(m[3]),
      q: Number(m[4]) || 0.71,
    });
  }
  if (filters.length === 0) throw new Error('No parametric filters in that profile');
  return { name, source: 'AutoEq', preampDb, filters };
}

/* ─── state helpers ───────────────────────────────────────────── */

function eqState(): BackendEqState {
  return {
    enabled: prefs.get<boolean>('eqEnabled', false),
    presetName: prefs.get<string>('eqPresetName', ''),
    gainsDb: prefs.get<number[]>('eqGains', EQ_FREQUENCIES.map(() => 0)),
    autoeq: prefs.get<ParametricEq | null>('eqAutoeq', null),
    userPresets: prefs.get<UserEqPreset[]>('eqUserPresets', []),
    clarity: prefs.get<boolean>('eqClarity', false),
  };
}

function applyToGraph(): void {
  const enabled = prefs.get<boolean>('eqEnabled', false);
  const gains = prefs.get<number[]>('eqGains', EQ_FREQUENCIES.map(() => 0));
  audioGraph.setEqBypassed(!enabled);
  if (enabled) audioGraph.applyEqGains(gains);
  audioGraph.setClarity(enabled && prefs.get<boolean>('eqClarity', false));
  audioGraph.applyAutoEq(enabled ? prefs.get<ParametricEq | null>('eqAutoeq', null) : null);
}

export const eqCommands = {
  async getState(): Promise<BackendEqState> {
    return eqState();
  },
  async setEnabled(args: { enabled: boolean }): Promise<void> {
    prefs.set('eqEnabled', Boolean(args.enabled));
    applyToGraph();
  },
  async toggleEnabled(): Promise<BackendEqState> {
    prefs.set('eqEnabled', !prefs.get<boolean>('eqEnabled', false));
    applyToGraph();
    return eqState();
  },
  async setPreset(args: { presetName: string }): Promise<void> {
    prefs.set('eqPresetName', args.presetName);
  },
  async setBandGain(args: { bandIndex: number; gainDb: number }): Promise<void> {
    const gains = [...prefs.get<number[]>('eqGains', EQ_FREQUENCIES.map(() => 0))];
    const i = args.bandIndex;
    if (i < 0 || i >= gains.length) return;
    gains[i] = Math.max(-18, Math.min(18, args.gainDb));
    prefs.set('eqGains', gains);
    if (prefs.get<boolean>('eqEnabled', false)) audioGraph.applyEqGains(gains);
  },
  async setClarity(args: { enabled: boolean }): Promise<void> {
    prefs.set('eqClarity', Boolean(args.enabled));
    applyToGraph();
  },
  async reset(): Promise<BackendEqState> {
    prefs.set('eqGains', EQ_FREQUENCIES.map(() => 0));
    prefs.set('eqPresetName', '');
    applyToGraph();
    return eqState();
  },
  async presets(): Promise<Array<{ name: string; gains: number[] }>> {
    // The full preset table ships in the frontend (EQ_PRESETS); the backend
    // only owns user presets, so return the raw list here for parity.
    return [];
  },
  async autoeqSearch(args: { query: string }): Promise<AutoEqEntry[]> {
    const entries = await autoeqIndex();
    const q = args.query.toLowerCase().trim();
    if (!q) return entries.slice(0, 40);
    return entries
      .filter((e) => e.name.toLowerCase().includes(q))
      .slice(0, 40);
  },
  async applyAutoeq(args: { path: string }): Promise<BackendEqState> {
    // Only paths from the index are fetched, never an arbitrary URL (desktop parity).
    const clean = String(args.path || '').replace(/^\.\//, '');
    if (!clean || clean.includes('..') || !/^[a-z0-9\- %._/]+$/i.test(clean)) {
      throw new Error('Invalid AutoEq path');
    }
    const res = await fetch(`${RESULTS_URL}/${clean}/ParametricEQ.txt`);
    if (!res.ok) throw new Error('That AutoEq profile could not be downloaded');
    const peq = parseParametricEq(await res.text(), decodeURIComponent(clean.split('/').pop() || 'AutoEq'));
    prefs.set('eqAutoeq', peq);
    prefs.set('eqEnabled', true);
    applyToGraph();
    return eqState();
  },
  async clearAutoeq(): Promise<BackendEqState> {
    prefs.set('eqAutoeq', null);
    applyToGraph();
    return eqState();
  },
  async saveUserPreset(args: { name: string }): Promise<BackendEqState> {
    const name = (args.name || '').trim();
    if (!name) throw new Error('Preset needs a name');
    const list = prefs.get<UserEqPreset[]>('eqUserPresets', []);
    const gains = prefs.get<number[]>('eqGains', EQ_FREQUENCIES.map(() => 0));
    const existing = list.findIndex((p) => p.name === name);
    if (existing >= 0) list[existing].gainsDb = gains;
    else list.push({ name, gainsDb: gains });
    if (list.length > 20) list.splice(0, list.length - 20);
    prefs.set('eqUserPresets', list);
    prefs.set('eqPresetName', name);
    return eqState();
  },
  async deleteUserPreset(args: { name: string }): Promise<BackendEqState> {
    const list = prefs.get<UserEqPreset[]>('eqUserPresets', []).filter((p) => p.name !== args.name);
    prefs.set('eqUserPresets', list);
    return eqState();
  },
};
