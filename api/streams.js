// ============================================================
// Aelokia — Stream resolver v3 (LastWave-Native engine port)
// ------------------------------------------------------------
// Resolves a playable, ORDERED audio chain for a track. All legs
// race IN PARALLEL (a slow/dead upstream can never stall playback):
//
//   1. innertube /player VISIONOS — the Android client's token-free
//      fast path (visitorData-bound, cipher-free direct URLs)
//   2. innertube /player IOS 20.26.4 + ANDROID_VR (music.youtube.com)
//   3. innertube WEB_REMIX + BotGuard po_token — the token minted
//      server-side with bgutils-js (the same headless attestation the
//      Android app runs in a WebView), cached 6 of its ~12 h TTL
//   4. Piped /streams — five instances raced with Promise.any
//   5. JioSaavn mirror catalog match (320 kbps AAC) with the direct
//      DES flow as the sub-fallback
//   6. Invidious /api/v1/videos via the live health registry
//
// Successful resolutions are cached 45 min per warm instance, so the
// second listener pays ~0 ms and every URL is hours-fresh.
// ?debug=1 returns per-leg diagnostics.
// ============================================================
'use strict';

const { createDecipheriv } = require('node:crypto');
let CryptoJS = null;
try { CryptoJS = require('crypto-js'); } catch (e) { /* optional */ }

const UA_FIREFOX = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0';
const UA_IOS_YT = 'com.google.ios.youtube/20.26.4 (iPhone16,2; U; CPU iOS 18_3 like Mac OS X)';
const UA_ANDROID_VR = 'com.google.android.vr.apps.youtube.music/1.70.25 (Linux; U; Android 34; eureka_vr Build/OTAT4.240325.024.E1) en_US';
const UA_VISIONOS = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_6) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15';
const MUSIC_KEY = 'AIzaSyC9XL3ZjWddXya6X74dJoCTL-WEYFDNX30';
const VISIONOS_KEY = 'AIzaSyB-63vPrdThhKuerbB2N_l7Kwwcxj6yUAc';
const WEB_V = '1.20260707.12.00';
const MUSIC_API = 'https://music.youtube.com/youtubei/v1';
const PLAYER_URL = `${MUSIC_API}/player?key=${MUSIC_KEY}&prettyPrint=false`;
const VISIONOS_PLAYER_URL = `${MUSIC_API}/player?key=${VISIONOS_KEY}&prettyPrint=false`;
const CONSENT = 'CONSENT=YES+cb.20210328-17-p0.en+FX+100; SOCS=CAISEwgDEgk0ODE3Nzk3MjQaAmVuIAEaBgiA_LyaBg';

const PIPED = [
  'https://pipedapi.kavin.rocks',
  'https://pipedapi.adminforge.de',
  'https://pipedapi.reallyaweso.me',
  'https://api.piped.private.coffee',
  'https://pipedapi.drgns.space',
];
const SAAVN_MIRRORS = ['https://saavn.dev/api', 'https://saavnapi.me/api'];
const SAAVN_SEARCH = 'https://www.jiosaavn.com/api.php?__call=search.getResults';
const INV_REGISTRY = 'https://api.invidious.io/instances.json?sort_by=health';
const INVIDIOUS_FALLBACKS = ['https://yewtu.be', 'https://yt.chocolatemoo53.com', 'https://invidious.nerdvpn.de'];

/* per-instance cooldown so warm lambdas skip known-dead legs for 60s */
const cooldown = new Map();
const cooling = (k) => (cooldown.get(k) || 0) > Date.now();
const markDead = (k) => cooldown.set(k, Date.now() + 60000);

/* live invidious registry, cached 10 minutes */
let invRegistry = { at: 0, list: [] };
async function invidiousBases() {
  if (Date.now() - invRegistry.at < 600000 && invRegistry.list.length) return invRegistry.list;
  try {
    const r = await fetch(INV_REGISTRY, { headers: { 'User-Agent': UA_FIREFOX }, signal: AbortSignal.timeout(6000) });
    if (r.ok) {
      const d = await r.json();
      const list = d
        .filter((x) => Array.isArray(x) && x[1] && x[1].type === 'https' && x[1].api)
        .map((x) => 'https://' + x[0])
        .slice(0, 5);
      if (list.length) { invRegistry = { at: Date.now(), list }; return list; }
    }
  } catch (e) {}
  return INVIDIOUS_FALLBACKS;
}

/* ---------- visitorData + BotGuard po_token (cached per instance) ---------- */

let visitorDataCache = { value: '', at: 0 };
let poTokenCache = { token: '', visitor: '', at: 0 };
const resolvedCache = new Map(); // id -> { at, out }
const RESOLVED_TTL = 45 * 60 * 1000;
const RESOLVED_MAX = 128;

async function ensureVisitorData() {
  if (visitorDataCache.value && Date.now() - visitorDataCache.at < 24 * 3600 * 1000) return visitorDataCache.value;
  try {
    const r = await fetch(`${MUSIC_API}/visitor_id?key=${MUSIC_KEY}&prettyPrint=false`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': UA_FIREFOX, Origin: 'https://music.youtube.com', Referer: 'https://music.youtube.com/', Cookie: CONSENT },
      body: JSON.stringify({ context: { client: { clientName: 'WEB_REMIX', clientVersion: WEB_V, hl: 'en', gl: 'US' } } }),
      signal: AbortSignal.timeout(6000),
    });
    const d = await r.json().catch(() => null);
    const v = d && d.responseContext && d.responseContext.visitorData;
    if (typeof v === 'string' && v.length >= 15) {
      visitorDataCache = { value: v, at: Date.now() };
      return v;
    }
  } catch (e) {}
  return visitorDataCache.value;
}

/**
 * BotGuard po_token mint — the exact attestation LastWave-Native runs in a
 * headless WebView, here as bgutils-js + jsdom in the serverless function.
 * Only invoked when the token-free clients fail; cached 6 of its ~12 h TTL.
 */
async function ensurePoToken(visitorData) {
  if (poTokenCache.token && poTokenCache.visitor === visitorData && Date.now() - poTokenCache.at < 6 * 3600 * 1000) {
    return poTokenCache.token;
  }
  try {
    const [{ JSDOM }, bgutils, webpo] = await Promise.all([
      import('jsdom'),
      import('bgutils-js/botguard'),
      import('bgutils-js/webpo'),
    ]);
    const REQUEST_KEY = 'O43z0dpjhgX20SCx4KAo';
    const GOOG_API_KEY = 'AIzaSyDyT5W0Jh49F30Pqqtyfdf7pDLFKLJoAnw';
    const dom = new JSDOM('<body></body>', { url: 'https://www.youtube.com/', referrer: 'https://www.youtube.com/', userAgent: UA_FIREFOX });
    globalThis.window = dom.window;
    globalThis.document = dom.window.document;
    globalThis.location = dom.window.location;
    const challenge = await bgutils.getChallenge({ requestKey: REQUEST_KEY, fetchFunction: fetch });
    let interpreterJs = challenge.interpreterJavascript && challenge.interpreterJavascript.privateDoNotAccessOrElseSafeScriptWrappedValue;
    if (!interpreterJs) {
      const u = challenge.interpreterUrl && challenge.interpreterUrl.privateDoNotAccessOrElseTrustedResourceUrlWrappedValue;
      if (u) interpreterJs = await fetch(u.startsWith('//') ? 'https:' + u : u).then((r) => r.text());
    }
    if (!interpreterJs) return null;
    // The interpreter attaches its VM entry point to the eval'ing realm's
    // globalThis — global-evaluate it and bind the client to globalThis.
    (0, eval)(interpreterJs);
    const bg = await bgutils.BotGuardClient.create({
      program: challenge.program,
      globalName: challenge.globalName,
      globalObject: globalThis,
      userInteractionElement: dom.window.document.body,
    });
    const webPoSignalOutput = [];
    const botguardResponse = await bg.snapshot({ webPoSignalOutput });
    const res = await fetch('https://jnn-pa.googleapis.com/$rpc/google.internal.waa.v1.Waa/GenerateIT', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json+protobuf', 'x-goog-api-key': GOOG_API_KEY, 'x-user-agent': 'grpc-web-javascript/0.1' },
      body: JSON.stringify([REQUEST_KEY, botguardResponse]),
    });
    const data = await res.json().catch(() => null);
    if (!data || !data[0]) return null;
    const minter = await webpo.WebPoMinter.create(
      { integrityToken: data[0], estimatedTtlSecs: data[1], mintRefreshThreshold: data[2] },
      webPoSignalOutput
    );
    const token = await minter.mintAsWebsafeString(visitorData);
    poTokenCache = { token, visitor: visitorData, at: Date.now() };
    return token;
  } catch (e) {
    return null;
  }
}

/* ---------------- shared helpers ---------------- */

function norm(s) {
  return String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
}
function stripTitleTags(title) {
  return String(title || '')
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/\b(official|video|audio|lyrics?|lyric|hd|4k|mv|visualizer?|remaster(?:ed)?|version|audio|from)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
function decodeEnt(s) {
  return String(s || '')
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ');
}
const bestOf = (thumbs) => {
  if (!Array.isArray(thumbs) || !thumbs.length) return '';
  return [...thumbs].sort((a, b) => (b.width || 0) - (a.width || 0))[0].url || '';
};

/* InnerTube formats -> ordered audio sources (opus before aac, drc last —
 * the Android engine's own ranking). */
function audioFromInnertube(d, label) {
  const fmts = (d.streamingData && (d.streamingData.adaptiveFormats || d.streamingData.formats)) || [];
  const audio = fmts
    .filter((f) => String(f.mimeType || '').startsWith('audio/') && (f.url || f.baseUrl) && !String(f.url || f.baseUrl || '').startsWith('sabr:'))
    .map((f) => ({
      url: f.url || f.baseUrl,
      mime: String(f.mimeType || '').split(';')[0],
      bitrate: f.bitrate ? Math.round(f.bitrate / 1000) : 128,
      label: `${label} ${f.itag}`,
      host: 'googlevideo',
      drc: f.isDrc === 'true' || String(f.url || '').includes('drc=1'),
    }))
    .sort((a, b) => (a.drc - b.drc) ||
      ((a.mime.includes('opus') ? 0 : 1) - (b.mime.includes('opus') ? 0 : 1)) ||
      (b.bitrate - a.bitrate));
  if (!audio.length) throw new Error('no audio formats');
  const vd = d.videoDetails || {};
  return {
    sources: audio.slice(0, 4).map(({ drc, ...s }) => s),
    title: decodeEnt(vd.title),
    artist: decodeEnt(vd.author),
    duration: Number(vd.lengthSeconds) || 0,
    thumbnail: bestOf(vd.thumbnail && vd.thumbnails),
  };
}

/* ---------------- leg 1: innertube player (raced clients) ---------------- */

async function innertubePlayer(url, client, ua, id, extraBody) {
  const body = Object.assign(
    { context: { client }, videoId: id, contentCheckOk: true, racyCheckOk: true },
    extraBody || {}
  );
  const r = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': ua,
      Origin: 'https://music.youtube.com',
      Referer: 'https://music.youtube.com/',
      Cookie: CONSENT,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const d = await r.json();
  const status = (d.playabilityStatus || {}).status;
  if (status !== 'OK' && status !== 'LIVE_STREAMABLE') throw new Error('playability ' + status + (d.playabilityStatus && d.playabilityStatus.reason ? ' (' + String(d.playabilityStatus.reason).slice(0, 40) + ')' : ''));
  return audioFromInnertube(d, 'YouTube');
}

/* VISIONOS — the Android engine's token-free fast path (visitorData-bound). */
async function visionosLeg(id) {
  const visitor = await ensureVisitorData();
  if (!visitor) throw new Error('no visitorData');
  return innertubePlayer(
    VISIONOS_PLAYER_URL,
    { clientName: 'VISIONOS', clientVersion: '0.1', hl: 'en', gl: 'US', visitorData: visitor, osName: 'VISION_OS', osVersion: '1.3', deviceMake: 'Apple', deviceModel: 'RealityDevice14,1', platform: 'MOBILE' },
    UA_VISIONOS,
    id
  );
}

/* WEB_REMIX + po_token — the bot-wall breaker (mint first, then player). */
async function webRemixPoTokenLeg(id) {
  const visitor = await ensureVisitorData();
  if (!visitor) throw new Error('no visitorData');
  const poToken = await ensurePoToken(visitor);
  if (!poToken) throw new Error('po_token mint failed');
  return innertubePlayer(
    PLAYER_URL,
    { clientName: 'WEB_REMIX', clientVersion: WEB_V, hl: 'en', gl: 'US', visitorData: visitor },
    UA_FIREFOX,
    id,
    { serviceIntegrityDimensions: { poToken } }
  );
}

const IT_CLIENTS = [
  ['innertube-ios', { clientName: 'IOS', clientVersion: '20.26.4', deviceMake: 'Apple', deviceModel: 'iPhone16,2', osName: 'iPhone', osVersion: '18.3.22D15', hl: 'en', gl: 'US' }, UA_IOS_YT],
  ['innertube-androidvr', { clientName: 'ANDROID_VR', clientVersion: '1.70.25', androidSdkVersion: 34, osName: 'Android', osVersion: '14', hl: 'en', gl: 'US' }, UA_ANDROID_VR],
];

/* ---------------- leg 4: Piped (five instances raced) ---------------- */

async function pipedStreams(id) {
  const one = async (base) => {
    if (cooling('piped:' + base)) throw new Error('cooling');
    const r = await fetch(`${base}/streams/${id}`, {
      headers: { 'User-Agent': UA_FIREFOX },
      signal: AbortSignal.timeout(6000),
    });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const d = await r.json();
    const audio = (d.audioStreams || [])
      .filter((s) => s.url)
      .map((s) => ({
        url: s.url,
        mime: String(s.mimeType || '').split(';')[0],
        bitrate: s.bitrate ? Math.round(s.bitrate / 1000) : 128,
        label: `Piped ${s.itag || ''}`,
        host: /googlevideo/.test(s.url) ? 'googlevideo' : 'pipedproxy',
      }))
      .sort((a, b) => ((a.mime.includes('opus') ? 0 : 1) - (b.mime.includes('opus') ? 0 : 1)) || (b.bitrate - a.bitrate));
    if (!audio.length) throw new Error('no audio');
    return {
      sources: audio.slice(0, 3),
      title: d.title,
      artist: d.uploader,
      duration: d.duration || 0,
      thumbnail: d.thumbnailUrl,
    };
  };
  try {
    return await Promise.any(PIPED.map(one));
  } catch (e) {
    for (const base of PIPED) markDead('piped:' + base);
    throw new Error('piped failed');
  }
}

/* ---------------- leg 5a: JioSaavn mirror catalog ---------------- */

async function saavnMirrorMatch(title, artist) {
  const cleanTitle = stripTitleTags(title);
  if (!cleanTitle) throw new Error('no title');
  const primaryArtist = (artist || '').split(/[,;&]/)[0].trim().replace(/\s*-\s*Topic$/i, '');
  const query = primaryArtist ? `${cleanTitle} ${primaryArtist}` : cleanTitle;
  for (const base of SAAVN_MIRRORS) {
    if (cooling('saavnmirror:' + base)) continue;
    try {
      const r = await fetch(`${base}/search/songs?query=${encodeURIComponent(query)}&limit=8`, {
        headers: { 'User-Agent': UA_FIREFOX, Accept: 'application/json' },
        signal: AbortSignal.timeout(4500),
      });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const d = await r.json().catch(() => { throw new Error('non-json'); });
      const results = (d && (d.data || d.results)) || [];
      if (!results.length) throw new Error('0 results');
      const want = cleanTitle.toLowerCase();
      const scored = results
        .map((s) => {
          const name = norm(stripTitleTags(s.name || s.title));
          const artistText = norm([
            s.primaryArtists || (s.artist && s.artist.map && s.artist.map((a) => a.name).join(' ')) || s.singer || '',
          ].join(' '));
          let score = 0;
          if (name === want) score += 100;
          else if (name.includes(want) || want.includes(name)) score += 50;
          if (primaryArtist && artistText.includes(norm(primaryArtist))) score += 40;
          return { s, score };
        })
        .sort((a, b) => b.score - a.score);
      const best = scored[0];
      if (!best || best.score < 50) throw new Error('no confident match');
      const ladder = (best.s.downloadUrl || []).map((u) => u.link || u.url).filter(Boolean);
      if (!ladder.length) throw new Error('no download urls');
      // Prefer 320 -> 160 -> 96.
      const byKbps = ladder.slice().sort((a, b) => {
        const k = (u) => Number((u.match(/_(\d+)kbps/) || [])[1] || (u.match(/_(\d+)\.mp4/) || [])[1] || 0);
        return k(b) - k(a);
      });
      const url = byKbps[0];
      const dur = best.s.duration || best.s.durationSeconds || 0;
      return {
        sources: byKbps.slice(0, 3).map((u) => ({
          url: u,
          mime: 'audio/mp4',
          bitrate: 320,
          label: 'JioSaavn 320 kbps',
          host: 'saavncdn',
        })),
        title: decodeEnt(best.s.name || best.s.title || ''),
        artist: decodeEnt(best.s.primaryArtists || best.s.singer || ''),
        duration: Number(dur) || 0,
        thumbnail: String(best.s.image && (best.s.image.find ? (best.s.image.find((i) => /500x500/.test(i.quality)) || {}).link : best.s.image[best.s.image.length - 1]) || ''),
      };
    } catch (e) {
      markDead('saavnmirror:' + base);
    }
  }
  throw new Error('saavn mirrors failed');
}

/* ---------------- leg 5b: JioSaavn direct + DES decryption ---------------- */

function desDecrypt(encrypted) {
  try {
    const decipher = createDecipheriv('des-ecb', Buffer.from('38346591'), Buffer.alloc(0));
    const dec = Buffer.concat([decipher.update(Buffer.from(encrypted, 'base64')), decipher.final()]);
    const s = dec.toString('utf8');
    if (s.startsWith('http')) return s;
  } catch (e) {}
  if (CryptoJS) {
    try {
      const key = CryptoJS.enc.Utf8.parse('38346591');
      const dec = CryptoJS.DES.decrypt(
        { ciphertext: CryptoJS.enc.Base64.parse(String(encrypted)) },
        key,
        { mode: CryptoJS.mode.ECB, padding: CryptoJS.pad.Pkcs7 }
      );
      const s = dec.toString(CryptoJS.enc.Utf8);
      if (s.startsWith('http')) return s;
    } catch (e) {}
  }
  return '';
}

async function saavnDirectMatch(title, artist) {
  const cleanTitle = stripTitleTags(title);
  if (!cleanTitle) throw new Error('no title');
  const primaryArtist = (artist || '').split(/[,;&]/)[0].trim().replace(/\s*-\s*Topic$/i, '');
  const query = primaryArtist ? `${cleanTitle} ${primaryArtist}` : cleanTitle;
  const r = await fetch(
    `${SAAVN_SEARCH}?q=${encodeURIComponent(query)}&_marker=0&api_version=4&ctx=web6dot0&n=8`,
    { headers: { 'User-Agent': UA_FIREFOX, Referer: 'https://www.jiosaavn.com/', Accept: 'application/json' }, signal: AbortSignal.timeout(4500) }
  );
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const d = await r.json().catch(() => { throw new Error('non-json response'); });
  const results = Array.isArray(d.results) ? d.results : [];
  if (!results.length) throw new Error('0 results');

  const want = cleanTitle.toLowerCase();
  const scored = results
    .map((s) => {
      const name = String(s.name || '').toLowerCase();
      const artistText = String(((s.more_info || {}).artistMap || {}).primary_artists || []).length
        ? ((s.more_info || {}).artistMap).primary_artists.map((a) => a.name || '').join(' ').toLowerCase()
        : String(s.singer || (s.more_info || {}).music || '').toLowerCase();
      let score = 0;
      if (name === want) score += 100;
      else if (name.includes(want) || want.includes(name)) score += 50;
      if (primaryArtist && artistText.includes(primaryArtist.toLowerCase())) score += 40;
      return { s, score };
    })
    .sort((a, b) => b.score - a.score);

  for (const { s, score } of scored.slice(0, 4)) {
    const enc = (s.more_info || s).encrypted_media_url || s.encrypted_media_url;
    if (!enc) continue;
    const url96 = desDecrypt(enc);
    if (!url96) continue;
    const url = url96.replace(/_(96|160|32|48|12)\.mp4$/, '_320.mp4');
    const mi = s.more_info || {};
    return {
      sources: [{ url, mime: 'audio/mp4', bitrate: 320, label: 'JioSaavn 320 kbps', host: 'saavncdn' }],
      title: decodeEnt(s.name || ''),
      artist: decodeEnt(String(((mi.artistMap || {}).primary_artists || []).map((a) => a.name || '').join(', ') || mi.music || '')),
      duration: Math.round(Number(mi.duration) || 0),
      thumbnail: String(mi.image || s.image || '').replace(/50x50/g, '500x500'),
    };
  }
  throw new Error('no confident match');
}

/* ---------------- leg 6: Invidious (live registry) ---------------- */

async function invidiousVideos(id) {
  const bases = await invidiousBases();
  for (const base of bases) {
    if (cooling('inv:' + base)) continue;
    try {
      const r = await fetch(`${base}/api/v1/videos/${id}?local=true`, {
        headers: { 'User-Agent': UA_FIREFOX },
        signal: AbortSignal.timeout(4500),
      });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const d = await r.json();
      const audio = (d.adaptiveFormats || [])
        .filter((f) => String(f.type || '').startsWith('audio/') && f.url)
        .map((f) => ({
          url: f.url,
          mime: String(f.type || '').split(';')[0],
          bitrate: f.bitrate ? Math.round(f.bitrate / 1000) : 128,
          label: `Invidious ${f.itag}`,
          host: 'invidious',
        }))
        .sort((a, b) => b.bitrate - a.bitrate);
      if (audio.length) {
        return {
          sources: audio.slice(0, 3),
          title: d.title,
          artist: d.author,
          duration: d.lengthSeconds || 0,
          thumbnail: bestOf(d.videoThumbnails),
        };
      }
      throw new Error('no audio');
    } catch (e) {
      markDead('inv:' + base);
    }
  }
  throw new Error('invidious failed');
}

/* ---------------- main handler ---------------- */

module.exports = async (req, res) => {
  const started = Date.now();
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'public, max-age=180, stale-while-revalidate=600');

  const id = String((req.query && req.query.id) || '').trim();
  if (!/^[a-zA-Z0-9_-]{11}$/.test(id)) {
    return res.status(400).json({ error: 'bad id' });
  }
  const t = String((req.query && req.query.t) || '').slice(0, 200);
  const a = String((req.query && req.query.a) || '').slice(0, 200);
  const bust = String((req.query && req.query.bust) || '') === '1';
  const debugMode = req.query && req.query.debug === '1';
  const dbg = {};

  if (!bust) {
    const hit = resolvedCache.get(id);
    if (hit && Date.now() - hit.at < RESOLVED_TTL) {
      return res.status(200).json(Object.assign({ cached: true, took: Date.now() - started }, hit.out));
    }
  } else {
    resolvedCache.delete(id);
  }

  const leg = async (name, fn) => {
    try {
      const out = await fn();
      dbg[name] = out ? 'ok' : 'null';
      return out;
    } catch (e) {
      dbg[name] = String((e && e.message) || e).slice(0, 120);
      return null;
    }
  };

  // Warm the visitorData + po_token pipeline in parallel with the cheap legs:
  // the token is only paid for when the token-free clients fail.
  const [visionos, ytIos, ytVr, saavnM, piped, inv] = await Promise.all([
    leg('innertube-visionos', () => visionosLeg(id)),
    leg('innertube-ios', () => innertubePlayer(PLAYER_URL, IT_CLIENTS[0][1], IT_CLIENTS[0][2], id)),
    leg('innertube-androidvr', () => innertubePlayer(PLAYER_URL, IT_CLIENTS[1][1], IT_CLIENTS[1][2], id)),
    leg('saavn-mirror', () => (t ? saavnMirrorMatch(t, a) : Promise.reject(new Error('no title given')))),
    leg('piped', () => pipedStreams(id)),
    leg('invidious', () => invidiousVideos(id)),
  ]);

  // The po_token leg runs only when the token-free InnerTube legs failed —
  // minting costs a BotGuard challenge round-trip.
  let webremix = null;
  if (!visionos && !ytIos && !ytVr) {
    webremix = await leg('innertube-webremix-potoken', () => webRemixPoTokenLeg(id));
  } else {
    dbg['innertube-webremix-potoken'] = 'skipped (token-free client passed)';
  }

  const sources = [];
  const meta = { title: '', artist: '', duration: 0, thumbnail: '' };
  const addSources = (legOut, cap) => {
    if (!legOut) return;
    for (const s of legOut.sources.slice(0, cap || 4)) {
      if (!sources.some((x) => x.url === s.url)) sources.push(s);
    }
    if (!meta.duration && legOut.duration) {
      meta.title = legOut.title || meta.title;
      meta.artist = legOut.artist || meta.artist;
      meta.duration = legOut.duration;
      meta.thumbnail = legOut.thumbnail || meta.thumbnail;
    }
  };
  addSources(visionos); // googlevideo direct (token-free fast path)
  addSources(ytIos);
  addSources(ytVr);
  addSources(webremix);
  addSources(saavnM);  // 320 kbps AAC on saavncdn
  addSources(piped);
  addSources(inv);

  if (!sources.length) {
    // Legacy DES flow as the last saavn attempt before giving up.
    const saavnD = await leg('saavn-des', () => (t ? saavnDirectMatch(t, a) : Promise.reject(new Error('no title given'))));
    addSources(saavnD, 2);
  }

  if (!sources.length) {
    return res.status(404).json({
      error: 'no playable stream found',
      hint: 'This track may be region-locked or removed. Try another result.',
      id, took: Date.now() - started,
      ...(debugMode ? { debug: dbg } : {}),
    });
  }

  const out = {
    id,
    title: meta.title || (saavnM && saavnM.title) || '',
    artist: meta.artist || (saavnM && saavnM.artist) || '',
    duration: meta.duration || 0,
    thumbnail: meta.thumbnail || '',
    sources: sources.slice(0, 8),
    took: Date.now() - started,
  };
  resolvedCache.delete(id);
  if (resolvedCache.size >= RESOLVED_MAX) {
    const oldest = resolvedCache.keys().next().value;
    if (oldest !== undefined) resolvedCache.delete(oldest);
  }
  resolvedCache.set(id, { at: Date.now(), out });
  return res.status(200).json(Object.assign({}, out, debugMode ? { debug: dbg } : {}));
};
