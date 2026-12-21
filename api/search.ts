/**
 * Aelokia web — InnerTube YouTube Music search proxy.
 *
 * Direct port of the Android app's InnerTubeMusicApi.searchSongs():
 *  - WEB_REMIX client context + songs-only search filter
 *  - config bootstrap via /youtubei/v1/visitor_id (fallback key/version)
 *  - "original first" ranking: official YT Music catalogue artwork (+2), album (+1)
 *  - LRU result cache, 80 entries (SearchRepository.searchCache port)
 *
 * Runs server-side because the browser cannot call music.youtube.com
 * directly (CORS). GET /api/search?q=<query>&limit=<n>
 */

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

type WebConfig = { apiKey: string; clientVersion: string; visitorData: string | null };

let webConfig: WebConfig | null = null;
let configAt = 0;

// LRU cache: Map preserves insertion order; re-set refreshes recency.
const searchCache = new Map<string, any[]>();

const TIME_RE = /^\d{1,3}(:\d{2})+$/;
const PLAYS_RE = /^[\d.,]+\s*[KMB]?\s*(plays|views|listeners)$/i;

// ---------- deep-walk helpers (Aelokia's collectObjects approach) ----------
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

// Upgrade artwork to a high-res variant (highResolutionArtwork port).
function hiRes(url: string): string {
  return url
    .replace(/=s\d+(-c)?$/, '=s544$1')
    .replace(/=w\d+-h\d+(-c)?$/, '=w544-h544$1')
    .replace(/\/w\d+-h\d+\//, '/w544-h544/');
}

// ---------- config bootstrap ----------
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
    const j: any = await r.json().catch(() => null);
    const v = j?.responseContext?.visitorData;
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

// ---------- search ----------
async function innerTubeSearch(query: string, unfiltered = false): Promise<any[]> {
  const cfg = await getWebConfig();
  const client: any = {
    clientName: 'WEB_REMIX',
    clientVersion: cfg.clientVersion,
    hl: 'en',
    gl: 'US',
  };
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
        'X-Origin': 'https://music.youtube.com',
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

    // YT Music packs the sub-line into one column as
    // "Artist • Album • 3:22", and adds "3.7B plays" as another column.
    // Split it back into clean artist / album / duration.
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
      if (PLAYS_RE.test(text)) return; // play-count noise column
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

    // Largest available thumbnail.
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

    // ---- "original first" score: exactly Aelokia's sort key ----
    // Official YT Music catalogue tracks host artwork on googleusercontent/
    // ggpht (not ytimg), and carry an album column. Covers/live uploads don't.
    const isYtMusicThumb =
      /(googleusercontent\.com|ggpht\.com)/.test(artworkUrl) && !artworkUrl.includes('ytimg.com');
    const officialScore = (isYtMusicThumb ? 2 : 0) + (album ? 1 : 0);

    seen.add(videoId);
    tracks.push({
      videoId,
      title,
      artist,
      album,
      artworkUrl,
      durationSeconds: toSeconds(durationText),
      officialScore,
    });
  }
  return tracks;
}

// ---------- handler ----------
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

  try {
    let tracks = await innerTubeSearch(q);
    if (!tracks.length) tracks = await innerTubeSearch(q, true); // unfiltered fallback (Android port)

    // Stable sort: originals first, YT relevance order preserved within tiers.
    tracks.sort((a, b) => (b.officialScore ?? 0) - (a.officialScore ?? 0));

    if (tracks.length) {
      searchCache.set(cacheKey, tracks);
      if (searchCache.size > MAX_CACHE_ENTRIES) {
        searchCache.delete(searchCache.keys().next().value);
      }
    }
    res.status(200).json({ tracks: tracks.slice(0, limit) });
  } catch (e: any) {
    res.status(502).json({ tracks: [], error: 'search failed', detail: String(e?.message ?? e) });
  }
}
