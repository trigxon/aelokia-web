/**
 * Fuzzy matching + relevance ranking for AELOKIA search.
 *
 * The scoring is a lightweight Spotify-style ranker:
 *   - exact match           → highest
 *   - prefix match          → high
 *   - word-boundary match   → medium-high
 *   - substring match       → medium
 *   - fuzzy (typo-tolerant subsequence with bounded edit distance) → low
 * Scores decay with field (title > artist > album) and with how far into
 * the haystack the match sits, so "love" ranks "Love Story" above
 * "Beloved" and a typo like "aeokia" still finds "AELOKIA".
 */

/** Normalize a string: fold accents, lowercase, strip punctuation. */
export function normalizeText(value: string): string {
  return value
    .normalize('NFKC')
    .replace(/[\u00C0-\u024F\u1E00-\u1EFF]/gu, (ch) => ch.normalize('NFD').replace(/\p{M}+/gu, ''))
    .toLowerCase()
    .replace(/[''´`]/g, '')
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ')
    .trim();
}

const MAX_TYPO = 2; // tolerate up to 2 edits for queries >= 5 chars
const MIN_FUZZY_LEN = 3; // never fuzzy-match against 1–2 char fragments

/**
 * Typo budget by token length: 3–4 chars allow 2 edits (luv→love, hetro→hero),
 * 5+ chars allow up to MAX_TYPO. Single typos in short words are the common
 * case, and edit distance 2 covers a substitution plus the missing/extra
 * vowel that most fat-finger typos produce.
 */
function typoBudget(tokenLen: number): number {
  if (tokenLen < MIN_FUZZY_LEN) return 0;
  return tokenLen <= 4 ? 2 : MAX_TYPO;
}

/**
 * Fuzzy subsequence test: does `query` appear in `text` as a mostly
 * contiguous run (allowing up to `maxGaps` skipped characters total)?
 * Returns the match start index, or -1. This catches "hey jude" vs
 * "heyjude", "born2run" vs "born to run" and similar packing.
 */
export function fuzzySubsequence(query: string, text: string, maxGaps = 4): number {
  if (query.length < MIN_FUZZY_LEN) return text.includes(query) ? text.indexOf(query) : -1;
  let qi = 0;
  let gaps = 0;
  for (let ti = 0; ti < text.length && qi < query.length; ti++) {
    if (text[ti] === query[qi]) {
      qi++;
    } else if (qi > 0) {
      gaps++;
      if (gaps > maxGaps) return -1;
    }
  }
  return qi === query.length ? text.indexOf(query[0]) : -1;
}

/**
 * Bounded Levenshtein: returns true if edit distance(a, b) <= max.
 * Early-exits as soon as the distance budget is blown (O(len·max)).
 */
export function withinEditDistance(a: string, b: string, max: number): boolean {
  if (Math.abs(a.length - b.length) > max) return false;
  if (a === b) return true;
  let prev = new Array<number>(b.length + 1);
  let curr = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    let rowMin = curr[0];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      if (curr[j] < rowMin) rowMin = curr[j];
    }
    if (rowMin > max) return false; // no chance of recovering
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[b.length] <= max;
}

export interface FieldWeights {
  exact: number;
  prefix: number;
  wordStart: number;
  substring: number;
  fuzzy: number;
}

/** Weight a field hit by which field it was found in (title vs artist vs album). */
export function fieldScale(base: FieldWeights, factor: number): FieldWeights {
  return {
    exact: base.exact * factor,
    prefix: base.prefix * factor,
    wordStart: base.wordStart * factor,
    substring: base.substring * factor,
    fuzzy: base.fuzzy * factor,
  };
}

/**
 * Score one normalized field against the normalized query.
 * Multi-word queries must match every token (AND semantics, like
 * Spotify/YTM); each token scores independently and the minimum wins,
 * so all tokens need at least a fuzzy hit.
 */
export function scoreField(query: string, field: string, weights: FieldWeights): number {
  if (!query || !field) return 0;
  const tokens = query.split(' ').filter(Boolean);
  if (tokens.length === 0) return 0;

  let total = 0;
  let weakest = Infinity;
  for (const token of tokens) {
    let s = 0;
    if (field === token) {
      s = weights.exact;
    } else if (field.startsWith(token)) {
      s = weights.prefix;
    } else {
      const words = field.split(' ');
      const wordIdx = words.findIndex((w) => w === token);
      if (wordIdx === 0) {
        s = weights.exact * 0.92;
      } else if (wordIdx > 0) {
        s = weights.wordStart;
      } else if (field.includes(token)) {
        // substring: earlier hits score higher
        const pos = field.indexOf(token);
        s = weights.substring * (1 - 0.25 * (pos / Math.max(1, field.length - token.length)));
      } else if (token.length >= 3) {
        // fuzzy: typo tolerance on whole words, or loose subsequence
        const words2 = field.split(' ');
        const budget = typoBudget(token.length);
        let fuzzyHit = words2.some((w) => w.length >= 3 && budget > 0 && withinEditDistance(token, w, budget));
        if (!fuzzyHit && token.length >= 4) {
          fuzzyHit = fuzzySubsequence(token, field) >= 0;
        }
        s = fuzzyHit ? weights.fuzzy : 0;
      }
    }
    if (s <= 0) return 0; // AND semantics: one token missing → no match
    total += s;
    if (s < weakest) weakest = s;
  }
  // Reward queries where every token matched strongly (min of token scores
  // keeps a weak token from being masked by strong ones).
  return tokens.length === 1 ? total : 0.6 * total + 0.4 * weakest * tokens.length;
}

/** Rank a full entity: title/primary field + artist + album with decay. */
export function rankEntity(
  query: string,
  fields: { primary: string; secondary?: string; tertiary?: string },
  base: FieldWeights,
  secondaryFactor = 0.6,
  tertiaryFactor = 0.35,
): number {
  const s = scoreField(query, fields.primary, base);
  if (s > 0) return s;
  const sec = fields.secondary ? scoreField(query, fields.secondary, fieldScale(base, secondaryFactor)) : 0;
  if (sec > 0) return sec;
  const ter = fields.tertiary ? scoreField(query, fields.tertiary, fieldScale(base, tertiaryFactor)) : 0;
  return ter;
}

/** Distance-based re-rank for remote results: keep API order but nudge local-name hits up. */
export function matchQuality(query: string, name: string): number {
  const q = normalizeText(query);
  const n = normalizeText(name);
  if (!q || !n) return 0;
  if (n === q) return 1;
  if (n.startsWith(q)) return 0.8;
  if (n.includes(q)) return 0.6;
  const words = n.split(' ');
  if (words.some((w) => w.length >= 3 && withinEditDistance(q, w, MAX_TYPO))) return 0.4;
  return fuzzySubsequence(q, n) >= 0 ? 0.25 : 0;
}
