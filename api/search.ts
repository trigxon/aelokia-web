/**
 * Aelokia web — unified any-song search.
 *
 * Two parallel tiers (Android engineering, web-adapted):
 *  A. JioSaavn catalogue — the real, licensed recordings. Search results
 *     carry DIRECT 320 kbps AAC CDN URLs (DES-decrypted server-side), so
 *     playback starts with zero resolver round-trip (true lagless start).
 *     Works from datacenter IPs where InnerTube /player is blocked.
 *  B. InnerTube YouTube Music search (WEB_REMIX + songs filter) — coverage
 *     for anything saavn's catalogue lacks, ranked "original first"
 *     (official artwork host +2, album +1) exactly like the Android app.
 *
 * GET /api/search?q=<query>&limit=<n>
 */

import CryptoJS from 'crypto-js';

const SAAVN_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';
const UA_FIREFOX =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0';
const FALLBACK_KEY = 'AIzaSyC9XL3ZjWddXya6X74dJoCTL-WEYFDNX30';
const FALLBACK_VERSION = '1.20260707.12.00';
const CONSENT_COOKIE =
  'CONSENT=YES+cb.20210328-17-p0.en+FX+100; SOCS=CAISEwgDEgk0ODE3Nzk3MjQaAmVuIAEaBgiA_LyaBg';
const SONGS_FILTER = 'EgWKAQIIAWoKEAkQBRAKEAMQBA==';
const SEARCH_TIMEOUT_MS = 10_000;
const CONFIG_TTL_MS = 30 * 60 * 1000;
const MAX_CACHE_ENTRIES = 80;

const j = (s: any) => String(s ?? '');

/* ─── JioSaavn direct catalogue (tier A) ──────────────────── */

const DES_KEY = CryptoJS.enc.Utf8.parse('38346591');

function decryptSaavnUrl(encrypted: string): string {
  try {
    const dec = CryptoJS.DES.decrypt(
      { ciphertext: CryptoJS.enc.Base64.parse(encrypted) } as any,
      DES_KEY,
      { mode: CryptoJS.mode.ECB, padding: CryptoJS.pad.Pkcs7 } as any,
    );
    return CryptoJS.enc.Utf8.stringify(dec).trim();
  } catch {
    return '';
  }
}

function saavnStreamUrl(song: any): string {
  const enc = j(song?.more_info?.encrypted_media_url);
  if (!enc) return '';
  const base = decryptSaavnUrl(enc);
  if (!/^https?:/.test(base)) return '';
  return j(song?.more_info?.['320kbps']) === 'true' ? base.replace('_96.mp4', '_320.mp4') : base;
}

async function saavnSearch(query: string, n = 12): Promise<any[]> {
  const url =
    `https://www.jiosaavn.com/api.php?__call=search.getResults&_format=json&_marker=0` +
    `&api_version=4&ctx=android&q=${encodeURIComponent(query)}&p=1&n=${n}`;
  const r = await fetch(url, {
    headers: { 'User-Agent': SAAVN_UA, Accept: 'application/json' },
    signal: AbortSignal.timeout(9_000),
  });
  if (!r.ok) throw new Error(`saavn HTTP ${r.status}`);
  const body = await r.json();
  return Array.isArray(body?.results) ? body.results : [];
}

function mapSaavnTrack(s: any, queryLower: string) {
  const primary = s?.more_info?.artistMap?.primary_artists ?? [];
  const artist = primary.map((a: any) => j(a?.name)).filter(Boolean).join(', ');
  const title = j(s?.title);
  const playCount = Number(s?.play_count) || 0;
  const has320 = j(s?.more_info?.['320kbps']) === 'true';

  // Catalogue originals ranked by exact-title match then popularity (plays).
  const titleL = title.toLowerCase();
  const score =
    (titleL === queryLower ? 60 : 0) +
    Math.min(30, Math.log10(Math.max(playCount, 1)) * 7.5); // 1M plays ≈ 22.5

  return {
    source: 'saavn',
    saavnId: j(s?.id),
    videoId: null,
    title,
    artist,
    album: j(s?.more_info?.album),
    artworkUrl: j(s?.image).replace(/150x150/g, '500x500').replace(/^http:\/\//, 'https://'),
    durationSeconds: Number(s?.more_info?.duration) || null,
    official: true, // licensed catalogue = the original recording
    playCount,
    streamUrl: saavnStreamUrl(s), // direct CDN URL — instant play
    bitrateKbps: has320 ? 320 : 96,
    officialScore: score,
  };
}

/* ─── InnerTube YouTube Music (tier B) ─────────────────────── */

type WebConfig = { apiKey: string; clientVersion: string; visitorData: string | null };
let webConfig: WebConfig | null = null;
let configAt = 0;

async function bootstrapVisitorData(apiKey: string, clientVersion: string): Promise<string | null> {
  try {
    const r = await fetch(
      `https://music.youtube.com/youtubei/v1/visitor_id?key=${apiKey}&prettyPrint=false`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': UA_FIREFOX,
          Origin: 'https://music.youtube.com',
          Referer: 'https://music.youtube.com/',
          Cookie: CONSENT_COOKIE,
        },
        body: JSON.stringify({
          context: { client: { clientName: 'WEB_REMIX', clientVersion, hl: 'en', gl: 'US' } },
        }),
        signal: AbortSignal.timeout(6_000),
      },
    );
    const body: any = await r.json().catch(() => null);
    const v = body?.responseContext?.visitorData;
    if (typeof v === 'string' && v.length >= 15 && /^[A-Za-z0-9+/=-_%~]+$/.test(v)) return v;
  } catch {
    /* fall through */
  }
  return null;
}

async function getWebConfig(): Promise<WebConfig> {
  if (webConfig && webConfig.visitorData && Date.now() - configAt < CONFIG_TTL_MS) return webConfig;
  if (!webConfig) webConfig = { apiKey: FALLBACK_KEY, clientVersion: FALLBACK_VERSION, visitorData: null };
  if (!webConfig.visitorData || Date.now() - configAt >= CONFIG_TTL_MS) {
    const v = await bootstrapVisitorData(webConfig.apiKey, webConfig.clientVersion);
    if (v) webConfig.visitorData = v;
    configAt = Date.now();
  }
  return webConfig;
}

async function innerTubeSearch(query: string, unfiltered = false): Promise<any[]> {
  const cfg = await getWebConfig();
  const client: any = { clientName: 'WEB_REMIX', clientVersion: cfg.clientVersion, hl: 'en', gl: 'US' };
  if (cfg.visitorData) client.visitorData = cfg.visitorData;
  const body: any = { context: { client }, query };
  if (!unfiltered) body.params = SONGS_FILTER;

  const r = await fetch(
    `https://music.youtube.com/youtubei/v1/search?key=${cfg.apiKey}&prettyPrint=false`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': UA_FIREFOX,
        Origin: 'https://music.youtube.com',
        Referer: 'https://music.youtube.com/',
        Cookie: CONSENT_COOKIE,
        'X-YouTube-Client-Name': '67',
        'X-YouTube-Client-Version': cfg.clientVersion,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
    },
  );
  if (!r.ok) throw new Error(`search HTTP ${r.status}`);
  return parseSongRenderers(await r.json());
}

function collectObjects(node: any, key: string, out: any[] = []): any[] {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const n of node) collectObjects(n, key, out);
    return out;
  }
  for (const [k, v] of Object.entries(node)) {
    if (k === key) out.push(v);
    collectObjects(v, key, out);
  }
  return out;
}

function runsToText(text: any): string {
  if (!text) return '';
  if (typeof text === 'string') return text;
  if (Array.isArray(text)) return text.map(runsToText).join('');
  const runs = text.runs;
  if (Array.isArray(runs)) return runs.map((r: any) => r?.text ?? '').join('');
  if (typeof text.simpleText === 'string') return text.simpleText;
  return '';
}

const TIME_RE = /^\d{1,3}(:\d{2})+$/;
const PLAYS_RE = /^[\d.,]+\s*[KMB]?\s*(plays|views|listeners)$/i;

function toSeconds(text: string): number | null {
  if (!TIME_RE.test(text)) return null;
  return text.split(':').reduce((acc, part) => acc * 60 + Number(part), 0);
}

function findWatchVideoId(node: any): string | null {
  const eps = collectObjects(node, 'watchEndpoint');
  for (const ep of eps) {
    if (typeof ep?.videoId === 'string' && ep.videoId.length === 11) return ep.videoId;
  }
  return null;
}

function hiRes(url: string): string {
  return url.replace(/=s\d+(-c)?$/, '=s544$1').replace(/\/w\d+-h\d+\//, '/w544-h544/');
}

function parseSongRenderers(root: any): any[] {
  const items = collectObjects(root, 'musicResponsiveListItemRenderer');
  const tracks: any[] = [];
  const seen = new Set<string>();

  for (const item of items) {
    const videoId = item?.playlistItemData?.videoId ?? findWatchVideoId(item);
    if (!videoId || videoId.length !== 11 || seen.has(videoId)) continue;

    const cols = (item?.flexColumns ?? []).map((c: any) =>
      runsToText(c?.musicResponsiveListItemFlexColumnRenderer?.text).trim(),
    );
    const title = cols[0] ?? '';
    if (!title) continue;

    let artist = '';
    let album = '';
    let durationText = '';

    const consume = (raw: string) => {
      const text = (raw ?? '').trim();
      if (!text) return;
      if (TIME_RE.test(text)) {
        if (!durationText) durationText = text;
        return;
      }
      if (PLAYS_RE.test(text)) return;
      const parts = text.split('•').map((p: string) => p.trim()).filter(Boolean);
      for (const part of parts) {
        if (TIME_RE.test(part)) {
          if (!durationText) durationText = part;
        } else if (!PLAYS_RE.test(part)) {
          if (!artist) artist = part;
          else if (!album) album = part;
        }
      }
    };
    for (let i = 1; i < cols.length; i++) consume(cols[i]);

    const thumbArrays = collectObjects(item, 'thumbnails').flat();
    let artworkUrl = '';
    let widest = 0;
    for (const t of thumbArrays) {
      const u = t?.url;
      const w = Number(t?.width ?? 0);
      if (u && w >= widest) {
        widest = w;
        artworkUrl = u;
      }
    }
    if (artworkUrl) artworkUrl = hiRes(artworkUrl);

    const isYtMusicThumb =
      /(googleusercontent\.com|ggpht\.com)/.test(artworkUrl) && !artworkUrl.includes('ytimg.com');
    const officialScore = (isYtMusicThumb ? 2 : 0) + (album ? 1 : 0);

    seen.add(videoId);
    tracks.push({
      source: 'youtube',
      videoId,
      saavnId: null,
      title,
      artist,
      album,
      artworkUrl,
      durationSeconds: toSeconds(durationText),
      official: officialScore === 3,
      streamUrl: null,
      officialScore,
    });
  }
  return tracks;
}

/* ─── merge + handler ────────────────────────────────────── */

function normKey(title: string, artist: string): string {
  const firstArtist = (artist || '').split(/[,;&]/)[0].trim().toLowerCase();
  return `${title.trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ')}|${firstArtist.replace(/\s*-\s*topic$/i, '')}`;
}

const searchCache = new Map<string, any[]>();

export default async function handler(req: any, res: any) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'public, max-age=120');

  const q = String(req?.query?.q ?? '').trim();
  if (!q) {
    res.status(400).json({ tracks: [], error: 'missing q' });
    return;
  }
  const limit = Math.min(Number.parseInt(String(req.query?.limit ?? '30'), 10) || 30, 50);
  const cacheKey = q.toLowerCase();

  const hit = searchCache.get(cacheKey);
  if (hit) {
    searchCache.delete(cacheKey);
    searchCache.set(cacheKey, hit);
    res.status(200).json({ tracks: hit.slice(0, limit), cached: true });
    return;
  }

  const queryLower = q.toLowerCase();

  // Two tiers in parallel: saavn catalogue + InnerTube YouTube Music.
  const [saavnTier, ytTier] = await Promise.allSettled([
    saavnSearch(q, 14),
    (async () => {
      let tracks = await innerTubeSearch(q);
      if (!tracks.length) tracks = await innerTubeSearch(q, true);
      return tracks;
    })(),
  ]);

  const saavnTracks = (saavnTier.status === 'fulfilled' ? saavnTier.value : [])
    .map((s: any) => mapSaavnTrack(s, queryLower))
    .filter((t: any) => t.title && t.saavnId)
    .sort((a: any, b: any) => b.officialScore - a.officialScore);

  const ytTracks = ((ytTier.status === 'fulfilled' ? ytTier.value : []) as any[])
    .sort((a: any, b: any) => (b.officialScore ?? 0) - (a.officialScore ?? 0));

  // Merge: saavn originals first, then YouTube coverage; dedupe same song.
  const seenKeys = new Set<string>();
  const merged: any[] = [];
  for (const t of [...saavnTracks, ...ytTracks]) {
    const key = normKey(t.title, t.artist);
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    merged.push(t);
  }

  if (merged.length) {
    searchCache.set(cacheKey, merged);
    if (searchCache.size > MAX_CACHE_ENTRIES) {
      searchCache.delete(searchCache.keys().next().value);
    }
  }

  res.status(200).json({
    tracks: merged.slice(0, limit),
    tiers: { saavn: saavnTracks.length, youtube: ytTracks.length },
  });
}
