/**
 * Beat engine unit tests — the detection math without an AudioContext.
 *
 * The engine's `_testInject` feeds a synthetic spectrum directly into the
 * tick loop, so the energy-flux threshold, refractory window and pulse
 * decay can be verified deterministically. Imports are stripped like
 * lyricAdapter.test.mjs (the audio graph only exists in a browser; tick()
 * early-returns when the analyser is null).
 */
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';

const src = stripTypeScriptTypes(
  readFileSync(new URL('./beatEngine.ts', import.meta.url), 'utf8'),
)
  .replace(/^import[\s\S]*?from ['"][^'"]+['"];?\r?\n/gm, '')
  // Stub the browser-only audio graph: tick() early-returns on a null
  // analyser, so the pure math below it still runs.
  .replace('export const beatEngine', 'const audioGraph = { analyser: null, ctx: null };\nexport const beatEngine');
const file = join(mkdtempSync(join(tmpdir(), 'ak-beat-')), 'beatEngine.mjs');
writeFileSync(file, src);
const { beatEngine } = await import(pathToFileURL(file).href);

function spectrum({ bass = 0, rest = 0 } = {}) {
  const buf = new ArrayBuffer(128);
  const arr = new Uint8Array(buf);
  for (let i = 0; i < 8; i++) arr[i] = Math.round(bass * 255);
  for (let i = 8; i < 128; i++) arr[i] = Math.round(rest * 255);
  return arr;
}

test('pulse stays zero in silence', () => {
  beatEngine._testReset();
  beatEngine._testInject(spectrum({ bass: 0 }));
  const snap = beatEngine.snapshot;
  assert.equal(snap.pulse, 0, 'no beat from silence');
  assert.equal(snap.bpm, 0, 'no bpm without beats');
});

test('a loud bass onset fires a beat', () => {
  beatEngine._testReset();
  // Warm the history with quiet frames.
  for (let i = 0; i < 30; i++) beatEngine._testInject(spectrum({ bass: 0.05 }));
  // Sudden kick.
  beatEngine._testInject(spectrum({ bass: 0.6 }));
  const snap = beatEngine.snapshot;
  assert.ok(snap.pulse > 0.9, `pulse should be ~1 right after the kick, got ${snap.pulse}`);
});

test('pulse decays between beats', () => {
  beatEngine._testReset();
  for (let i = 0; i < 30; i++) beatEngine._testInject(spectrum({ bass: 0.05 }));
  beatEngine._testInject(spectrum({ bass: 0.6 }));
  const p1 = beatEngine.snapshot.pulse;
  for (let i = 0; i < 10; i++) beatEngine._testInject(spectrum({ bass: 0.05 }));
  const p2 = beatEngine.snapshot.pulse;
  assert.ok(p2 < p1, `pulse should decay (${p1} -> ${p2})`);
});

test('refractory window: rapid double-kicks do not double-trigger', () => {
  beatEngine._testReset();
  for (let i = 0; i < 30; i++) beatEngine._testInject(spectrum({ bass: 0.05 }));
  beatEngine._testInject(spectrum({ bass: 0.9 }));
  assert.equal(beatEngine.snapshot.pulse, 1, 'first kick fires');
  // An immediate second kick inside the refractory window must not register
  // as a new beat: no interval is recorded, and the pulse only decays
  // normally (0.88×) instead of being re-triggered to a fresh cycle.
  beatEngine._testInject(spectrum({ bass: 0.9 }));
  const p = beatEngine.snapshot.pulse;
  assert.ok(p >= 0.85, `pulse stays high without a second trigger, got ${p}`);
  assert.equal(beatEngine._testState.intervals.length, 0, 'no bogus interval recorded');
});

test('level tracks overall loudness', () => {
  beatEngine._testReset();
  for (let i = 0; i < 40; i++) beatEngine._testInject(spectrum({ bass: 0.1, rest: 0.4 }));
  const loud = beatEngine.snapshot.level;
  beatEngine._testReset();
  for (let i = 0; i < 40; i++) beatEngine._testInject(spectrum({ bass: 0.02, rest: 0.05 }));
  const quiet = beatEngine.snapshot.level;
  assert.ok(loud > quiet, `loud(${loud.toFixed(3)}) > quiet(${quiet.toFixed(3)})`);
  assert.ok(loud > 0.15 && loud < 0.6, `level in a sane range for 40% fill: ${loud.toFixed(3)}`);
});

test('snapshot shape', () => {
  const snap = beatEngine.snapshot;
  assert.equal(typeof snap.level, 'number');
  assert.equal(typeof snap.pulse, 'number');
  assert.equal(typeof snap.bpm, 'number');
  assert.ok(snap.level >= 0 && snap.level <= 1);
  assert.ok(snap.pulse >= 0 && snap.pulse <= 1);
});
