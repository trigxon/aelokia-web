// Tests for the AELOKIA fuzzy search ranker (src/ui/search/fuzzy.ts).
// Run: node --test src/ui/search/fuzzy.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeText,
  withinEditDistance,
  fuzzySubsequence,
  scoreField,
  rankEntity,
  matchQuality,
} from './fuzzy.ts';

test('normalizeText folds accents, case and punctuation', () => {
  assert.equal(normalizeText('  Héy–Jude!  '), 'hey jude');
  assert.equal(normalizeText('Born2Run'), 'born2run');
  assert.equal(normalizeText(''), '');
});

test('withinEditDistance allows small typos, rejects big ones', () => {
  assert.ok(withinEditDistance('aelokia', 'aelokia', 0));
  assert.ok(withinEditDistance('aelokia', 'aekokia', 1)); // one substitution
  assert.ok(withinEditDistance('aelokia', 'aelokai', 2)); // transposition = 2 edits
  assert.ok(!withinEditDistance('aelokia', 'aelokai', 1)); // ...which exceeds a budget of 1
  assert.ok(withinEditDistance('luv', 'love', 2)); // vowel typo
  assert.ok(!withinEditDistance('hello', 'world', 2));
});

test('fuzzySubsequence finds packed matches', () => {
  assert.ok(fuzzySubsequence('heyjude', 'hey jude') >= 0);
  assert.ok(fuzzySubsequence('borntorun', 'born to run') >= 0);
  assert.equal(fuzzySubsequence('zzz', 'abc'), -1);
  // a character with no counterpart kills the subsequence
  assert.equal(fuzzySubsequence('born2run', 'born to run'), -1);
});

test('scoreField ranks exact > prefix > word > substring > fuzzy', () => {
  const w = { exact: 100, prefix: 70, wordStart: 55, substring: 40, fuzzy: 22 };
  const exact = scoreField('love', 'love', w);
  const prefix = scoreField('love', 'love story', w);
  const word = scoreField('story', 'love story', w);
  const sub = scoreField('ove', 'love', w);
  const fuzzy = scoreField('luv', 'love', w);
  assert.ok(exact > prefix, `exact ${exact} > prefix ${prefix}`);
  assert.ok(prefix > word, `prefix ${prefix} > word ${word}`);
  assert.ok(word > sub, `word ${word} > substring ${sub}`);
  assert.ok(sub > fuzzy, `substring ${sub} > fuzzy ${fuzzy}`);
  assert.ok(fuzzy > 0, 'typo still matches');
  assert.equal(scoreField('xyzzy', 'nothing like it', w), 0);
});

test('scoreField multi-token queries need every token (AND)', () => {
  const w = { exact: 100, prefix: 70, wordStart: 55, substring: 40, fuzzy: 22 };
  assert.ok(scoreField('hey jude', 'hey jude', w) > 0);
  assert.ok(scoreField('hey jude', 'hey there delilah', w) === 0);
  // one exact + one fuzzy still scores
  assert.ok(scoreField('hey judd', 'hey jude', w) > 0);
});

test('rankEntity prefers primary field over secondary', () => {
  const base = { exact: 100, prefix: 70, wordStart: 55, substring: 40, fuzzy: 22 };
  const byTitle = rankEntity('yesterday', { primary: 'yesterday', secondary: 'the beatles' }, base);
  const byArtist = rankEntity('beatles', { primary: 'yesterday', secondary: 'the beatles' }, base);
  const byTitleToo = rankEntity('yesterday', { primary: 'yesterday once more', secondary: 'carpenters' }, base);
  assert.ok(byTitle > byArtist, 'title hit ranks above artist hit');
  assert.ok(byTitle > byTitleToo, 'exact title ranks above prefix title');
});

test('matchQuality gradates relevance for remote re-rank', () => {
  assert.ok(matchQuality('aelokia', 'AELOKIA') === 1);
  assert.ok(matchQuality('love', 'Love Tonight') === 0.8);
  assert.ok(matchQuality('love', 'Clockwork Love') === 0.6);
  assert.ok(matchQuality('aellokia', 'Aelokia Anthem') === 0.4 || matchQuality('aellokia', 'Aelokia Anthem') === 0.25);
  assert.equal(matchQuality('zzzqqq', 'something else'), 0);
});
