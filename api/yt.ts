/**
 * api/yt.ts — AELOKIA's YouTube/InnerTube engine proxy.
 *
 * This is LastWave-Native's music engine (com/lastwave/app/data/music/*)
 * ported to a serverless function, powering the web app:
 *
 *   - SEARCH   : InnerTube WEB_REMIX search against the full YouTube Music
 *                catalog — every song in the world, typo-tolerant ("beliver"
 *                → "Believer"), in any language, with song/artist/album/
 *                playlist filters. Verified working from datacenter IPs.
 *   - SUGGEST  : Google's own YouTube autocomplete (typo corrections included).
 *   - PLAYER   : stream resolution racing InnerTube clients in order
 *                (VISIONOS token-free fast path first, then IOS / ANDROID /
 *                WEB_REMIX+poToken / ANDROID_VR), each with an 8s timeout,
 *                then Piped instances as a final fallback resolver. The top
 *                candidate is Range-probed (16 KiB) before it is returned,
 *                and the probe also reports whether the media URL is CORS
 *                playable directly in the browser (ACAO header).
 *   - PLAYLIST : playlist browse so search-found playlists open.
 *
 * Successful resolutions are cached in the warm function instance (3 h, the
 * URLs themselves expire in ~6 h) so the second listener pays ~0 ms, and
 * `Cache-Control: s-maxage` lets the Vercel edge cache GET responses.
 */
import type { Req, Res } from './_types';

/* ─── constants (from LastWave-Native's InnerTubeMusicApi) ─────────────── */

const MUSIC_API = 'https://music.youtube.com/youtubei/v1';
const YOUTUBE_API = 'https://www.youtube.com/youtubei/v1';
const WEB_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0';
const WEB_KEY = 'AIzaSyC9XL3ZjWddXya6X74dJoCTL-WEYFDNX30';
const WEB_V = '1.20260707.12.00';
const CONSENT = 'CONSENT=YES+cb.20210328-17-p0.en+FX+100; SOCS=CAISEwgDEgk0ODE3Nzk3MjQaAmVuIAEaBgiA_LyaBg';

/** Search filter params (Native: InnerTubeMusicApi filter values). */
const FILTERS: Record<string, string> = {
  songs: 'EgWKAQIIAWoKEAkQBRAKEAMQBA==',
  videos: 'EgWKAQIQAWoKEAkQBRAKEAMQBA==',
  artists: 'EgWKAQIgAWoKEAkQBRAKEAMQBA==',
  albums: 'EgWKAQIYAWoKEAkQBRAKEAMQBA==',
  playlists: 'Eg-KAQwIABAAGAAgACgB',
};

const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;

/** Player clients raced in order (Native: PLAYER_CLIENTS table). */
interface PlayerClientConfig {
  name: string;
  api: string;
  key: string;
  ua: string;
  origin: string;
  ctx: Record<string, unknown>;
  poToken?: boolean;
}
const PLAYER_CLIENTS: PlayerClientConfig[] = [
  {
    name: 'VISIONOS', api: MUSIC_API, key: 'AIzaSyB-63vPrdThhKuerbB2N_l7Kwwcxj6yUAc',
    ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_6) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
    origin: 'https://music.youtube.com',
    ctx: { clientName: 'VISIONOS', clientVersion: '0.1', osName: 'VISION_OS', osVersion: '1.3', deviceMake: 'Apple', deviceModel: 'RealityDevice14,1', platform: 'MOBILE' },
  },
  {
    name: 'IOS', api: YOUTUBE_API, key: 'AIzaSyB-63vPrdThhKuerbB2N_l7Kwwcxj6yUAc',
    ua: 'com.google.ios.youtube/21.26.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)',
    origin: 'https://www.youtube.com',
    ctx: { clientName: 'IOS', clientVersion: '21.26.4', osName: 'iPhone', osVersion: '18.3.2.22D82', deviceMake: 'Apple', deviceModel: 'iPhone16,2' },
  },
  {
    name: 'ANDROID', api: YOUTUBE_API, key: 'AIzaSyA8eiZmM1FaDVjRy-df2KTyQ_vz_yYM39w',
    ua: 'com.google.android.youtube/21.26.4 (Linux; U; Android 13) gzip',
    origin: 'https://www.youtube.com',
    ctx: { clientName: 'ANDROID', clientVersion: '21.26.4', osName: 'Android', osVersion: '13', androidSdkVersion: 34 },
  },
  {
    name: 'WEB_REMIX', api: MUSIC_API, key: WEB_KEY, ua: WEB_UA, origin: 'https://music.youtube.com',
    ctx: { clientName: 'WEB_REMIX', clientVersion: WEB_V },
    poToken: true,
  },
  {
    name: 'ANDROID_VR', api: YOUTUBE_API, key: 'AIzaSyD-p045F_WzU-vA_YgX20SCx4KAo',
    ua: 'com.google.android.apps.youtube.vr.oculus/1.65.10 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip',
    origin: 'https://www.youtube.com',
    ctx: { clientName: 'ANDROID_VR', clientVersion: '1.65.10', osName: 'Android', osVersion: '12L', deviceMake: 'Oculus', deviceModel: 'Quest 3', androidSdkVersion: 32 },
  },
];

/** Piped instances used as the last resolver of the player ladder.
 * private.coffee first — the only one verified resolving from datacenter IPs. */
const PIPED_INSTANCES = ['https://api.piped.private.coffee', 'https://pipedapi.kavin.rocks', 'https://pipedapi.adminforge.de', 'https://pipedapi.reallyaweso.me'];

/* ─── response helpers ────────────────────────────────────────────────── */

function send(res: Res, status: number, data: unknown, cacheSeconds = 0): void {
  res.status(status);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', cacheSeconds > 0 ? `public, s-maxage=${cacheSeconds}, stale-while-revalidate=${Math.max(60, cacheSeconds)}` : 'no-store');
  res.end(typeof data === 'string' ? data : JSON.stringify(data));
}

type UrlReq = Req & { url?: string };
type UrlRes = Res & { write?: (chunk: unknown) => boolean };

function queryParams(req: UrlReq): URLSearchParams {
  const url = (req as UrlReq).url ?? '';
  const qs = url.includes('?') ? url.slice(url.indexOf('?') + 1) : '';
  const params = new URLSearchParams(qs);
  if (req.body && typeof req.body === 'object') {
    for (const [k, v] of Object.entries(req.body as Record<string, unknown>)) {
      if (typeof v === 'string' || typeof v === 'number') params.set(k, String(v));
    }
  }
  return params;
}

async function postJson(url: string, body: unknown, headers: Record<string, string>, timeoutMs: number): Promise<Record<string, unknown> | null> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: ctl.signal });
    if (!r.ok) return null;
    return (await r.json().catch(() => null)) as Record<string, unknown> | null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function innerHeaders(ua: string, origin: string, extra: Record<string, string> = {}): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    'User-Agent': ua,
    Origin: origin,
    'X-Origin': origin,
    Referer: `${origin}/`,
    'X-Goog-Api-Format-Version': '1',
    'Accept-Language': 'en-US,en;q=0.9',
    Cookie: CONSENT,
    ...extra,
  };
}

/* ─── caches (per warm instance) ───────────────────────────────────────── */

let visitorDataCache = { value: '', at: 0 };
let poTokenCache = { token: '', visitor: '', at: 0 };
const searchCache = new Map<string, { at: number; rows: unknown[] }>();
const streamCache = new Map<string, { at: number; candidates: YtCandidate[] }>();
const MAX_CACHE_ENTRIES = 96;

function cacheGet<T>(map: Map<string, { at: number; rows: T }>, key: string, ttl: number): T | null {
  const hit = map.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.rows;
  return null;
}

function cacheSet<T>(map: Map<string, { at: number; rows: T }>, key: string, rows: T): void {
  map.delete(key);
  if (map.size >= MAX_CACHE_ENTRIES) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, { at: Date.now(), rows });
}

/* ─── visitorData + po_token (BotGuard) ─────────────────────────────────── */

async function ensureVisitorData(): Promise<string> {
  if (visitorDataCache.value && Date.now() - visitorDataCache.at < 24 * 3600 * 1000) return visitorDataCache.value;
  const j = await postJson(
    `${MUSIC_API}/visitor_id?key=${WEB_KEY}&prettyPrint=false`,
    { context: { client: { clientName: 'WEB_REMIX', clientVersion: WEB_V, hl: 'en', gl: 'US' } } },
    innerHeaders(WEB_UA, 'https://music.youtube.com'),
    6000,
  );
  const v = (j?.responseContext as Record<string, unknown> | undefined)?.visitorData;
  if (typeof v === 'string' && v.length >= 15) {
    visitorDataCache = { value: v, at: Date.now() };
    return v;
  }
  return visitorDataCache.value; // keep stale value rather than nothing
}

/**
 * Mint a WebPO token server-side with BotGuard (the exact mechanism
 * LastWave-Native runs in a headless WebView). Only invoked when the
 * token-free clients fail; the result is cached for 6 of its ~12 h TTL.
 */
async function ensurePoToken(visitorData: string): Promise<string | null> {
  if (poTokenCache.token && poTokenCache.visitor === visitorData && Date.now() - poTokenCache.at < 6 * 3600 * 1000) {
    return poTokenCache.token;
  }
  try {
    const [{ JSDOM }, { BotGuardClient, getChallenge }, { WebPoMinter }] = await Promise.all([
      import('jsdom'),
      import('bgutils-js/botguard'),
      import('bgutils-js/webpo'),
    ]);
    const REQUEST_KEY = 'O43z0dpjhgX20SCx4KAo';
    const GOOG_API_KEY = 'AIzaSyDyT5W0Jh49F30Pqqtyfdf7pDLFKLJoAnw';
    const dom = new JSDOM('<body></body>', { url: 'https://www.youtube.com/', referrer: 'https://www.youtube.com/', userAgent: WEB_UA });
    (globalThis as Record<string, unknown>).window = dom.window;
    (globalThis as Record<string, unknown>).document = dom.window.document;
    (globalThis as Record<string, unknown>).location = dom.window.location;
    const challenge = await getChallenge({ requestKey: REQUEST_KEY, fetchFunction: fetch });
    let interpreterJs = challenge.interpreterJavascript?.privateDoNotAccessOrElseSafeScriptWrappedValue;
    if (!interpreterJs) {
      const u = challenge.interpreterUrl?.privateDoNotAccessOrElseTrustedResourceUrlWrappedValue;
      if (u) interpreterJs = await fetch(u.startsWith('//') ? `https:${u}` : u).then((r) => r.text());
    }
    if (!interpreterJs) return null;
    // The interpreter attaches its VM entry point to the eval'ing realm's
    // globalThis — global-evaluate it, then bind the client to globalThis.
    (0, eval)(interpreterJs);
    const bg = await BotGuardClient.create({
      program: challenge.program,
      globalName: challenge.globalName,
      globalObject: globalThis,
      userInteractionElement: dom.window.document.body,
    });
    const webPoSignalOutput: unknown[] = [];
    const botguardResponse = await bg.snapshot({ webPoSignalOutput });
    const res = await fetch('https://jnn-pa.googleapis.com/$rpc/google.internal.waa.v1.Waa/GenerateIT', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json+protobuf', 'x-goog-api-key': GOOG_API_KEY, 'x-user-agent': 'grpc-web-javascript/0.1' },
      body: JSON.stringify([REQUEST_KEY, botguardResponse]),
    });
    const data = (await res.json().catch(() => null)) as unknown[] | null;
    if (!data || !data[0]) return null;
    const minter = await WebPoMinter.create(
      { integrityToken: data[0] as string, estimatedTtlSecs: data[1] as number, mintRefreshThreshold: data[2] as number },
      webPoSignalOutput as never,
    );
    const token = await minter.mintAsWebsafeString(visitorData);
    poTokenCache = { token, visitor: visitorData, at: Date.now() };
    return token;
  } catch {
    return null;
  }
}

/* ─── search (WEB_REMIX) ───────────────────────────────────────────────── */

interface YtRow {
  videoId: string;
  browseId: string;
  browseType: '' | 'artist' | 'album' | 'playlist';
  name: string;
  subtitle: string;
  durationSec: number;
  artworkUrl: string;
}

function parseDurationText(text: string): number {
  const m = text.match(/(?:^|\s)(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s|$)/);
  if (!m) return 0;
  return m[3] ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : Number(m[1]) * 60 + Number(m[2]);
}

/**
 * Deep-walk an InnerTube search response collecting musicResponsiveListItemRenderer
 * rows (Native: parseSongRenderers). Bounded to keep walks cheap.
 */
function extractRows(json: unknown, limit = 60): YtRow[] {
  const out: YtRow[] = [];
  const seen = new Set<string>();
  let budget = 20000;
  const walk = (node: unknown): void => {
    if (!node || typeof node !== 'object' || out.length >= limit || budget-- <= 0) return;
    const obj = node as Record<string, Record<string, unknown>>;
    const item = obj.musicResponsiveListItemRenderer;
    if (item) {
      const flex = (item.flexColumns as unknown[] | undefined) ?? [];
      const col0 = (flex[0] as { musicResponsiveListItemFlexColumnRenderer?: { text?: { runs?: Array<{ text?: string; navigationEndpoint?: { watchEndpoint?: { videoId?: string }; browseEndpoint?: { browseId?: string } } }> } } } | undefined)?.musicResponsiveListItemFlexColumnRenderer;
      const runs = col0?.text?.runs ?? [];
      const name = runs.map((r) => r.text ?? '').join('');
      let videoId = '';
      let browseId = '';
      let browseType: YtRow['browseType'] = '';
      for (const r of runs) {
        const watch = r.navigationEndpoint?.watchEndpoint?.videoId;
        if (watch) videoId = watch;
        const browse = r.navigationEndpoint?.browseEndpoint?.browseId;
        if (browse && !browseId) browseId = browse;
      }
      // Artist/playlist rows carry their browseId at the item level, not in runs.
      if (!browseId) {
        const itemNav = (item as { navigationEndpoint?: { browseEndpoint?: { browseId?: string }; watchEndpoint?: { videoId?: string } } }).navigationEndpoint;
        if (itemNav?.browseEndpoint?.browseId) browseId = itemNav.browseEndpoint.browseId;
        if (itemNav?.watchEndpoint?.videoId && !videoId) videoId = itemNav.watchEndpoint.videoId;
      }
      if (!videoId && !browseId) {
        const overlay = (item.overlay as { musicItemThumbnailOverlayRenderer?: { content?: { musicPlayButtonRenderer?: { playNavigationEndpoint?: { watchEndpoint?: { videoId?: string } } } } } } | undefined);
        videoId = overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchEndpoint?.videoId ?? '';
      }
      const subtitleParts: string[] = [];
      for (const col of flex.slice(1)) {
        const c = (col as { musicResponsiveListItemFlexColumnRenderer?: { text?: { runs?: Array<{ text?: string }> } } })?.musicResponsiveListItemFlexColumnRenderer;
        if (c?.text?.runs) subtitleParts.push(c.text.runs.map((r) => r.text ?? '').join(''));
      }
      const subtitle = subtitleParts.join(' • ');
      const thumbs = (item.thumbnail as { musicThumbnailRenderer?: { thumbnail?: { thumbnails?: Array<{ url?: string }> } } } | undefined)?.musicThumbnailRenderer?.thumbnail?.thumbnails;
      let artworkUrl = thumbs?.[thumbs.length - 1]?.url ?? '';
      if (artworkUrl.startsWith('//')) artworkUrl = `https:${artworkUrl}`;
      if (browseId.startsWith('UC')) browseType = 'artist';
      else if (/^MP(R|b|m|RE|l)/.test(browseId)) browseType = 'album';
      else if (browseId.startsWith('VL') || browseId.startsWith('RD')) browseType = 'playlist';
      const key = videoId || browseId || name;
      if (key && !seen.has(key)) {
        seen.add(key);
        out.push({ videoId, browseId, browseType, name, subtitle, durationSec: parseDurationText(subtitle), artworkUrl });
      }
      return;
    }
    for (const v of Object.values(node as Record<string, unknown>)) walk(v);
  };
  walk(json);
  return out;
}

async function ytSearch(action: 'songs' | 'artists' | 'albums' | 'playlists', q: string, limit: number, hl: string, gl: string): Promise<unknown[]> {
  const key = `${action}:${q.toLowerCase()}:${hl}:${gl}`;
  const cached = cacheGet(searchCache, key, 10 * 60 * 1000);
  if (cached) return cached;
  const visitor = await ensureVisitorData();
  const body = {
    context: { client: { clientName: 'WEB_REMIX', clientVersion: WEB_V, hl, gl, ...(visitor ? { visitorData: visitor } : {}) } },
    query: q,
    params: FILTERS[action],
  };
  const headers = innerHeaders(WEB_UA, 'https://music.youtube.com', {
    'X-YouTube-Client-Name': '67',
    'X-YouTube-Client-Version': WEB_V,
    ...(visitor ? { 'X-Goog-Visitor-Id': visitor } : {}),
  });
  // First attempt with the requested locale; one retry with en/US if empty.
  let j = await postJson(`${MUSIC_API}/search?key=${WEB_KEY}&prettyPrint=false`, body, headers, 10000);
  let rows = j ? extractRows(j, Math.max(limit * 2, 30)) : [];
  if (!rows.length) {
    const fallbackBody = { ...body, context: { client: { clientName: 'WEB_REMIX', clientVersion: WEB_V, hl: 'en', gl: 'US', ...(visitor ? { visitorData: visitor } : {}) } } };
    j = await postJson(`${MUSIC_API}/search?key=${WEB_KEY}&prettyPrint=false`, fallbackBody, headers, 10000);
    rows = j ? extractRows(j, Math.max(limit * 2, 30)) : [];
  }
  let out: unknown[] = [];
  if (action === 'songs') {
    out = rows.filter((r) => r.videoId).slice(0, limit).map((r) => {
      let sub = r.subtitle.split(' • ').map((s) => s.trim()).filter(Boolean);
      const duration = sub.find((s) => /^\d{1,2}:\d{2}/.test(s)) ?? '';
      // YT Music subtitle: "Song • Artist • Album • 3:32" — the leading type
      // token must never leak into the artist field (it produced rows like
      // "Song · Imagine Dragons • Evolve" and duplicated type labels).
      const TYPE_WORDS = new Set(['song', 'video', 'single', 'album', 'ep', 'ep']);
      while (sub.length && TYPE_WORDS.has(sub[0].toLowerCase())) sub.shift();
      let artist = sub[0] ?? '';
      let album = '';
      if (duration) {
        const idx = sub.indexOf(duration);
        if (idx >= 0) {
          // subtitle (type stripped) is Artist • Album • 3:32: artist is the
          // first segment, album the segments in between — never joined
          // into one "Artist • Album" artist string.
          artist = sub[0] || artist;
          album = sub.slice(1, idx).filter((s) => s !== artist).join(' • ');
        }
      } else if (sub.length > 1) {
        album = sub.slice(1).join(' • ');
      }
      return {
        videoId: r.videoId,
        title: r.name,
        artist: artist || 'YouTube Music',
        album: album || undefined,
        artworkUrl: r.artworkUrl || undefined,
        durationSeconds: r.durationSec || parseDurationText(duration),
      };
    });
  } else if (action === 'artists') {
    out = rows.filter((r) => r.browseType === 'artist').slice(0, limit).map((r) => ({
      kind: 'artist',
      name: r.name,
      artist: r.name,
      subtitle: 'Artist',
      browseId: r.browseId,
      playlistId: '',
      artworkUrl: r.artworkUrl,
    }));
  } else if (action === 'albums') {
    out = rows.filter((r) => r.browseType === 'album').slice(0, limit).map((r) => {
      const sub = r.subtitle.split(' • ').map((s) => s.trim()).filter(Boolean);
      const artist = sub.find((s) => s !== 'Album' && !/^\d{4}$/.test(s)) ?? '';
      const year = sub.find((s) => /^\d{4}$/.test(s)) ?? '';
      return {
        kind: 'album',
        name: r.name,
        artist,
        // Top-result card renders "{typeLabel} • {subtitle}": artist+year
        // only — never the "Album ·" prefix (it duplicated the type label).
        subtitle: [artist, year].filter(Boolean).join(' · '),
        browseId: r.browseId,
        playlistId: r.browseId,
        artworkUrl: r.artworkUrl,
      };
    });
  } else {
    out = rows.filter((r) => r.browseType === 'playlist').slice(0, limit).map((r) => {
      const sub = r.subtitle.split(' • ').map((s) => s.trim()).filter(Boolean);
      return {
        id: r.browseId.replace(/^VL/, ''),
        title: r.name,
        author: sub[0] ?? 'YouTube Music',
        trackCountText: sub.find((s) => /\d/.test(s)) ?? '',
        artworkUrl: r.artworkUrl,
      };
    });
  }
  cacheSet(searchCache, key, out);
  return out;
}

/* ─── suggest (Google autocomplete) ────────────────────────────────────── */

async function ytSuggest(q: string): Promise<string[]> {
  try {
    const r = await fetch(`https://suggestqueries.google.com/complete/search?client=firefox&ds=yt&q=${encodeURIComponent(q)}`, {
      headers: { 'User-Agent': WEB_UA },
      signal: AbortSignal.timeout(5000),
    });
    if (!r.ok) return [];
    const j = (await r.json().catch(() => null)) as [string, string[]] | null;
    const list = Array.isArray(j) && Array.isArray(j[1]) ? j[1] : [];
    return list.filter((s) => typeof s === 'string' && s.trim()).slice(0, 10);
  } catch {
    return [];
  }
}

/* ─── playlist / album / artist browse ─────────────────────────────────── */

/** Normalise a browse id: albums (MP*), artists (UC*) and VL* browse directly; playlists get the VL prefix. */
function browseIdFor(id: string): string {
  if (/^(VL|MP|UC)/.test(id)) return id;
  return `VL${id}`;
}

async function ytBrowse(browseId: string): Promise<{ id: string; title: string; author: string; description: string; tracks: unknown[] } | null> {
  const visitor = await ensureVisitorData();
  const j = await postJson(
    `${MUSIC_API}/browse?key=${WEB_KEY}&prettyPrint=false`,
    { context: { client: { clientName: 'WEB_REMIX', clientVersion: WEB_V, hl: 'en', gl: 'US', ...(visitor ? { visitorData: visitor } : {}) } }, browseId: browseIdFor(browseId) },
    innerHeaders(WEB_UA, 'https://music.youtube.com'),
    10000,
  );
  if (!j) return null;
  // Walk playlistVideoRenderer + playlistPanelVideoRenderer + musicResponsiveListItemRenderer + musicTwoRowItemRenderer rows.
  const tracks: { videoId: string; title: string; artist: string; durationSeconds: number; artworkUrl: string }[] = [];
  const seen = new Set<string>();
  let budget = 30000;
  const walk = (node: unknown): void => {
    if (!node || typeof node !== 'object' || budget-- <= 0) return;
    const obj = node as Record<string, Record<string, unknown>>;
    // Artist pages lay songs/videos out as musicTwoRowItemRenderer tiles.
    const two = obj.musicTwoRowItemRenderer;
    if (two) {
      const twoTitle = (two.title as { runs?: Array<{ text?: string }> })?.runs?.map((r) => r.text ?? '').join('') ?? '';
      const twoSub = (two.subtitle as { runs?: Array<{ text?: string }> })?.runs?.map((r) => r.text ?? '').join('') ?? '';
      const nav = (two.navigationEndpoint as { watchEndpoint?: { videoId?: string } })?.watchEndpoint;
      const vid = nav?.videoId ?? (two.title as { runs?: Array<{ navigationEndpoint?: { watchEndpoint?: { videoId?: string } } }> })?.runs?.find((r) => r.navigationEndpoint?.watchEndpoint?.videoId)?.navigationEndpoint?.watchEndpoint?.videoId ?? '';
      const thumbs = ((two.thumbnailRenderer as { musicThumbnailRenderer?: { thumbnail?: { thumbnails?: Array<{ url?: string }> } } })?.musicThumbnailRenderer?.thumbnail?.thumbnails);
      let art = thumbs?.[thumbs.length - 1]?.url ?? '';
      if (art.startsWith('//')) art = `https:${art}`;
      if (vid && !seen.has(vid)) {
        seen.add(vid);
        tracks.push({ videoId: vid, title: twoTitle || 'Unknown Title', artist: twoSub.split('•')[0]?.trim() || 'YouTube Music', durationSeconds: 0, artworkUrl: art });
      }
      return;
    }
    const row = obj.playlistVideoRenderer ?? obj.playlistPanelVideoRenderer;
    if (row) {
      const videoId = (row.videoId as string) ?? '';
      const titleRuns = (row.title as { runs?: Array<{ text?: string }> })?.runs;
      const title = titleRuns?.map((r) => r.text ?? '').join('') ?? '';
      const bylineRuns = (row.shortBylineText as { runs?: Array<{ text?: string }> })?.runs ?? (row.longBylineText as { runs?: Array<{ text?: string }> })?.runs ?? [];
      const artist = bylineRuns.map((r) => r.text ?? '').join('').split('•')[0]?.trim() ?? '';
      const lengthText = (row.lengthText as { runs?: Array<{ text?: string }> })?.runs?.map((r) => r.text ?? '').join('') ?? '';
      const lengthSec = Number(row.lengthSeconds ?? 0);
      const thumbs = (row.thumbnail as { thumbnails?: Array<{ url?: string }> })?.thumbnails;
      let artworkUrl = thumbs?.[thumbs.length - 1]?.url ?? '';
      if (artworkUrl.startsWith('//')) artworkUrl = `https:${artworkUrl}`;
      if (videoId && !seen.has(videoId)) {
        seen.add(videoId);
        tracks.push({ videoId, title: title || 'Unknown Title', artist: artist || 'YouTube Music', durationSeconds: lengthSec > 0 ? lengthSec : parseDurationText(lengthText), artworkUrl });
      }
      return;
    }
    const item = obj.musicResponsiveListItemRenderer;
    if (item) {
      // Artist pages (and some playlist layouts) lay songs out as
      // musicResponsiveListItemRenderer rows; dedupe keeps them distinct.
      const flex = (item.flexColumns as unknown[] | undefined) ?? [];
      const col0Renderer = (flex[0] as { musicResponsiveListItemFlexColumnRenderer?: { text?: { runs?: Array<{ text?: string; navigationEndpoint?: { watchEndpoint?: { videoId?: string } } }> } } } | undefined)?.musicResponsiveListItemFlexColumnRenderer;
      const runs = col0Renderer?.text?.runs ?? [];
      const title = runs.map((r) => r.text ?? '').join('');
      let videoId = runs.find((r) => r.navigationEndpoint?.watchEndpoint?.videoId)?.navigationEndpoint?.watchEndpoint?.videoId ?? '';
      if (!videoId) {
        const overlay = (item.overlay as { musicItemThumbnailOverlayRenderer?: { content?: { musicPlayButtonRenderer?: { playNavigationEndpoint?: { watchEndpoint?: { videoId?: string } } } } } } | undefined);
        videoId = overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchEndpoint?.videoId ?? '';
      }
      const subtitle = flex.slice(1).map((col) => {
        const renderer = (col as { musicResponsiveListItemFlexColumnRenderer?: { text?: { runs?: Array<{ text?: string }> } } })?.musicResponsiveListItemFlexColumnRenderer;
        return renderer?.text?.runs?.map((r) => r.text ?? '').join('') ?? '';
      }).join(' • ');
      // Duration lives in the fixedColumns on playlist rows.
      let durationSec = parseDurationText(subtitle);
      for (const fc of (item.fixedColumns as unknown[] | undefined) ?? []) {
        const fr = (fc as { musicResponsiveListItemFixedColumnRenderer?: { text?: { runs?: Array<{ text?: string }> } } })?.musicResponsiveListItemFixedColumnRenderer;
        const t = fr?.text?.runs?.map((r) => r.text ?? '').join('') ?? '';
        const d = parseDurationText(t);
        if (d > 0) { durationSec = d; break; }
      }
      const thumbs = (item.thumbnail as { musicThumbnailRenderer?: { thumbnail?: { thumbnails?: Array<{ url?: string }> } } } | undefined)?.musicThumbnailRenderer?.thumbnail?.thumbnails;
      let artworkUrl = thumbs?.[thumbs.length - 1]?.url ?? '';
      if (artworkUrl.startsWith('//')) artworkUrl = `https:${artworkUrl}`;
      if (videoId && !seen.has(videoId)) {
        seen.add(videoId);
        const artist = (subtitle.split(' • ')[0] ?? '').trim();
        tracks.push({ videoId, title: title || 'Unknown Title', artist: artist || 'YouTube Music', durationSeconds: durationSec, artworkUrl });
      }
      return;
    }
    for (const v of Object.values(node as Record<string, unknown>)) walk(v);
  };
  walk(j);
  // Page header: artists use musicImmersiveHeaderRenderer / playlists
  // musicResponsiveHeaderRenderer — take the first header-shaped node.
  let title = '';
  let author = '';
  let description = '';
  const headerKeys = ['musicImmersiveHeaderRenderer', 'musicResponsiveHeaderRenderer', 'musicHeaderRenderer', 'musicCarouselShelfRenderer', 'musicShelfRenderer'];
  const findHeader = (node: unknown): Record<string, unknown> | null => {
    if (!node || typeof node !== 'object') return null;
    for (const k of headerKeys) {
      const h = (node as Record<string, unknown>)[k] as Record<string, unknown> | undefined;
      if (h) return h;
    }
    for (const v of Object.values(node as Record<string, unknown>)) {
      const found = findHeader(v);
      if (found) return found;
    }
    return null;
  };
  const header = findHeader(j);
  if (header) {
    const titleRuns = (header.title as { runs?: Array<{ text?: string }> })?.runs;
    title = titleRuns?.map((r) => r.text ?? '').join('') ?? '';
    const descRuns = (header.description as { runs?: Array<{ text?: string }> })?.runs;
    description = descRuns?.map((r) => r.text ?? '').join('') ?? '';
    const subtitleRuns = (header.subtitle as { runs?: Array<{ text?: string }> })?.runs;
    author = subtitleRuns?.map((r) => r.text ?? '').join('') ?? '';
  }
  if (!title || title === 'YouTube') {
    try {
      const s = JSON.stringify(j);
      const tm = s.match(/"title":\{"runs":\[\{"text":"([^"]{1,80})"/);
      if (tm) title = title === 'YouTube' ? title : tm[1];
    } catch {
      /* best effort */
    }
  }
  try {
    const s = JSON.stringify(j);
    const am = s.match(/"ownerName":\{"text":"([^"]{1,80})"/);
    if (am) author = author || am[1];
  } catch {
    /* best effort */
  }
  if (!title || title === 'YouTube' || title === 'Top songs') {
    // Artist pages: the artist name comes from the track rows themselves.
    title = tracks[0]?.artist ?? title;
  }
  return { id: browseId, title: title || 'YouTube', author: author || 'YouTube Music', description, tracks: tracks.slice(0, 100) };
}

/* ─── stream resolution (player ladder) ────────────────────────────────── */

interface YtCandidate {
  url: string;
  mime: string;
  itag: number;
  kbps: number;
  clen?: number;
  drc?: boolean;
  acao?: string | null;
}

function rankAudioFormats(j: Record<string, unknown>): YtCandidate[] {
  const streaming = (j.streamingData ?? {}) as Record<string, unknown[]>;
  const formats = [...(streaming.formats ?? []), ...(streaming.adaptiveFormats ?? [])] as Array<Record<string, unknown>>;
  const out: YtCandidate[] = [];
  for (const f of formats) {
    const mime = String(f.mimeType ?? '');
    const url = String(f.url ?? '');
    if (!url || !mime.startsWith('audio/')) continue;
    if (mime.includes('vorbis')) continue; // Native rejects vorbis
    out.push({
      url,
      mime,
      itag: Number(f.itag ?? 0),
      kbps: Math.round(Number(f.bitrate ?? 0) / 1000),
      clen: f.contentLength ? Number(f.contentLength) : undefined,
      drc: f.isDrc === 'true' || url.includes('drc=1'),
    });
  }
  // Native ranking: isDrc asc, opus before aac, bitrate desc.
  out.sort((a, b) => Number(a.drc ?? false) - Number(b.drc ?? false) ||
    (a.mime.includes('opus') ? 0 : 1) - (b.mime.includes('opus') ? 0 : 1) ||
    b.kbps - a.kbps);
  return out.slice(0, 8);
}

async function resolveViaInnerTube(videoId: string): Promise<YtCandidate[]> {
  const visitor = await ensureVisitorData();
  for (const c of PLAYER_CLIENTS) {
    const poToken = c.poToken ? await ensurePoToken(visitor) : null;
    const ctx: Record<string, unknown> = { hl: 'en', gl: 'US', ...c.ctx };
    if (visitor && !c.poToken) ctx.visitorData = visitor; // token-free clients require visitorData
    if (visitor && c.poToken) ctx.visitorData = visitor;
    const body: Record<string, unknown> = {
      context: { client: ctx },
      videoId,
      playbackContext: { contentPlaybackContext: {} },
      contentCheckOk: true,
      racyCheckOk: true,
    };
    if (poToken) body.serviceIntegrityDimensions = { poToken };
    const headers = innerHeaders(c.ua, c.origin, {
      ...(visitor ? { 'X-Goog-Visitor-Id': visitor } : {}),
      ...(c.poToken ? { 'X-YouTube-Client-Name': '67', 'X-YouTube-Client-Version': WEB_V } : {}),
    });
    const j = await postJson(`${c.api}/player?key=${c.key}&prettyPrint=false`, body, headers, 8000);
    if (j && (j.playabilityStatus as { status?: string } | undefined)?.status === 'OK') {
      const audio = rankAudioFormats(j);
      if (audio.length) return audio;
    }
  }
  return [];
}

async function resolveViaPiped(videoId: string): Promise<YtCandidate[]> {
  const one = async (base: string): Promise<YtCandidate[]> => {
    const r = await fetch(`${base}/streams/${videoId}`, {
      headers: { Accept: 'application/json', 'User-Agent': WEB_UA },
      signal: AbortSignal.timeout(6000),
    });
    if (!r.ok) throw new Error(String(r.status));
    const j = (await r.json().catch(() => null)) as { audioStreams?: Array<{ url?: string; mimeType?: string; itag?: number; bitrate?: number; quality?: string }> } | null;
    if (!j?.audioStreams?.length) throw new Error('empty');
    const out: YtCandidate[] = [];
    for (const a of j.audioStreams) {
      if (!a.url) continue;
      out.push({
        url: a.url,
        mime: a.mimeType ?? 'audio/mp4',
        itag: Number(a.itag ?? 0),
        kbps: Math.round((a.bitrate ?? 0) / 1000),
      });
    }
    out.sort((x, y) => (x.mime.includes('opus') ? 0 : 1) - (y.mime.includes('opus') ? 0 : 1) || y.kbps - x.kbps);
    return out.slice(0, 6);
  };
  try {
    return await Promise.any(PIPED_INSTANCES.map(one));
  } catch {
    return [];
  }
}

/** Range-probe a candidate (Native: 16 KiB read, audio content-type, 200/206). */
async function probeCandidate(cand: YtCandidate): Promise<boolean> {
  try {
    const r = await fetch(cand.url, {
      headers: { Range: 'bytes=0-16383', Accept: 'audio/*,*/*;q=0.8', Origin: 'https://aelokia.app' },
      signal: AbortSignal.timeout(12000),
    });
    cand.acao = r.headers.get('access-control-allow-origin');
    const ct = r.headers.get('content-type') ?? '';
    const ok = (r.status === 200 || r.status === 206) && !/text\/html|application\/json|text\/plain/.test(ct);
    return ok;
  } catch {
    return false;
  }
}

async function resolveStreams(videoId: string, refresh = false): Promise<{ videoId: string; candidates: YtCandidate[] }> {
  if (!refresh) {
    const hit = streamCache.get(videoId);
    if (hit && Date.now() - hit.at < 3 * 3600 * 1000 && hit.candidates.length) return { videoId, candidates: hit.candidates };
  } else {
    streamCache.delete(videoId);
  }
  let candidates = await resolveViaInnerTube(videoId).catch(() => [] as YtCandidate[]);
  if (!candidates.length) candidates = await resolveViaPiped(videoId).catch(() => [] as YtCandidate[]);
  // Probe up to 3 candidates; stop at the first good one (Native behaviour).
  const probed: YtCandidate[] = [];
  for (const cand of candidates.slice(0, 3)) {
    const ok = await probeCandidate(cand);
    probed.push(cand);
    if (ok) break;
  }
  const validated = probed.filter((c) => c.url && c.acao !== null && c.url);
  const result = validated.length ? validated : probed;
  if (result.length) cacheSet(streamCache, videoId, result);
  return { videoId, candidates: result };
}

/* ─── entrypoint ───────────────────────────────────────────────────────── */

export const config = { runtime: 'nodejs' };

export default async function handler(req: UrlReq, res: UrlRes): Promise<void> {
  if (req.method === 'OPTIONS') {
    res.status(204);
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.end('');
    return;
  }
  const p = queryParams(req);
  const action = p.get('action') ?? '';
  const q = (p.get('q') ?? '').trim();
  const hl = p.get('hl') ?? 'en';
  const gl = p.get('gl') ?? 'US';

  try {
    switch (action) {
      case 'songs':
      case 'artists':
      case 'albums':
      case 'playlists': {
        if (!q) return send(res, 200, []);
        const limit = Math.min(40, Math.max(1, Number(p.get('limit') ?? 20)));
        const rows = await ytSearch(action, q, limit, hl, gl);
        return send(res, 200, rows, 600);
      }
      case 'suggest': {
        if (q.length < 2) return send(res, 200, []);
        return send(res, 200, await ytSuggest(q), 3600);
      }
      case 'playlist':
      case 'browse': {
        const id = p.get('id') ?? '';
        if (!id) return send(res, 400, { error: 'missing id' });
        const pl = await ytBrowse(id);
        return send(res, 200, pl ?? { id, title: '', author: '', description: '', tracks: [] }, 600);
      }
      case 'player': {
        const id = p.get('id') ?? '';
        if (!VIDEO_ID_RE.test(id)) return send(res, 400, { error: 'invalid video id' });
        const refresh = p.get('refresh') === '1';
        const out = await resolveStreams(id, refresh);
        if (!out.candidates.length) return send(res, 502, { error: 'unresolved', videoId: id });
        return send(res, 200, out, out.candidates.length ? 900 : 0);
      }
      default:
        return send(res, 400, { error: 'unknown action' });
    }
  } catch (e) {
    return send(res, 500, { error: e instanceof Error ? e.message : 'engine error' });
  }
}
