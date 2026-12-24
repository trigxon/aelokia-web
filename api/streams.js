// ============================================================
// Aelokia — Stream resolver
// ------------------------------------------------------------
// Resolves a playable, ordered audio-source chain for a track.
// ALL legs run in PARALLEL (allSettled) — one slow/dead upstream
// can never stall playback:
//
//   1. innertube /player ANDROID  -> direct googlevideo URLs
//   2. innertube /player IOS      -> direct googlevideo URLs
//   3. Piped instance /streams    -> direct/proxied URLs
//   4. JioSaavn catalog match     -> 320 kbps AAC on saavncdn
//   5. Invidious /api/v1/videos   -> instance-proxied URLs
//
// The frontend plays sources in order (its own error-recovery
// hops to the next one, then to /api/audio-proxy variants).
// ============================================================
'use strict';

const CryptoJS = require('crypto-js');

const IT_PLAYER = 'https://www.youtube.com/youtubei/v1/player?prettyPrint=false&key=AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8';
const PIPED = ['https://api.piped.private.coffee'];
const INVIDIOUS = ['https://yewtu.be', 'https://invidious.f5.si'];
const SAAVN_SEARCH = 'https://www.jiosaavn.com/api.php?__call=search.getResults';

const UA_BROWSER =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const ANDROID_CTX = { client: { clientName: 'ANDROID', clientVersion: '19.09.37', androidSdkVersion: 30, hl: 'en', gl: 'US' } };
const IOS_CTX = { client: { clientName: 'IOS', clientVersion: '19.09.3', deviceModel: 'iPhone14,3', hl: 'en', gl: 'US' } };

const ITAG_KBPS = { 139: 48, 140: 128, 141: 256, 171: 128, 249: 50, 250: 70, 251: 160, 599: 30, 600: 30 };

function norm(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[()[\]{}"“”'‘’|.,:;!?~·—–\-_/\\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
function tokens(s) {
  return norm(s).split(' ').filter((w) => w && w.length > 1);
}
function overlap(aToks, bToks) {
  if (!aToks.length || !bToks.length) return 0;
  let hit = 0;
  for (const t of aToks) if (bToks.includes(t)) hit++;
  return hit / aToks.length;
}
function decodeEnt(s) {
  return String(s || '')
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#039;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ');
}

/* ---------------- leg 1+2: innertube player ---------------- */

async function innertubePlayer(ctx, id, ua) {
  const r = await fetch(IT_PLAYER, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'User-Agent': ua },
    body: JSON.stringify({ context: ctx, videoId: id }),
    signal: AbortSignal.timeout(3500),
  });
  if (!r.ok) throw new Error('player HTTP ' + r.status);
  const d = await r.json();
  const status = (d.playabilityStatus || {}).status;
  if (status && status !== 'OK' && status !== 'LIVE_STREAMABLE') {
    throw new Error('playability ' + status);
  }
  const fmts = (d.streamingData && d.streamingData.adaptiveFormats) || [];
  const audio = fmts
    .filter((f) => String(f.mimeType || '').startsWith('audio/'))
    .map((f) => ({
      url: f.url || (f.baseUrl) || '',
      mime: String(f.mimeType || '').split(';')[0],
      bitrate: f.bitrate ? Math.round(f.bitrate / 1000) : (ITAG_KBPS[f.itag] || 128),
      label: `YouTube ${f.itag}`,
      host: 'googlevideo',
    }))
    .filter((f) => f.url);
  if (!audio.length) throw new Error('no audio formats');
  audio.sort((a, b) => b.bitrate - a.bitrate);
  const vd = d.videoDetails || {};
  return {
    sources: audio,
    title: decodeEnt(vd.title),
    artist: decodeEnt(vd.author),
    duration: Number(vd.lengthSeconds) || 0,
    thumbnail: bestOf(vd.thumbnail && vd.thumbnails),
  };
}

function bestOf(thumbs) {
  if (!Array.isArray(thumbs) || !thumbs.length) return '';
  return [...thumbs].sort((a, b) => (b.width || 0) - (a.width || 0))[0].url || '';
}

/* ---------------- leg 3: Piped ---------------- */

async function pipedStreams(id) {
  const r = await fetch(`${PIPED[0]}/streams/${id}`, {
    headers: { 'User-Agent': 'Aelokia/2.0' },
    signal: AbortSignal.timeout(3000),
  });
  if (!r.ok) throw new Error('piped HTTP ' + r.status);
  const d = await r.json();
  const audio = (d.audioStreams || [])
    .map((s) => ({
      url: s.url || '',
      mime: String(s.mimeType || '').split(';')[0],
      bitrate: s.bitrate ? Math.round(s.bitrate / 1000) : 128,
      label: `Piped ${s.itag || ''}`,
      host: /googlevideo/.test(s.url || '') ? 'googlevideo' : 'pipedproxy',
    }))
    .filter((s) => s.url);
  if (!audio.length) throw new Error('piped: no audio');
  audio.sort((a, b) => b.bitrate - a.bitrate);
  return {
    sources: audio,
    title: d.title,
    artist: d.uploader,
    duration: d.duration || 0,
    thumbnail: d.thumbnailUrl,
  };
}

/* ---------------- leg 4: JioSaavn catalog match ---------------- */

function decryptSaavn(encrypted) {
  const key = CryptoJS.enc.Utf8.parse('38346591');
  const decrypted = CryptoJS.DES.decrypt(
    { ciphertext: CryptoJS.enc.Base64.parse(String(encrypted)) },
    key,
    { mode: CryptoJS.mode.ECB, padding: CryptoJS.pad.Pkcs7 }
  );
  return decrypted.toString(CryptoJS.enc.Utf8).replace(/_(96|160|32|48|12)\.mp4$/, '_320.mp4');
}

async function saavnMatch(title, artist) {
  const q = `${title} ${artist || ''}`.trim();
  const r = await fetch(`${SAAVN_SEARCH}?q=${encodeURIComponent(q)}&p=1&_marker=0&api_version=4&ctx=web6dot0`, {
    headers: {
      'User-Agent': UA_BROWSER,
      Accept: 'application/json, text/plain, */*',
      Referer: 'https://www.jiosaavn.com/',
    },
    signal: AbortSignal.timeout(3200),
  });
  if (!r.ok) throw new Error('saavn HTTP ' + r.status);
  const d = await r.json();
  const results = d.results || [];
  if (!results.length) throw new Error('saavn: no results');

  const mine = tokens(`${title} ${artist || ''}`);
  let best = null;
  let bestSim = 0;
  for (const s of results.slice(0, 6)) {
    const more = s.moreInfo || s.more_info || {};
    const songTitle = decodeEnt(s.title || s.song || '');
    const songArtist = decodeEnt(s.primaryArtists || s.singer || more.music || more.primary_artists || '');
    const theirs = tokens(`${songTitle} ${songArtist}`);
    const sim = 0.7 * overlap(mine, theirs) + 0.3 * overlap(tokens(title), tokens(songTitle));
    if (sim > bestSim) { bestSim = sim; best = { s, more, songTitle, songArtist }; }
  }
  if (!best || bestSim < 0.45) throw new Error('saavn: no confident match');

  const enc = best.more.encrypted_media_url || best.s.encrypted_media_url;
  if (!enc) throw new Error('saavn: no media url');
  const url = decryptSaavn(enc);
  const durParts = String(best.more.duration || '0').split(':');
  const duration = durParts.length >= 2
    ? parseInt(durParts[0], 10) * 60 + parseInt(durParts[1], 10)
    : parseInt(best.more.duration || '0', 10) || 0;
  return {
    sources: [{ url, mime: 'audio/mp4', bitrate: 320, label: 'JioSaavn 320 kbps', host: 'saavncdn' }],
    title: best.songTitle,
    artist: best.songArtist,
    duration,
    thumbnail: String(best.more.image || '').replace('150x150', '500x500'),
  };
}

/* ---------------- leg 5: Invidious ---------------- */

async function invidiousVideos(id) {
  const r = await fetch(`${INVIDIOUS[0]}/api/v1/videos/${id}`, {
    headers: { 'User-Agent': UA_BROWSER },
    signal: AbortSignal.timeout(3500),
  });
  if (!r.ok) throw new Error('invidious HTTP ' + r.status);
  const d = await r.json();
  const audio = (d.adaptiveFormats || [])
    .filter((f) => String(f.type || '').startsWith('audio/'))
    .map((f) => ({
      url: f.url,
      mime: String(f.type || '').split(';')[0],
      bitrate: f.bitrate ? Math.round(f.bitrate / 1000) : (ITAG_KBPS[f.itag] || 128),
      label: `Invidious ${f.itag}`,
      host: 'invidious',
    }))
    .filter((f) => f.url);
  if (!audio.length) throw new Error('invidious: no audio');
  audio.sort((a, b) => b.bitrate - a.bitrate);
  return {
    sources: audio.slice(0, 3),
    title: d.title,
    artist: d.author,
    duration: d.lengthSeconds || 0,
    thumbnail: bestOf(d.videoThumbnails),
  };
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
  const t = String(req.query.t || '').slice(0, 200); // track title (for the Saavn leg)
  const a = String(req.query.a || '').slice(0, 200); // track artist

  const legs = [
    innertubePlayer(ANDROID_CTX, id, 'com.google.android.youtube/19.09.37 (Linux; U; Android 11) gzip').catch(() => null),
    innertubePlayer(IOS_CTX, id, 'com.google.ios.youtube/19.09.3 (iPhone14,3; U; CPU iOS 15_6 like Mac OS X)').catch(() => null),
    pipedStreams(id).catch(() => null),
    t ? saavnMatch(t, a).catch(() => null) : Promise.resolve(null),
    invidiousVideos(id).catch(() => null),
  ];
  const [ytA, ytI, piped, saavn, inv] = await Promise.all(legs);

  // Compose the ordered source chain: googlevideo (best first) -> Saavn 320 -> Invidious
  const sources = [];
  const meta = { title: '', artist: '', duration: 0, thumbnail: '' };
  for (const leg of [ytA, ytI]) {
    if (leg) {
      for (const s of leg.sources) if (!sources.some((x) => x.url === s.url)) sources.push(s);
      if (!meta.duration && leg.duration) Object.assign(meta, { title: leg.title, artist: leg.artist, duration: leg.duration, thumbnail: leg.thumbnail });
    }
  }
  if (piped) {
    for (const s of piped.sources.slice(0, 3)) if (!sources.some((x) => x.url === s.url)) sources.push(s);
  }
  if (saavn) {
    for (const s of saavn.sources) if (!sources.some((x) => x.url === s.url)) sources.push(s);
  }
  if (inv) {
    for (const s of inv.sources) if (!sources.some((x) => x.url === s.url)) sources.push(s);
  }

  if (!sources.length) {
    return res.status(404).json({
      error: 'no playable stream found',
      hint: 'This track may be region-locked or removed. Try another result.',
      id, took: Date.now() - started,
    });
  }

  res.status(200).json({
    id,
    title: meta.title || (saavn && saavn.title) || '',
    artist: meta.artist || (saavn && saavn.artist) || '',
    duration: meta.duration || (saavn && saavn.duration) || 0,
    thumbnail: meta.thumbnail || (saavn && saavn.thumbnail) || '',
    sources: sources.slice(0, 8),
    took: Date.now() - started,
  });
};
