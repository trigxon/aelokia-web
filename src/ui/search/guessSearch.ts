/**
 * AELOKIA smart guess search (Part B).
 *
 * The realtime prediction layer: as the user types, candidates are scored
 * by matchConfidence × popularity (B2), so a typo of a mega-hit still
 * surfaces the hit first. Runs over the library/hot catalog instantly
 * (the app's seen-track pool from earlier searches) plus remote
 * completions — the same candidates the existing dropdown already shows,
 * now ordered by intent-likelihood and carrying confidence + highlight
 * ranges + a "did you mean" correction when the query looks misspelled.
 */
import { normalizeText } from './fuzzy';
import { GUESS_CONFIG, GUESS_DEBUG, debugBreakdown, popularityScore } from './ranking.config';

/** Normalized popularity lookup injected from searchResults' side-channel. */
export type PopularityLookup = (videoId: string) => number;

/** Trigram similarity — typo-tolerant, fast on short strings. */
export function trigramSimilarity(a: string, b: string): number {
  if (a === b) return 1;
  if (a.length < 3 || b.length < 3) return a.startsWith(b) || b.startsWith(a) ? 0.6 : 0;
  const grams = (s: string): Set<string> => {
    const out = new Set<string>();
    for (let i = 0; i < s.length - 2; i++) out.add(s.slice(i, i + 3));
    return out;
  };
  const ga = grams(a);
  const gb = grams(b);
  let shared = 0;
  for (const g of ga) if (gb.has(g)) shared++;
  return shared / Math.max(ga.size, gb.size);
}

/** Levenshtein edit distance (bounded for speed). */
export function editDistance(a: string, b: string, max = 3): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const prev = new Array<number>(b.length + 1);
  const cur = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i;
    let rowMin = cur[0];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (cur[j] < rowMin) rowMin = cur[j];
    }
    if (rowMin > max) return max + 1;
    for (let j = 0; j <= b.length; j++) prev[j] = cur[j];
  }
  return prev[b.length];
}

/** Token overlap [0,1] — word-order tolerant ("weeknd blinding" ↔ "blinding lights weeknd"). */
export function tokenOverlap(query: string, target: string): number {
  const qt = query.split(/\s+/).filter(Boolean);
  const tt = new Set(target.split(/\s+/).filter(Boolean));
  if (!qt.length || !tt.size) return 0;
  let hit = 0;
  for (const q of qt) {
    if (tt.has(q)) hit++;
    else if ([...tt].some((t) => t.startsWith(q.slice(0, Math.max(3, q.length - 1))))) hit += 0.7;
  }
  return hit / qt.length;
}

export interface GuessCandidate {
  /** Display label (title / artist / suggestion text). */
  label: string;
  videoId?: string;
  artist?: string;
  kind: 'suggest' | 'track' | 'artist' | 'album';
}

export interface GuessScored extends GuessCandidate {
  guessScore: number;
  confidence: number;
  popularity: number;
}

/**
 * B2 pipeline step 4: score each candidate.
 * guessScore = 0.50*matchConfidence + 0.35*POP + 0.15*contextBoost.
 */
export function scoreGuess(
  query: string,
  candidate: GuessCandidate,
  popularityOf: PopularityLookup,
  contextBoost = 0,
): GuessScored {
  const q = normalizeText(query);
  const label = normalizeText(candidate.label);
  const artist = normalizeText(candidate.artist ?? '');

  // matchConfidence: best of trigram / prefix / token overlap / edit
  // distance (B2 names all four signals; edit distance rescues intra-word
  // transpositions like "beleiver"→"believer" that trigrams miss).
  let confidence = 0;
  if (label) {
    if (label === q) confidence = 1;
    else if (label.startsWith(q)) confidence = 0.9;
    else {
      const tri = trigramSimilarity(q, label);
      const tok = tokenOverlap(q, label);
      let edit = 0;
      const lenDiff = Math.abs(q.length - label.length);
      if (q.length >= 4 && label.length >= 4 && lenDiff <= 2) {
        const d = editDistance(q, label, 2);
        if (d <= 2) edit = 1 - d / Math.max(q.length, label.length);
      }
      confidence = Math.max(tri, tok * 0.85, edit);
    }
    // Artist-name queries: "weeknd" predicting the artist entry.
    if (artist && q && artist.startsWith(q)) confidence = Math.max(confidence, 0.75);
  }

  // POP from the centralized formula; suggest-text rows have no catalog id.
  const plays = candidate.videoId ? popularityOf(candidate.videoId) : 0;
  const pop = candidate.videoId ? popularityScore({ playCount: plays }) : 0.15;

  const w = GUESS_CONFIG.WEIGHTS;
  const guessScore =
    w.matchConfidence * confidence +
    w.popularity * pop +
    w.contextBoost * contextBoost;

  if (GUESS_DEBUG.on) {
    debugBreakdown('guess', `guess ${candidate.label}`, { confidence, pop, contextBoost, guessScore });
  }
  return { ...candidate, guessScore, confidence, popularity: pop };
}

/**
 * "Did you mean": when the query is close (edit distance ≤ 2) to a
 * well-known candidate that is NOT a near-exact match, offer a correction.
 */
export function didYouMean(query: string, candidates: GuessScored[]): string | null {
  const q = normalizeText(query);
  if (q.length < 4) return null;
  const max = GUESS_CONFIG.DID_YOU_MEAN_MAX_DISTANCE;
  for (const c of candidates) {
    const label = normalizeText(c.label);
    if (!label) continue;
    // Only propose when the candidate is strong and the query is a typo.
    if (c.guessScore < 0.45) continue;
    const d = editDistance(q, label, max);
    if (d >= 1 && d <= max && !label.startsWith(q)) return c.label;
  }
  return null;
}

/** Matched-substring ranges for highlight rendering (existing accent). */
export function highlightRange(query: string, label: string): Array<[number, number]> {
  const q = normalizeText(query);
  if (!q) return [];
  // Map the normalized query onto the label's first occurrence by scanning
  // case-insensitively (labels keep their original casing).
  const lower = label.toLowerCase();
  const normLower = normalizeText(label);
  if (lower.includes(q) || normLower.includes(q)) {
    const idx = lower.indexOf(q) >= 0 ? lower.indexOf(q) : lower.indexOf(normLower);
    if (idx >= 0) return [[idx, idx + q.length]];
  }
  // Token-level: highlight each matched word.
  const ranges: Array<[number, number]> = [];
  for (const token of q.split(/\s+/).filter(Boolean)) {
    const at = lower.indexOf(token);
    if (at >= 0) ranges.push([at, at + token.length]);
  }
  return ranges;
}
