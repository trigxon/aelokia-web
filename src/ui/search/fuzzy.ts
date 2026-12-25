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
  // §4.2 transliteration: fold Devanagari/Gurmukhi to romanized keys so
  // "karan aujla" matches "ਕਰਨ ਔਜਲਾ"/"करन औजला". Latin-script inputs skip
  // the fold unchanged (no native glyphs → romanize is an identity).
  if (/[\u0900-\u097F\u0A00-\u0A7F]/u.test(query) || /[\u0900-\u097F\u0A00-\u0A7F]/u.test(field)) {
    return scoreField(romanize(query), romanize(field), weights);
  }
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

/* ─── transliteration (Hindi/Punjabi/regional) ────────────────────────────
 * Romanized queries ("karan aujla") must match native-script titles
 * ("ਕਰਨ ਔਜਲਾ"/"करन औजला") and vice versa. A compact syllable map covers
 * the common Devanagari/Gurmukhi sounds; it folds both scripts to one
 * romanized key inside the matcher, so matching needs no extra query
 * variants. Sound-exact academic transliteration is out of scope — the
 * goal is search recall for the popular regional catalog.
 */
const TRANSLIT: Array<[string, string]> = [
  ['kh', 'kh'], ['gh', 'gh'], ['ch', 'ch'], ['chh', 'chh'], ['jh', 'jh'],
  ['th', 'th'], ['thh', 'thh'], ['ph', 'ph'], ['bh', 'bh'], ['sh', 'sh'],
  ['k', 'k'], ['g', 'g'], ['j', 'j'], ['t', 't'], ['d', 'd'], ['n', 'n'],
  ['p', 'p'], ['b', 'b'], ['m', 'm'], ['y', 'y'], ['r', 'r'], ['l', 'l'],
  ['v', 'v'], ['w', 'v'], ['s', 's'], ['h', 'h'],
  ['aa', 'a'], ['ee', 'i'], ['ii', 'i'], ['oo', 'u'], ['uu', 'u'],
  ['ai', 'ai'], ['au', 'au'], ['ou', 'au'],
  ['a', 'a'], ['i', 'i'], ['u', 'u'], ['e', 'e'], ['o', 'o'],
];

/** Romanize Devanagari/Gurmukhi text through the syllable map. */
export function romanize(value: string): string {
  if (!/[\u0900-\u097F\u0A00-\u0A7F]/u.test(value)) return normalizeText(value);
  let out = '';
  let i = 0;
  const s = value;
  while (i < s.length) {
    const ch = s[i];
    if (/[\u0900-\u097F\u0A00-\u0A7F]/u.test(ch)) {
      // try the longest romanization of this consonant/vowel cluster
      let matched = false;
      const cluster = s.slice(i, i + 3);
      for (const [native, roman] of TRANSLIT_CLUSTER) {
        if (cluster.startsWith(native)) {
          out += roman;
          i += native.length;
          matched = true;
          break;
        }
      }
      if (!matched) {
        // vowel signs and matras fold to nothing or a simple vowel
        if (/[\u093E\u0A3E]/u.test(ch)) { out += 'a'; i += 1; }
        else if (/[\u093F\u0A3F]/u.test(ch)) { out += 'i'; i += 1; }
        else if (/[\u0941\u0A41\u0943]/u.test(ch)) { out += 'u'; i += 1; }
        else if (/[\u0947\u0A47]/u.test(ch)) { out += 'e'; i += 1; }
        else if (/[\u094B\u0A4B]/u.test(ch)) { out += 'o'; i += 1; }
        else if (/[\u093E\u0A3E]/u.test(ch)) { out += 'aa'; i += 1; }
        else { i += 1; } // virama, nukta, other marks fold away
      }
    } else if (/\s/u.test(ch)) {
      out += ' ';
      i += 1;
    } else {
      out += ch.toLowerCase();
      i += 1;
    }
  }
  return out.replace(/\s+/g, ' ').trim();
}

/** Clusters native-script consonants first (longest match wins). */
const TRANSLIT_CLUSTER: Array<[string, string]> = [
  ['\u0915\u094D\u0937', 'kkh'], ['\u0924\u094D\u0930', 'tr'],
  ['\u0915\u094D', 'k'], ['\u0917\u094D', 'g'], ['\u091A\u094D', 'ch'], ['\u091B\u094D', 'chh'],
  ['\u091C\u094D', 'j'], ['\u091D\u094D', 'jh'], ['\u091F\u094D', 't'], ['\u0920\u094D', 'th'],
  ['\u0921\u094D', 'd'], ['\u0922\u094D', 'dh'], ['\u0928\u094D', 'n'], ['\u092A\u094D', 'p'],
  ['\u092B\u094D', 'ph'], ['\u092C\u094D', 'b'], ['\u092D\u094D', 'bh'], ['\u092E\u094D', 'm'],
  ['\u0930\u094D', 'r'], ['\u0932\u094D', 'l'], ['\u0935\u094D', 'v'], ['\u0936\u094D', 'sh'],
  ['\u0937\u094D', 'sh'], ['\u0938\u094D', 's'], ['\u0939\u094D', 'h'],
  ['\u0915', 'k'], ['\u0916', 'kh'], ['\u0917', 'g'], ['\u0918', 'gh'],
  ['\u091A', 'ch'], ['\u091B', 'chh'], ['\u091C', 'j'], ['\u091D', 'jh'],
  ['\u091F', 't'], ['\u0920', 'th'], ['\u0921', 'd'], ['\u0922', 'dh'],
  ['\u0924', 't'], ['\u0925', 'th'], ['\u0926', 'd'], ['\u0927', 'dh'],
  ['\u0928', 'n'], ['\u092A', 'p'], ['\u092B', 'ph'], ['\u092C', 'b'],
  ['\u092D', 'bh'], ['\u092E', 'm'], ['\u092F', 'y'], ['\u0930', 'r'],
  ['\u0932', 'l'], ['\u0935', 'v'], ['\u0936', 'sh'], ['\u0937', 'sh'],
  ['\u0938', 's'], ['\u0939', 'h'],
  ['\u0A15', 'k'], ['\u0A16', 'kh'], ['\u0A17', 'g'], ['\u0A18', 'gh'],
  ['\u0A1A', 'ch'], ['\u0A1B', 'chh'], ['\u0A1C', 'j'], ['\u0A1D', 'jh'],
  ['\u0A1F', 't'], ['\u0A20', 'th'], ['\u0A21', 'd'], ['\u0A22', 'dh'],
  ['\u0A23', 'n'], ['\u0A24', 't'], ['\u0A25', 'th'], ['\u0A26', 'd'],
  ['\u0A27', 'dh'], ['\u0A28', 'n'], ['\u0A2A', 'p'], ['\u0A2B', 'ph'],
  ['\u0A2C', 'b'], ['\u0A2D', 'bh'], ['\u0A2E', 'm'], ['\u0A2F', 'y'],
  ['\u0A30', 'r'], ['\u0A32', 'l'], ['\u0A35', 'v'], ['\u0A36', 'sh'],
  ['\u0A38', 's'], ['\u0A39', 'h'],
  ['\u093F', 'i'], ['\u0940', 'i'], ['\u0941', 'u'], ['\u0942', 'u'],
  ['\u0947', 'e'], ['\u0948', 'ai'], ['\u094B', 'o'], ['\u094C', 'au'],
  ['\u0A3F', 'i'], ['\u0A40', 'i'], ['\u0A41', 'u'], ['\u0A42', 'u'],
  ['\u0A47', 'e'], ['\u0A48', 'ai'], ['\u0A4B', 'o'], ['\u0A4C', 'au'],
  ['\u0905', 'a'], ['\u0906', 'a'], ['\u0907', 'i'], ['\u0908', 'i'],
  ['\u0909', 'u'], ['\u090A', 'u'], ['\u090F', 'e'], ['\u0910', 'ai'],
  ['\u0913', 'o'], ['\u0914', 'au'],
  ['\u0A05', 'a'], ['\u0A06', 'a'], ['\u0A07', 'i'], ['\u0A08', 'i'],
  ['\u0A09', 'u'], ['\u0A0A', 'u'], ['\u0A0F', 'e'], ['\u0A10', 'ai'],
  ['\u0A13', 'o'], ['\u0A14', 'au'],
];

/** Fold a word for translit-tolerant comparison (both directions). */
export function translitKey(value: string): string {
  const direct = normalizeText(value);
  const roman = romanize(value);
  return direct === roman ? direct : `${direct}|${roman}`;
}
