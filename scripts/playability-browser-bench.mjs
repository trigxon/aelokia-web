#!/usr/bin/env node
/**
 * Part 2.5 playability coverage benchmark — BROWSER leg.
 *
 * Runs inside the app (via agent-browser eval) against the real client
 * resolver chain the user's click exercises: ytmusic.resolveStream →
 * InnerTube (Vercel) → browser-side Invidious/Cobalt/allorigins legs.
 * This script drives the browser through the engine harness and reports
 * play_success_rate, stages, and latency; the same page can be pointed at
 * production later.
 *
 * Usage: node scripts/playability-browser-bench.mjs
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

const ORIGIN = process.argv[2] ?? 'http://localhost:3111';
const QUERIES = JSON.parse(fs.readFileSync('scripts/bench-queries.json', 'utf8'));

const ab = (...args) => execFileSync('agent-browser', args, { encoding: 'utf8', timeout: 120000 });

// Use the already-open session (the harness app page). agent-browser's
// `open` waits for `load`, which hangs on font fetches in the sandbox —
// the page is `interactive` and fully usable, so we just eval into it.
const payload = `
(async () => {
  // Ensure we're on the harness origin (not about:blank).
  if (!location.origin.includes('localhost')) {
    location.href = ${JSON.stringify(ORIGIN)};
    return 'navigating';
  }
  const QUERIES = ${JSON.stringify(QUERIES)};
  const { ytmusic } = await import('/webshim/backend/ytmusic.ts').catch(() => ({}));
  if (!ytmusic?.resolveStream) return 'no ytmusic module reachable from page';
  const out = [];
  for (const q of QUERIES) {
    const t0 = performance.now();
    try {
      const rows = await fetch('/api/yt?action=songs&q=' + encodeURIComponent(q) + '&limit=3').then((r) => r.json());
      const top = (rows || []).find((r) => r && r.videoId);
      if (!top) { out.push({ q, state: 'unavailable', reason: 'no rows', ms: performance.now() - t0 }); continue; }
      const s = await ytmusic.resolveStream(top.videoId);
      out.push({ q, videoId: top.videoId, state: 'playable', url: s.url.slice(0, 40), kbps: s.kbps, ms: performance.now() - t0 });
    } catch (err) {
      out.push({ q, state: 'unavailable', reason: String(err).slice(0, 70), ms: performance.now() - t0 });
    }
  }
  return JSON.stringify(out);
})()`;

const raw = ab('eval', payload);
let results = [];
try { results = JSON.parse(JSON.parse(raw)); } catch { console.log('raw eval output:', raw.slice(0, 400)); process.exit(1); }

let ok = 0, fail = 0;
const stages = {};
const lat = [];
const failures = [];
for (const r of results) {
  if (r.state === 'playable') {
    ok += 1;
    lat.push(r.ms);
    const stage = r.kbps ? 'client-ladder' : 'client-ladder';
    stages[stage] = (stages[stage] ?? 0) + 1;
    console.log(`OK   ${r.q.slice(0, 34).padEnd(34)} ${Math.round(r.ms)}ms ${r.kbps ?? ''}kbps ${r.url ?? ''}`);
  } else {
    fail += 1;
    failures.push(`${r.q}: ${r.reason}`);
    console.log(`FAIL ${r.q.slice(0, 34).padEnd(34)} ${r.reason}`);
  }
}
lat.sort((a, b) => a - b);
const pct = (p) => lat.length ? Math.round(lat[Math.min(lat.length - 1, Math.floor(lat.length * p))]) : 0;
const rate = ((ok / (ok + fail || 1)) * 100).toFixed(1);
console.log(`\nPLAYABILITY (browser leg): ${ok}/${ok + fail} = ${rate}% (target ≥90%)`);
console.log(`resolve_latency P50=${pct(0.5)}ms P95=${pct(0.95)}ms`);
console.log('stages:', JSON.stringify(stages));
if (failures.length) console.log('failures:\n' + failures.join('\n'));

fs.writeFileSync('scripts/playability-browser-bench.json', JSON.stringify({
  ts: new Date().toISOString(), n: ok + fail, ok, fail, rate: Number(rate),
  latencyP50: pct(0.5), latencyP95: pct(0.95), failures: failures.slice(0, 20),
}, null, 2));
if (ok / (ok + fail || 1) < 0.9) { console.log('\nCOVERAGE BELOW TARGET'); process.exit(1); }
