// ============================================================
// Aelokia — Audio proxy (fallback leg)
// ------------------------------------------------------------
// Streams upstream audio bytes through our function with Range
// support (seeking works). Only used when a direct URL is
// blocked/CORS-walled in the user's browser.
//
// Fixes vs v1:
//   * Upstream timeout only guards the HEADERS phase — the byte
//     stream itself is never cut (v1 aborted >15s songs!).
//   * Whitelist expanded: googlevideo, saavncdn/jiosaavn,
//     pipedproxy hosts, and Invidious /videoplayback paths.
//   * One retry on 403/429/5xx upstream.
// ============================================================
'use strict';

const ALLOWED = [
  /(^|\.)googlevideo\.com$/i,
  /(^|\.)saavncdn\.com$/i,
  /(^|\.)jiosaavn\.com$/i,
  /(^|\.)akamaized\.net$/i,
  /^pipedproxy\./i,
  /(^|\.)piped\.[a-z]+$/i,
  /^yewtu\.be$/i,
  /(^|\.)invidious\.[a-z.]+$/i,
  /(^|\.)protokolla\.fi$/i,
  /(^|\.)chocolatemoo53\.com$/i,
  /(^|\.)nadeko\.net$/i,
  /(^|\.)nerdvpn\.de$/i,
];

function hostAllowed(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:') return false;
    const host = u.hostname;
    if (/invidious|protokolla|chocolatemoo53|nadeko/i.test(host) || /^yewtu\.be$/i.test(host)) {
      return /^\/(videoplayback|latest_version)/.test(u.pathname);
    }
    return ALLOWED.some((re) => re.test(host));
  } catch (e) {
    return false;
  }
}

async function upstream(rawUrl, req, timeoutMs) {
  const headers = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    Accept: '*/*',
  };
  if (req.headers.range) headers.Range = req.headers.range;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(rawUrl, { headers, signal: ctrl.signal, redirect: 'follow' });
  } finally {
    clearTimeout(timer);
  }
}

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'public, max-age=3600');

  const rawUrl = String(req.query.url || '');
  if (!hostAllowed(rawUrl)) {
    return res.status(403).json({ error: 'forbidden host' });
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return res.status(405).json({ error: 'method not allowed' });
  }

  let up;
  try {
    up = await upstream(rawUrl, req, 12000);
    if ((up.status === 403 || up.status === 429 || up.status >= 500) && req.headers.range) {
      up.body && up.body.cancel && up.body.cancel();
      up = await upstream(rawUrl, req, 12000); // one retry
    }
  } catch (e) {
    return res.status(502).json({ error: 'proxy fetch failed' });
  }

  res.setHeader('Content-Type', up.headers.get('content-type') || 'audio/mp4');
  const cl = up.headers.get('content-length');
  if (cl) res.setHeader('Content-Length', cl);
  const cr = up.headers.get('content-range');
  if (cr) res.setHeader('Content-Range', cr);
  res.setHeader('Accept-Ranges', 'bytes');
  res.status(up.status);

  if (req.method === 'HEAD' || !up.body) {
    return res.end();
  }
  try {
    const reader = up.body.getReader();
    let streamError = null;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      res.write(Buffer.from(value));
    }
    return res.end();
  } catch (e) {
    // Client disconnected or upstream died mid-stream; end cleanly.
    try { res.end(); } catch (_) {}
    return;
  }
};
