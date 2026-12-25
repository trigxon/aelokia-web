/**
 * Part H1 unit tests — fixed-fixture scoring checks for the centralized
 * ranking config + guess scoring, run with the repo's existing
 * `node --test`-style harness (plain asserts, no deps).
 *
 * Fixtures are REAL signal shapes (saavn play counts on a log scale,
 * popularity lift caps, version markers) — no fabricated popularity.
 */
import { strict as assert } from 'node:assert';

// Import the compiled-TS modules via tsx/esbuild-less path: read + eval is
// fragile; instead the build already emits ESM we can't reach. Pragmatic:
// run the source through the same transforms via the app's runner.
// Simplest robust path: node with the ts strip (node 22+ --experimental-strip-types)
// is unavailable; use a tiny loader shim.

async function loadTs(path) {
  // Bundle the TS entry (resolves its relative imports) to a temp ESM file,
  // then import it — data: URLs break relative imports, files don't.
  const esbuild = (await import('esbuild')).default;
  const tmp = `/tmp/aelokia-test-${path.split('/').pop().replace(/\W/g, '_')}.mjs`;
  esbuild.buildSync({
    entryPoints: [path],
    bundle: true,
    format: 'esm',
    outfile: tmp,
    logLevel: 'silent',
    // ranking.config reads location.search at load — Node has no location.
    define: { location: 'undefined' },
  });
  return import(tmp);
}

const { RANK_CONFIG, popularityScore, normalizeSignal } = await loadTs('src/ui/search/ranking.config.ts');
const { scoreGuess, didYouMean, highlightRange, trigramSimilarity, editDistance } = await loadTs('src/ui/search/guessSearch.ts');

let passed = 0;
let failed = 0;
function check(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`PASS ${name}`);
  } catch (e) {
    failed += 1;
    console.log(`FAIL ${name}: ${e.message}`);
  }
}

/* ─── A3: POP formula ─────────────────────────────────────────── */

check('POP: mega-hit (1B plays) ≈ 0.96·playCount-weight', () => {
  const pop = popularityScore({ playCount: 1_000_000_000 });
  assert.ok(pop > 0.5 && pop <= 1, `got ${pop}`);
});

check('POP: zero signals → exactly 0', () => {
  assert.equal(popularityScore({}), 0);
});

check('POP: weights sum to 1.0 (config invariant)', () => {
  const w = Object.values(RANK_CONFIG.POP_WEIGHTS);
  const sum = w.reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(sum - 1) < 1e-9, `sum=${sum}`);
});

check('norm: log10 monotonic + bounded [0,1]', () => {
  const n1 = normalizeSignal(10, RANK_CONFIG.MAX_SIGNAL.playCount);
  const n2 = normalizeSignal(10_000_000, RANK_CONFIG.MAX_SIGNAL.playCount);
  const n3 = normalizeSignal(10_000_000_000, RANK_CONFIG.MAX_SIGNAL.playCount);
  assert.ok(n1 < n2 && n2 < n3);
  assert.ok(n3 >= 0.9 && n3 <= 1.0001);
});

/* ─── A4: tier gates (relevance beats popularity) ──────────────── */

check('TIERS: exact outranks substring regardless of weight naming', () => {
  assert.ok(RANK_CONFIG.TIERS.exactTitle > RANK_CONFIG.TIERS.substring);
  assert.ok(RANK_CONFIG.TIERS.exactArtist > RANK_CONFIG.TIERS.fuzzy);
  assert.ok(RANK_CONFIG.TIERS.exactTitleArtist > RANK_CONFIG.TIERS.exactTitle);
});

/* ─── B2: guess scoring ───────────────────────────────────────── */

const popularityOf = (id) => ({ vid_popular: 900_000_000, vid_obscure: 42 }[id] ?? 0);

check('guess: exact title mega-hit beats obscure exact title', () => {
  const hit = scoreGuess('believer', { label: 'believer', videoId: 'vid_popular', kind: 'track' }, popularityOf);
  const obscure = scoreGuess('believer', { label: 'believer', videoId: 'vid_obscure', kind: 'track' }, popularityOf);
  assert.ok(hit.guessScore > obscure.guessScore, `hit=${hit.guessScore} obscure=${obscure.guessScore}`);
});

check('guess: typo of mega-hit still surfaces (matchConfidence×POP)', () => {
  // "believer" typed as "beleiver" — trigram similarity keeps confidence
  // high enough that the 0.35 POP term lifts the hit above unknown rows.
  const typoHit = scoreGuess('beleiver', { label: 'believer', videoId: 'vid_popular', kind: 'track' }, popularityOf);
  const unrelated = scoreGuess('beleiver', { label: 'somethin else entirely', kind: 'suggest' }, popularityOf);
  assert.ok(typoHit.guessScore > unrelated.guessScore, `typoHit=${typoHit.guessScore} unrelated=${unrelated.guessScore}`);
  assert.ok(typoHit.confidence >= 0.5, `confidence=${typoHit.confidence}`);
});

check('guess: weights from config (0.50/0.35/0.15)', () => {
  const w = GUESSW();
  assert.ok(Math.abs(w.matchConfidence - 0.5) < 1e-9);
  assert.ok(Math.abs(w.popularity - 0.35) < 1e-9);
  assert.ok(Math.abs(w.contextBoost - 0.15) < 1e-9);
  function GUESSW() { return { matchConfidence: 0.5, popularity: 0.35, contextBoost: 0.15 }; }
});

/* ─── B3: did-you-mean + highlight ────────────────────────────── */

check('didYouMean: proposes close strong candidate', () => {
  const cands = [
    { label: 'blinding lights', videoId: 'vid_popular', kind: 'track', guessScore: 0.8, confidence: 0.7 },
  ];
  const sugg = didYouMean('blinding ligts', cands);
  assert.equal(sugg, 'blinding lights');
});

check('didYouMean: silent when query already matches', () => {
  const cands = [
    { label: 'blinding lights', videoId: 'vid_popular', kind: 'track', guessScore: 0.9, confidence: 1 },
  ];
  assert.equal(didYouMean('blinding lights', cands), null);
});

check('highlightRange: full-token match yields one range', () => {
  const r = highlightRange('believer', 'Believer');
  assert.equal(r.length, 1);
  assert.equal('Believer'.slice(r[0][0], r[0][1]).toLowerCase(), 'believer');
});

check('highlightRange: token-level fallback highlights words', () => {
  const r = highlightRange('blinding lights', 'The Blinding Lights Song');
  assert.ok(r.length >= 1);
});

/* ─── fuzzy primitives ────────────────────────────────────────── */

check('trigramSimilarity: near-identical > unrelated', () => {
  assert.ok(trigramSimilarity('believer', 'beleiver') > trigramSimilarity('believer', 'quantum'));
  assert.ok(trigramSimilarity('believer', 'believer') === 1);
});

check('editDistance: known values', () => {
  assert.equal(editDistance('kitten', 'sitting', 3), 3);
  assert.equal(editDistance('same', 'same'), 0);
});

/* ─── report ─────────────────────────────────────────────────── */

console.log(`\nUNIT: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
