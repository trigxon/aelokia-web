/**
 * api/yt-audio.ts — CORS + range-chunked media proxy.
 *
 * LastWave-Native's ChunkedRangeDataSource runs bounded 512 KiB–2 MiB range
 * requests against googlevideo so token-free stream URLs survive for a whole
 * song (open-ended ranges are what get cut mid-playback). This is that data
 * source ported to the server side: the browser's Range requests pass
 * through, capped to 2 MiB per hop, and the response ships with permissive
 * CORS headers so the app's Web Audio graph (EQ, spectrum, loudness) works
 * on media that would otherwise be cross-origin-tainted.
 *
 * GET /api/yt-audio?u=<encoded googlevideo/youtube media URL>
 */
import type { Req, Res } from './_types';

const ALLOWED_HOST_RE = /(^|\.)(googlevideo\.com|youtube\.com|youtube-nocookie\.com|ytimg\.com|googleusercontent\.com|ggpht\.com)$/;

/** Cap each upstream range hop at 2 MiB (Native uses 512 KiB for its weakest clients). */
const MAX_HOP_BYTES = 2 * 1024 * 1024;

const WEB_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0';

type UrlReq = Req & { url?: string };
type WriteRes = Res & {
  write?: (chunk: unknown) => boolean;
  flushHeaders?: () => void;
  writableEnded?: boolean;
  destroyed?: boolean;
};

function cors(res: Res): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,HEAD,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Range');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Type,Content-Length,Content-Range,Accept-Ranges,ETag');
}

export const config = { runtime: 'nodejs' };

export default async function handler(req: UrlReq, res: WriteRes): Promise<void> {
  if (req.method === 'OPTIONS') {
    res.status(204);
    cors(res);
    res.end('');
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.status(405);
    cors(res);
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: 'GET only' }));
    return;
  }
  const url = (req as UrlReq).url ?? '';
  const qs = url.includes('?') ? url.slice(url.indexOf('?') + 1) : '';
  const raw = new URLSearchParams(qs).get('u') ?? '';
  let target: URL;
  try {
    target = new URL(raw);
  } catch {
    res.status(400);
    cors(res);
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: 'bad url' }));
    return;
  }
  if (target.protocol !== 'https:' || !ALLOWED_HOST_RE.test(target.hostname)) {
    res.status(403);
    cors(res);
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: 'host not allowed' }));
    return;
  }

  // Bound the range to a 2 MiB hop so upstream never sees an open-ended read.
  const clientRange = req.headers['range'];
  let outboundRange = '';
  if (typeof clientRange === 'string' && clientRange) {
    const m = clientRange.match(/^bytes=(\d+)-(\d*)$/);
    if (m) {
      const start = Number(m[1]);
      const end = m[2] === '' ? start + MAX_HOP_BYTES - 1 : Math.min(Number(m[2]), start + MAX_HOP_BYTES - 1);
      outboundRange = `bytes=${start}-${end}`;
    } else {
      outboundRange = clientRange;
    }
  }

  try {
    // googlevideo 302-redirects to the nearest edge node. Follow it MANUALLY:
    // fetch()'s automatic redirect follow drops Range on cross-origin hops
    // (undici treats it as a restricted header re-origin), which turns range
    // requests into full-file reads that stall and time out.
    let hopUrl: URL = target;
    let upstream: Response | null = null;
    for (let i = 0; i < 3; i++) {
      const headers: Record<string, string> = {
        Accept: 'audio/*,*/*;q=0.8',
        'User-Agent': WEB_UA,
        'Accept-Encoding': 'identity',
      };
      if (outboundRange) headers.Range = outboundRange;
      upstream = await fetch(hopUrl, { headers, redirect: 'manual', signal: AbortSignal.timeout(12_000) });
      if (upstream.status >= 300 && upstream.status < 400) {
        const loc = upstream.headers.get('location');
        if (!loc) break;
        hopUrl = new URL(loc, hopUrl);
        continue;
      }
      break;
    }
    if (!upstream) throw new Error('no upstream response');
    // Report the upstream status verbatim (206 partial, 200 full, or 403 expiry).
    res.status(upstream.status);
    cors(res);
    const ct = upstream.headers.get('content-type');
    if (ct) res.setHeader('Content-Type', ct);
    const copy = (name: string): void => {
      const v = upstream.headers.get(name);
      if (v) res.setHeader(name, v);
    };
    copy('content-length');
    copy('content-range');
    copy('accept-ranges');
    copy('etag');
    // Stream URLs are stable until their `expire` param (hours); cache at the edge.
    res.setHeader('Cache-Control', 'public, max-age=3600, stale-while-revalidate=600');
    if (req.method === 'HEAD') {
      res.end('');
      return;
    }
    if (upstream.body) {
      const writer = (res as WriteRes).write;
      if (typeof writer === 'function') {
        // Send headers early so the edge opens the response path before the
        // body arrives — cross-region (iad1 fn → hkg1 edge) body streaming
        // stalls when headers wait for the first chunk.
        res.flushHeaders?.();
        for await (const chunk of upstream.body) {
          if (res.writableEnded || res.destroyed) return;
          writer(chunk);
        }
      } else {
        const buf = new Uint8Array(await upstream.arrayBuffer());
        res.end(Buffer.from(buf).toString('binary'));
      }
    }
    res.end();
  } catch {
    res.status(502);
    cors(res);
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: 'upstream failed' }));
  }
}
