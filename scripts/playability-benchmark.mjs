#!/usr/bin/env node
/**
 * Part 2.5 playability coverage benchmark — client-leg resolver replica.
 *
 * The browser's clientResolveLadder, replicated in Node so it can be
 * benchmarked headlessly: Invidious instances with `local=true` (CORS-open,
 * instance-local media URLs) → per-URL HEAD byte check. Only REAL resolved
 * URLs with real bytes count as playable — no simulation.
 *
 * Sandbox note: Vercel's InnerTube leg bot-walls from this IP and yewtu.be
 * 403s, but invidious.f5.si answers; production runs all legs.
 *
 * Usage: node scripts/playability-benchmark.mjs [origin]
 */
const ORIGIN = process.argv[2] ?? 'http://localhost:3111';
const fs = (await import('node:fs')).default;
const QUERIES = JSON.parse(fs.readFileSync('scripts/bench-queries.json', 'utf8'));

const INSTANCES = [
  'https://invidious.f5.si',
  'https://yewtu.be',
  'https://yt.chocolatemoo53.com',
];

async function fetchJson(url, timeoutMs = 12000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { signal: ctrl.signal, headers: { Accept: 'application/json' } });
    return r.ok ? await r.json() : null;
  } catch { return null; } finally { clearTimeout(t); }
}

/** The client leg: find audio formats through Invidious (local=true). */
async function clientLeg(videoId) {
  for (const base of INSTANCES) {
    const d = await fetchJson(`${base}/api/v1/videos/${videoId}?local=true`);
    const audio = (d?.adaptiveFormats ?? []).filter((f) => String(f.type ?? '').startsWith('audio/') && f.url);
    if (audio.length) {
      audio.sort((a, b) => Number(b.bitrate ?? 0) - Number(a.bitrate ?? 0));
      return { stage: `invidious:${new URL(base).hostname}`, url: audio[0].url, kbps: Math.round(Number(audio[0].bitrate ?? 0) / 1000) };
    }
  }
  return null;
}

/** HEAD with a range probe: real bytes behind the URL? */
async function urlHasBytes(url, timeoutMs = 10000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { method: 'GET', signal: ctrl.signal, headers: { Range: 'bytes=0-1023' } });
    // 206 or a 200 with any body length proves bytes exist
    return r.status === 206 || (r.ok && (r.headers.get('content-length') ?? '0') !== '0');
  } catch { return false; } finally { clearTimeout(t); }
}

let ok = 0, fail = 0;
const stages = {};
const latencies = [];
const failures = [];

for (const q of QUERIES) {
  const started = Date.now();
  try {
    const rows = await fetchJson(`${ORIGIN}/api/yt?action=songs&q=${encodeURIComponent(q)}&limit=5`);
    const list = Array.isArray(rows) ? rows : [];
    const top = list.find((r) => r?.videoId);
    if (!top) throw new Error('no search rows');
    const resolved = await clientLeg(top.videoId);
    if (!resolved) throw new Error('client legs empty');
    const alive = await urlHasBytes(resolved.url);
    if (!alive) throw new Error('url returned no bytes');
    const ms = Date.now() - started;
    latencies.push(ms);
    stages[resolved.stage] = (stages[resolved.stage] ?? 0) + 1;
    ok += 1;
    console.log(`OK   ${q.slice(0, 36).padEnd(36)} ${resolved.stage.padEnd(20)} ${ms}ms ${resolved.kbps}kbps`);
  } catch (err) {
    fail += 1;
    failures.push(`${q}: ${err instanceof Error ? err.message.slice(0, 60) : err}`);
    console.log(`FAIL ${q.slice(0, 36).padEnd(36)} ${String(err).slice(0, 60)}`);
  }
}

latencies.sort((a, b) => a - b);
const pct = (p) => latencies.length ? latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * p))] : 0;
const rate = ((ok / (ok + fail)) * 100).toFixed(1);
console.log(`\nPLAYABILITY COVERAGE (client leg + byte check): ${ok}/${ok + fail} = ${rate}% (target ≥90%)`);
console.log(`resolve_latency P50=${pct(0.5)}ms P95=${pct(0.95)}ms`);
console.log('stage counts:', JSON.stringify(stages));
if (failures.length) console.log('failures:\n' + failures.join('\n'));

fs.writeFileSync('scripts/playability-benchmark.json', JSON.stringify({
  ts: new Date().toISOString(), n: ok + fail, ok, fail, rate: Number(rate),
  stages, latencyP50: pct(0.5), latencyP95: pct(0.95), failures: failures.slice(0, 20),
}, null, 2));

if (ok / (ok + fail) < 0.9) { console.log('\nCOVERAGE BELOW TARGET'); process.exit(1); }
