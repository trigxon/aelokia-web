/**
 * AELOKIA search ranking — the single source of truth for every weight,
 * threshold and budget used by search ranking, guess search and playback
 * latency instrumentation. No scattered magic numbers: everything lives
 * here and is overridable by URL (?debug=ranking / ?debug=guess) for
 * DEBUG_RANKING / DEBUG_GUESS per-signal breakdowns.
 *
 * Part A (popularity-first ranking) + Part B (guess scoring) + Part C
 * (latency budgets) of the smart-search master plan.
 */

/* ─── A1: rank mode ───────────────────────────────────────────── */

export type RankMode = 'popularity_first' | 'strict_popularity';

export const RANK_CONFIG = {
  /** popularity_first: relevance gates, popularity ranks (default). */
  RANK_MODE: 'popularity_first' as RankMode,

  /* A3: POP formula weights (sum 1.0). norm(x) = log10(1+x)/log10(1+MAX) */
  POP_WEIGHTS: {
    playCount: 0.55,
    viewCount: 0.2,
    chartBoost: 0.1,
    artistPopularity: 0.07,
    recency: 0.05,
    userAffinity: 0.03,
  },

  /* A2: catalog popularity caps for normalization. saavn play counts run
   * into the billions for mega-hits; YouTube views to ~10B. Using the same
   * log scale as the existing data.ts heuristic (~3B ≈ 1.0). */
  MAX_SIGNAL: {
    playCount: 3_000_000_000,
    viewCount: 10_000_000_000,
    artistPopularity: 100,
  },

  /* A4: relevance tier scores — a match must clear the tier gate before
   * popularity can order within it. Mirrors the existing FieldWeights
   * scale (exact 100) so local + online results interleave coherently. */
  TIERS: {
    exactTitleArtist: 120,
    exactTitle: 100,
    exactArtist: 110,
    prefix: 70,
    wordStart: 55,
    substring: 40,
    fuzzy: 22,
  },

  /* A4: fuzzy gate — below this similarity a candidate is noise. */
  FUZZY_GATE: 0.75,

  /* A3: version penalty for alternate performances (kept from the original
   * heuristic — karaoke/cover sinking — now centralized). */
  VERSION_MARKER_PENALTY: 6,
  VERSION_MARKER_CAP: 18,
  OBSCURE_PLAYS: 100,
  OBSCURE_PENALTY: -60,
  /** Ceiling on the positive popularity lift (relevance still dominates). */
  POPULARITY_LIFT_CAP: 24,
  POPULARITY_LIFT_SCALE: 3.5,

  /* A6: ranked-result cache (LRU per normalized query). */
  CACHE_MAX: 64,
  CACHE_TTL_MS: 10 * 60 * 1000,

  /* A7: search latency budgets. */
  SEARCH_DEBOUNCE_MS: 150,
  SEARCH_P95_TARGET_MS: 400,
  SEARCH_CACHED_TARGET_MS: 50,

  DEBUG_RANKING: false,
} as const;

/* ─── B: guess search ─────────────────────────────────────────── */

export const GUESS_CONFIG = {
  /* B2: guessScore = 0.50*matchConfidence + 0.35*POP + 0.15*contextBoost */
  WEIGHTS: {
    matchConfidence: 0.5,
    popularity: 0.35,
    contextBoost: 0.15,
  },

  /* B2: local fuzzy pass budget over the hot catalog. */
  LOCAL_FUZZY_BUDGET_MS: 16,
  HOT_CATALOG_SIZE: 5000,

  DEBOUNCE_MS: 120,
  TOP_N: 8,

  /* B4: top-suggestion stable prefetch — after the query settles. */
  STABLE_MS: 200,
  PREFETCH_TOP: 3,

  /* B3: "Did you mean" — edit distance that triggers a correction offer. */
  DID_YOU_MEAN_MAX_DISTANCE: 2,

  DEBUG_GUESS: false,
} as const;

/* ─── C: playback latency ──────────────────────────────────────── */

export const LATENCY_CONFIG = {
  /* C1 budgets (ms). */
  RESOLVE_P95: 50,
  FIRST_DATA_P95: 200,
  TTFA_P50: 150,
  TTFA_P95: 400,
  SKIP_P95: 300,

  /* C4: hedged fallback — secondary source starts if primary exceeds this. */
  HEDGE_AFTER_MS: 120,

  /* C2: hover-prefetch debounce. */
  HOVER_DEBOUNCE_MS: 50,

  /* C5: resolved-URL cache TTL (provider URLs expire — YouTube ~6 h,
   * saavn CDN links live for hours; keep a conservative TTL). */
  URL_CACHE_TTL_MS: 30 * 60 * 1000,
  URL_CACHE_MAX: 200,

  DEBUG_LATENCY: false,
} as const;

/* ─── helpers shared by the scoring modules ───────────────────── */

/** log-scaled popularity normalization to [0,1] (A3). */
export function normalizeSignal(value: number, max: number): number {
  if (!Number.isFinite(value) || value <= 0 || max <= 0) return 0;
  const n = Math.log10(1 + Math.min(value, max)) / Math.log10(1 + max);
  return Math.max(0, Math.min(1, n));
}

/** POP composite (A3) — every weight from config, no magic numbers. */
export function popularityScore(signals: {
  playCount?: number;
  viewCount?: number;
  chartBoost?: number;
  artistPopularity?: number;
  recencyBoost?: number;
  userAffinity?: number;
}): number {
  const w = RANK_CONFIG.POP_WEIGHTS;
  const max = RANK_CONFIG.MAX_SIGNAL;
  const pop =
    w.playCount * normalizeSignal(signals.playCount ?? 0, max.playCount) +
    w.viewCount * normalizeSignal(signals.viewCount ?? 0, max.viewCount) +
    w.chartBoost * Math.max(0, Math.min(1, signals.chartBoost ?? 0)) +
    w.artistPopularity * normalizeSignal(signals.artistPopularity ?? 0, max.artistPopularity) +
    w.recency * Math.max(0, Math.min(1, signals.recencyBoost ?? 0)) +
    w.userAffinity * Math.max(0, Math.min(1, signals.userAffinity ?? 0));
  return Math.max(0, Math.min(1, pop));
}

/** URL ?debug= switches (checked once at module load). */
function readDebugFlags(): void {
  try {
    if (typeof location === 'undefined') return;
    const flag = new URLSearchParams(location.search).get('debug');
    if (flag === 'ranking') RANK_DEBUG.on = true;
    if (flag === 'guess') GUESS_DEBUG.on = true;
    if (flag === 'latency') LATENCY_DEBUG.on = true;
  } catch { /* non-browser */ }
}

/** Mutable debug holders (const-object escape hatch for the flags above). */
export const RANK_DEBUG = { on: RANK_CONFIG.DEBUG_RANKING };
export const GUESS_DEBUG = { on: GUESS_CONFIG.DEBUG_GUESS };
export const LATENCY_DEBUG = { on: LATENCY_CONFIG.DEBUG_LATENCY };
readDebugFlags();

/** Conditional console breakdown — used by the scoring modules. */
export function debugBreakdown(tag: string, label: string, parts: Record<string, number>): void {
  if (!RANK_DEBUG.on && !GUESS_DEBUG.on && !LATENCY_DEBUG.on) return;
  const rounded: Record<string, number> = {};
  for (const [k, v] of Object.entries(parts)) rounded[k] = Math.round(v * 1000) / 1000;
  console.info(`[aelokia:${tag}] ${label}`, rounded);
}
