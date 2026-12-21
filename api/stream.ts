/**
 * Aelokia web — audio stream resolver (provider chain, ground-truth debug).
 *
 * GET /api/stream?videoId=<id>[&title=..&artist=..][&refresh=1][&avoid=provider][&debug=1]
 *
 * Provider chain, in order:
 *  1. InnerTube /player (IOS + ANDROID_VR clients) — direct YouTube audio
 *  2. Piped instances — live registry (piped-instances.kavin.rocks) + fallbacks
 *  3. Invidious instances — live registry (api.invidious.io) + fallbacks, local=true
 *  4. JioSaavn direct — search by title+artist, DES-ECB decrypt the
 *     encrypted_media_url into the 320 kbps AAC CDN link (original recording).
 *
 * Aelokia Android engineering preserved:
 *  - shared in-flight request joining (activeStreamRequests port)
 *  - stream cache with TTL + entry cap (streamCache port)
 *  - provider cooldown on failure (failedClientsUntil / 60s port)
 *  - reportPlaybackFailure flow via ?avoid=<provider>&refresh=1
 *  - debug mode for per-provider diagnostics (?debug=1)
 */

import { createDecipheriv } from 'node:crypto';

const UA_FIREFOX =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0';
const UA_IOS_YT = 'com.google.ios.youtube/20.26.4 (iPhone16,2; U; CPU iOS 18_3 like Mac OS X)';
const UA_ANDROID_VR =
  'com.google.android.vr.apps.youtube.music/1.70.25 (Linux; U; Android 34; eureka_vr Build/OTAT4.240325.024.E1) en_US';
const FALLBACK_KEY = 'AIzaSyC9XL3ZjWddXya6X74dJoCTL-WEYFDNX30';

const PIPED_FALLBACKS = [
  'https://pipedapi.kavin.rocks',
  'https://pipedapi.adminforge.de',
  'https://api.piped.private.coffee',
  'https://pipedapi.drgns.space',
  'https://piped-api.lunar.icu',
  'https://pipedapi.privacydev.net',
  'https://pipedapi.ducks.party',
  'https://piped-api.codespace.cz',
  'https://api.piped.watch',
  'https://pipedapi.orangenet.cc',
  'https://pipedapi.smnz.de',
  'https://pipedapi.leefoot.dev',
];

const INVIDIOUS_FALLBACKS = [
  'https://inv.nadeko.net',
  'https://invidious.jing.rocks',
  'https://iv.melmac.space',
  'https://invidious.privacyredirect.com',
  'https://iv.catgirl.cloud',
  'https://invidious.f5.si',
  'https://invidious.privacydev.net',
  'https://inv.tux.pizza',
  'https://iv.datura.network',
  'https://invidious.nikkosphere.com',
  'https://yewtu.be',
  'https://yt.artemislena.eu',
];

const STREAM_TTL_MS = 45 * 60 * 1000;
const MAX_CACHE_ENTRIES = 64;
const CLIENT_COOLDOWN_MS = 60_000;

const streamCache = new Map<string, { res: any; at: number }>();
const activeRequests = new Map<string, Promise<any>>();
const failedProvidersUntil = new Map<string, number>();

const j = (s: any) => String(s ?? '');
const providerCooling = (name: string) => (failedProvidersUntil.get(name) ?? 0) > Date.now();
const markFailed = (name: string) => failedProvidersUntil.set(name, Date.now() + CLIENT_COOLDOWN_MS);

function hiRes(url: string): string {
  return url.replace(/=s\d+(-c)?$/, '=s544$1').replace(/\/w\d+-h\d+\//, '/w544-h544/');
}

function bestAudio(formats: any[]): any | null {
  const audio = (formats || []).filter(
    (f: any) => typeof f?.mimeType === 'string' && f.mimeType.startsWith('audio/') && f.url,
  );
  if (!audio.length) return null;
  const mp4 = audio.filter((f: any) => f.mimeType.startsWith('audio/mp4'));
  const pool = mp4.length ? mp4 : audio;
  return pool.sort((a: any, b: any) => (b.bitrate ?? 0) - (a.bitrate ?? 0))[0];
}

function expiresAtFrom(url: string): number {
  try {
    const exp = Number(new URL(url).searchParams.get('expire'));
    if (exp > 0) return exp * 1000;
  } catch {}
  return Date.now() + 30 * 60 * 1000;
}

async function fetchJson(url: string, init: any = {}, timeoutMs = 9000): Promise<any> {
  const ctl = new AbortController();
  const kill = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { ...init, signal: ctl.signal });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  } finally {
    clearTimeout(kill);
  }
}

/* ── Provider 1: InnerTube /player ─────────────────────── */

async function innerTubePlayer(client: any, ua: string): Promise<any> {
  const body: any = { context: { client }, videoId: '', contentCheckOk: true, racyCheckOk: true };
  throw new Error('unused');
}

async function resolveViaInnerTube(videoId: string, debug: any[]): Promise<any> {
  const clients: Array<[string, any, string]> = [
    ['innertube-ios', { clientName: 'IOS', clientVersion: '20.26.4', deviceMake: 'Apple', deviceModel: 'iPhone16,2', osName: 'iPhone', osVersion: '18.3.22D15', hl: 'en', gl: 'US' }, UA_IOS_YT],
    ['innertube-androidvr', { clientName: 'ANDROID_VR', clientVersion: '1.70.25', androidSdkVersion: 34, osName: 'Android', osVersion: '14', hl: 'en', gl: 'US' }, UA_ANDROID_VR],
  ];
  for (const [name, client, ua] of clients) {
    if (providerCooling(name)) { debug.push(name + ': cooling'); continue; }
    try {
      const r = await fetchJson(
        `https://music.youtube.com/youtubei/v1/player?key=${FALLBACK_KEY}&prettyPrint=false`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'User-Agent': ua },
          body: JSON.stringify({ context: { client }, videoId, contentCheckOk: true, racyCheckOk: true }),
        },
        9000,
      );
      const status = r?.playabilityStatus?.status;
      const audio = bestAudio(r?.streamingData?.adaptiveFormats);
      if (status === 'OK' && audio?.url) {
        const vd = r.videoDetails ?? {};
        return {
          url: audio.url, mimeType: audio.mimeType, bitrate: audio.bitrate ?? null,
          provider: name, expiresAt: expiresAtFrom(audio.url),
          durationSeconds: Number(vd.lengthSeconds) || null,
          title: vd.title || null, artist: (vd.author || '').replace(/\s*-\s*Topic$/i, '') || null,
          artworkUrl: hiRes(vd?.thumbnail?.thumbnails?.slice(-1)[0]?.url || ''),
        };
      }
      debug.push(`${name}: status=${status} audio=${(r?.streamingData?.adaptiveFormats || []).length}`);
    } catch (e: any) {
      debug.push(`${name}: ${e.message}`);
    }
  }
  return null;
}

/* ── Live registries (cached 10 min) ────────────────────── */

let pipedRegistry: { at: number; list: string[] } = { at: 0, list: [] };
let invidiousRegistry: { at: number; list: string[] } = { at: 0, list: [] };

async function pipedInstances(): Promise<string[]> {
  if (Date.now() - pipedRegistry.at < 10 * 60_000 && pipedRegistry.list.length) return pipedRegistry.list;
  try {
    const d = await fetchJson('https://piped-instances.kavin.rocks/', { headers: { 'User-Agent': UA_FIREFOX } }, 8000);
    const list = (Array.isArray(d) ? d : []).map((x: any) => j(x.api_url)).filter(Boolean);
    if (list.length) pipedRegistry = { at: Date.now(), list };
  } catch {}
  return pipedRegistry.list.length ? pipedRegistry.list : PIPED_FALLBACKS;
}

async function invidiousInstances(): Promise<string[]> {
  if (Date.now() - invidiousRegistry.at < 10 * 60_000 && invidiousRegistry.list.length) return invidiousRegistry.list;
  try {
    const d = await fetchJson('https://api.invidious.io/instances.json?sort_by=health', { headers: { 'User-Agent': UA_FIREFOX } }, 8000);
    const list = (Array.isArray(d) ? d : [])
      .map(([name, meta]: any) => (meta?.type === 'https' ? j(meta.uri).replace(/\/$/, '') : ''))
      .filter(Boolean);
    if (list.length) invidiousRegistry = { at: Date.now(), list };
  } catch {}
  return invidiousRegistry.list.length ? invidiousRegistry.list : INVIDIOUS_FALLBACKS;
}

/* ── Provider 2: Piped ───────────────────────────────── */

async function resolveViaPiped(videoId: string, avoid: string, debug: any[]): Promise<any> {
  const bases = await pipedInstances();
  for (const base of bases.slice(0, 18)) {
    const b = base.replace(/\/$/, '');
    const provider = `piped:${new URL(b).host}`;
    if (provider === avoid || providerCooling(provider)) continue;
    try {
      const r = await fetchJson(`${b}/streams/${videoId}`, { headers: { 'User-Agent': UA_FIREFOX } }, 7000);
      if (r?.error) { debug.push(`${provider}: api-error`); continue; }
      const audio = bestAudio(r?.audioStreams);
      if (!audio?.url) { debug.push(`${provider}: no-audio`); continue; }
      return {
        url: audio.url, mimeType: audio.mimeType || 'audio/mp4', bitrate: audio.bitrate ?? null,
        provider, expiresAt: Date.now() + 30 * 60 * 1000,
        durationSeconds: Number(r?.duration) || null,
        title: r?.title || null, artist: (r?.uploader || '').replace(/\s*-\s*Topic$/i, '') || null,
        artworkUrl: r?.thumbnailUrl || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
      };
    } catch (e: any) {
      debug.push(`${provider}: ${e.message}`);
      markFailed(provider);
    }
  }
  return null;
}

/* ── Provider 3: Invidious (local=true → proxied URLs) ── */

async function resolveViaInvidious(videoId: string, avoid: string, debug: any[]): Promise<any> {
  const bases = await invidiousInstances();
  for (const base of bases.slice(0, 18)) {
    const b = base.replace(/\/$/, '');
    const provider = `inv:${new URL(b).host}`;
    if (provider === avoid || providerCooling(provider)) continue;
    try {
      const r = await fetchJson(`${b}/api/v1/videos/${videoId}?local=true`, { headers: { 'User-Agent': UA_FIREFOX } }, 7000);
      const audio = (r?.adaptiveFormats || []).filter(
        (f: any) => String(f.type || '').startsWith('audio/') && f.url,
      ).sort((a: any, b: any) => (b.bitrate ?? 0) - (a.bitrate ?? 0));
      const pick = audio.find((f: any) => String(f.type).includes('mp4')) || audio[0];
      if (!pick?.url) { debug.push(`${provider}: no-audio`); continue; }
      return {
        url: pick.url, mimeType: String(pick.type).split(';')[0] || 'audio/mp4',
        bitrate: Number(pick.bitrate) || null, provider,
        expiresAt: Date.now() + 30 * 60 * 1000,
        durationSeconds: Number(r?.lengthSeconds) || null,
        title: r?.title || null, artist: r?.author || null,
        artworkUrl: hiRes(r?.authorThumbnails?.slice(-1)[0]?.url || r?.videoThumbnails?.[0]?.url || ''),
      };
    } catch (e: any) {
      debug.push(`${provider}: ${e.message}`);
      markFailed(provider);
    }
  }
  return null;
}

/* ── Provider 4: JioSaavn direct + DES decryption ─────── */

/** DES-ECB decrypt of saavn's encrypted_media_url (key 38346591). */
function decryptSaavnUrl(encrypted: string): string {
  try {
    const decipher = createDecipheriv('des-ecb', Buffer.from('38346591'), Buffer.alloc(0));
    const dec = Buffer.concat([decipher.update(Buffer.from(encrypted, 'base64')), decipher.final()]);
    return dec.toString('utf8');
  } catch {
    return '';
  }
}

function saavnDownloadUrl(qualityList: any[], maxKbps = 320): string {
  // prefer highest available ≤ maxKbps
  const ladder = Array.isArray(qualityList) ? qualityList : [];
  const byK = (k: number) => ladder.find((d: any) => j(d?.quality) === `${k}kbps`);
  const pick = byK(320) || byK(160) || byK(96) || byK(48) || byK(12) || ladder[ladder.length - 1];
  return j(pick?.link);
}

function stripTitleTags(title: string): string {
  return title
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/\b(official|video|audio|lyrics?|lyric|hd|4k|mv|visualizer?|remaster(?:ed)?|version|audio)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function resolveViaSaavn(title: string, artist: string, debug: any[]): Promise<any> {
  const cleanTitle = stripTitleTags(title);
  if (!cleanTitle) return null;
  const primaryArtist = (artist || '').split(/[,;&]/)[0].trim().replace(/\s*-\s*Topic$/i, '');
  const query = primaryArtist ? `${cleanTitle} ${primaryArtist}` : cleanTitle;
  try {
    const r = await fetchJson(
      `https://www.jiosaavn.com/api.php?__call=search.getResults&q=${encodeURIComponent(query)}&_marker=0&api_version=4&ctx=web6dot0&n=8`,
      { headers: { 'User-Agent': UA_FIREFOX, Referer: 'https://www.jiosaavn.com/', Accept: 'application/json' } },
      10000,
    );
    const results = Array.isArray(r?.results) ? r.results : [];
    if (!results.length) { debug.push('saavn: 0-results'); return null; }

    const want = cleanTitle.toLowerCase();
    const scored = results.map((s: any) => {
      const name = j(s?.name || '').toLowerCase();
      const artistText = j(s?.more_info?.artistMap?.primary_artists?.[0]?.name || '').toLowerCase();
      let score = 0;
      if (name === want) score += 100;
      else if (name.includes(want) || want.includes(name)) score += 50;
      if (primaryArtist && artistText.includes(primaryArtist.toLowerCase())) score += 40;
      return { s, score };
    }).sort((a: any, b: any) => b.score - a.score);

    for (const { s, score } of scored.slice(0, 4)) {
      const enc = j(s?.more_info?.encrypted_media_url);
      if (!enc) continue;
      const url96 = decryptSaavnUrl(enc);
      if (!url96.startsWith('http')) { debug.push(`saavn: decrypt-fail (score ${score})`); continue; }
      const url = url96.replace('_96.mp4', '_320.mp4');
      return {
        url, mimeType: 'audio/mp4', bitrate: 320000, provider: 'saavn-direct',
        expiresAt: Date.now() + 6 * 60 * 60 * 1000,
        durationSeconds: Math.round(Number(s?.more_info?.duration) || 0) || null,
        title: j(s.name), artist: j(s?.more_info?.artistMap?.primary_artists?.[0]?.name || ''),
        artworkUrl: hiRes(j(s?.image || '').replace(/50x50/g, '500x500')),
        matchScore: score,
      };
    }
    debug.push('saavn: no-decryptable-results');
  } catch (e: any) {
    debug.push('saavn: ' + e.message);
  }
  return null;
}

/* ── Chain + handler ─────────────────────────────────── */

async function resolveStream(videoId: string, title: string, artist: string, avoid: string, refresh: boolean, debug: string[]): Promise<any> {
  const it = await resolveViaInnerTube(videoId, debug);
  if (it) return it;
  const p = await resolveViaPiped(videoId, avoid, debug);
  if (p) return p;
  const iv = await resolveViaInvidious(videoId, avoid, debug);
  if (iv) return iv;
  if (title) {
    const sv = await resolveViaSaavn(title, artist, debug);
    if (sv) return sv;
  }
  throw new Error('all providers failed');
}

export default async function handler(req: any, res: any) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'no-store');

  const videoId = String(req?.query?.videoId ?? '');
  const title = String(req?.query?.title ?? '');
  const artist = String(req?.query?.artist ?? '');
  const refresh = req?.query?.refresh === '1';
  const avoid = String(req?.query?.avoid ?? '');
  const debugMode = req?.query?.debug === '1';

  if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) {
    res.status(400).json({ error: 'bad videoId' });
    return;
  }

  const debug: string[] = [];
  const key = `${videoId}|${refresh ? 'r' : ''}|${avoid}`;

  if (!refresh && !avoid) {
    const hit = streamCache.get(videoId);
    if (hit && Date.now() - hit.at < STREAM_TTL_MS) {
      streamCache.delete(videoId);
      streamCache.set(videoId, hit);
      res.status(200).json({ ...hit.res, cached: true });
      return;
    }
  }

  let pending = activeRequests.get(key);
  if (!pending) {
    pending = resolveStream(videoId, title, artist, avoid, refresh, debug);
    activeRequests.set(key, pending);
  }

  try {
    const out = await pending;
    streamCache.delete(videoId);
    if (streamCache.size >= MAX_CACHE_ENTRIES) {
      streamCache.delete(streamCache.keys().next().value);
    }
    streamCache.set(videoId, { res: out, at: Date.now() });
    res.status(200).json(out);
  } catch (e: any) {
    res.status(502).json({ error: 'resolve failed', detail: String(e?.message ?? e), providers: debug });
  } finally {
    activeRequests.delete(key);
  }

  // Debug mode: after the main attempt, probe every provider for diagnostics.
  if (debugMode) {
    // (main chain already recorded into debug; report)
    try {
      const probes = await (async () => {
        const d2: string[] = [];
        await resolveViaSaavn('Blinding Lights', 'The Weeknd', d2);
        return d2;
      })();
      debug.push('probe-saavn-direct:', ...probes);
    } catch {}
    const body = debug.join('\n');
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.status(502).end(`${body}\n--- debug end ---`);
  }
}
