// ============================================================
// Aelokia — Stream resolver v2.1
// ------------------------------------------------------------
// Resolves a playable, ORDERED audio chain for a track. All legs
// race IN PARALLEL (a slow/dead upstream can never stall playback):
//
//   1. innertube /player (IOS 20.26.4 + ANDROID_VR via the
//      music.youtube.com endpoint — the production-proven pair)
//   2. Piped instance /streams
//   3. JioSaavn catalog match — DES-ECB decrypted 320 kbps AAC
//      (node:crypto des-ecb with a pure-JS fallback)
//   4. Invidious /api/v1/videos?local=true via the live
//      api.invidious.io health registry (cached 10 min)
//
// ?debug=1 returns per-leg diagnostics.
// ============================================================
'use strict';

const { createDecipheriv } = require('node:crypto');
let CryptoJS = null;
try { CryptoJS = require('crypto-js'); } catch (e) { /* optional */ }

const UA_FIREFOX = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0';
const UA_IOS_YT = 'com.google.ios.youtube/20.26.4 (iPhone16,2; U; CPU iOS 18_3 like Mac OS X)';
const UA_ANDROID_VR = 'com.google.android.vr.apps.youtube.music/1.70.25 (Linux; U; Android 34; eureka_vr Build/OTAT4.240325.024.E1) en_US';
const MUSIC_KEY = 'AIzaSyC9XL3ZjWddXya6X74dJoCTL-WEYFDNX30';
const PLAYER_URL = `https://music.youtube.com/youtubei/v1/player?key=${MUSIC_KEY}&prettyPrint=false`;

const PIPED = ['https://api.piped.private.coffee', 'https://pipedapi.drgns.space'];
const INVIDIOUS_FALLBACKS = ['https://yewtu.be', 'https://yt.chocolatemoo53.com', 'https://invidious.nerdvpn.de'];
const SAAVN_SEARCH = 'https://www.jiosaavn.com/api.php?__call=search.getResults';
const INV_REGISTRY = 'https://api.invidious.io/instances.json?sort_by=health';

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
function overlap(aToks, bToks) {
  if (!aToks.length || !bToks.length) return 0;
  let hit = 0;
  for (const t of aToks) if (bToks.includes(t)) hit++;
  return hit / aToks.length;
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

/* ---------------- leg 1: innertube player (raced clients) ---------------- */

async function innertubePlayer(client, ua, id) {
  const r = await fetch(PLAYER_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'User-Agent': ua },
    body: JSON.stringify({ context: { client }, videoId: id, contentCheckOk: true, racyCheckOk: true }),
    signal: AbortSignal.timeout(4500),
  });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const d = await r.json();
  const status = (d.playabilityStatus || {}).status;
  if (status !== 'OK' && status !== 'LIVE_STREAMABLE') throw new Error('playability ' + status);
  const fmts = (d.streamingData && d.streamingData.adaptiveFormats) || [];
  const audio = fmts
    .filter((f) => String(f.mimeType || '').startsWith('audio/') && (f.url || f.baseUrl))
    .map((f) => ({
      url: f.url || f.baseUrl,
      mime: String(f.mimeType || '').split(';')[0],
      bitrate: f.bitrate ? Math.round(f.bitrate / 1000) : 128,
      label: `YouTube ${f.itag}`,
      host: 'googlevideo',
    }))
    .sort((a, b) => b.bitrate - a.bitrate);
  if (!audio.length) throw new Error('no audio formats');
  const vd = d.videoDetails || {};
  return {
    sources: audio.slice(0, 4),
    title: decodeEnt(vd.title),
    artist: decodeEnt(vd.author),
    duration: Number(vd.lengthSeconds) || 0,
    thumbnail: bestOf(vd.thumbnail && vd.thumbnails),
  };
}

const IT_CLIENTS = [
  ['innertube-ios', { clientName: 'IOS', clientVersion: '20.26.4', deviceMake: 'Apple', deviceModel: 'iPhone16,2', osName: 'iPhone', osVersion: '18.3.22D15', hl: 'en', gl: 'US' }, UA_IOS_YT],
  ['innertube-androidvr', { clientName: 'ANDROID_VR', clientVersion: '1.70.25', androidSdkVersion: 34, osName: 'Android', osVersion: '14', hl: 'en', gl: 'US' }, UA_ANDROID_VR],
];

/* ---------------- leg 2: Piped ---------------- */

async function pipedStreams(id) {
  for (const base of PIPED) {
    if (cooling('piped:' + base)) continue;
    try {
      const r = await fetch(`${base}/streams/${id}`, {
        headers: { 'User-Agent': UA_FIREFOX },
        signal: AbortSignal.timeout(3500),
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
        .sort((a, b) => b.bitrate - a.bitrate);
      if (audio.length) {
        return {
          sources: audio.slice(0, 3),
          title: d.title,
          artist: d.uploader,
          duration: d.duration || 0,
          thumbnail: d.thumbnailUrl,
        };
      }
      throw new Error('no audio');
    } catch (e) {
      markDead('piped:' + base);
    }
  }
  throw new Error('piped failed');
}

/* ---------------- leg 3: JioSaavn direct + DES decryption ---------------- */

function desDecrypt(encrypted) {
  // node:crypto des-ecb first (fast), pure-JS crypto-js fallback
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

async function saavnMatch(title, artist) {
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

/* ---------------- leg 4: Invidious (live registry) ---------------- */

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

  const id = String(req.query.id || '').trim();
  if (!/^[a-zA-Z0-9_-]{11}$/.test(id)) {
    return res.status(400).json({ error: 'bad id' });
  }
  const t = String(req.query.t || '').slice(0, 200);
  const a = String(req.query.a || '').slice(0, 200);
  const debugMode = req.query.debug === '1';
  const dbg = {};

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

  const [ytIos, ytVr, piped, saavn, inv] = await Promise.all([
    leg('innertube-ios', () => innertubePlayer(IT_CLIENTS[0][1], IT_CLIENTS[0][2], id)),
    leg('innertube-androidvr', () => innertubePlayer(IT_CLIENTS[1][1], IT_CLIENTS[1][2], id)),
    leg('piped', () => pipedStreams(id)),
    leg('saavn', () => (t ? saavnMatch(t, a) : Promise.reject(new Error('no title given')))),
    leg('invidious', () => invidiousVideos(id)),
  ]);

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
  addSources(ytIos);   // googlevideo direct (best CDN)
  addSources(ytVr);
  addSources(saavn);   // 320 kbps AAC on saavncdn
  addSources(piped);
  addSources(inv);

  if (!sources.length) {
    return res.status(404).json({
      error: 'no playable stream found',
      hint: 'This track may be region-locked or removed. Try another result.',
      id, took: Date.now() - started,
      ...(debugMode ? { debug: dbg } : {}),
    });
  }

  res.status(200).json({
    id,
    title: meta.title || (saavn && saavn.title) || '',
    artist: meta.artist || (saavn && saavn.artist) || '',
    duration: meta.duration || 0,
    thumbnail: meta.thumbnail || '',
    sources: sources.slice(0, 8),
    took: Date.now() - started,
    ...(debugMode ? { debug: dbg } : {}),
  });
};
