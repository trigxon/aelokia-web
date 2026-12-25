/**
 * api/saavn.ts — JioSaavn mirror proxy with CORS.
 *
 * The browser backend (webshim/backend/saavn.ts) calls the public jiosaavn
 * mirror APIs directly, but those mirrors send no Access-Control-Allow-Origin
 * header, so every browser-side saavn call fails CORS in production — the
 * real root cause behind "many songs don't play". This serverless route
 * proxies the same mirrors and adds permissive CORS, so the browser gets a
 * same-origin path: /api/saavn?path=/search/songs&query=...
 *
 * GET /api/saavn?path=<url-encoded mirror path>&<mirror params>
 */
import type { Req, Res } from './_types';

const MIRRORS = [
  'https://jiosaavn-api-2.vercel.app',
  'https://saavn.me',
  'https://jiosaavn-api-privatecvc2.vercel.app',
  'https://saavnapi.me',
];

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0';

function cors(res: Res): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=1800');
}

export const config = { runtime: 'nodejs' };

export default async function handler(req: Req & { url?: string }, res: Res): Promise<void> {
  cors(res);
  if (req.method === 'OPTIONS') { res.status(204); res.end(''); return; }
  if (req.method !== 'GET') {
    res.status(405);
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: 'GET only' }));
    return;
  }
  const qs = (req.url ?? '').includes('?') ? (req.url as string).slice((req.url as string).indexOf('?') + 1) : '';
  const p = new URLSearchParams(qs);
  const path = p.get('path') ?? '';
  if (!path.startsWith('/') || path.includes('..')) {
    res.status(400);
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: 'invalid path' }));
    return;
  }
  p.delete('path');
  const query = p.toString();

  for (const base of MIRRORS) {
    try {
      const href = `${base}${path}${query ? (path.includes('?') ? '&' : '?') + query : ''}`;
      const r = await fetch(href, {
        headers: { Accept: 'application/json', 'User-Agent': UA },
        signal: AbortSignal.timeout(12000),
      });
      if (!r.ok) continue;
      const text = await r.text();
      // Only JSON is relayed (the API is JSON-only; no binary passthrough).
      res.status(200);
      res.setHeader('Content-Type', 'application/json');
      res.end(text);
      return;
    } catch { /* next mirror */ }
  }
  res.status(502);
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({ error: 'saavn mirrors unreachable' }));
}
