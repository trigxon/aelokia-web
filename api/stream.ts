/**
 * Aelokia web — audio stream resolver.
 *
 * Port of the Android app's stream resolution chain:
 *  1. InnerTube /player with the IOS client (audio-only formats, no PO token)
 *  2. Piped public instances as cross-origin fallback providers
 *
 * Aelokia engineering preserved:
 *  - shared in-flight request joining (activeStreamRequests port)
 *  - stream cache with TTL + entry cap (streamCache port)
 *  - provider cooldown on playback failure (failedClientsUntil / 60s port)
 *  - reportPlaybackFailure flow via ?avoid=<provider>&refresh=1
 *
 * GET /api/stream?videoId=<id>[&refresh=1][&avoid=provider]
 */

const UA_FIREFOX =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0';
const FALLBACK_KEY = 'AIzaSyC9XL3ZjWddXya6X74dJoCTL-WEYFDNX30';
const IOS_UA = 'com.google.ios.youtube/20.26.4 (iPhone16,2; U; CPU iOS 18_3 like Mac OS X)';
const IOS_CLIENT = {
  clientName: 'IOS',
  clientVersion: '20.26.4',
  deviceMake: 'Apple',
  deviceModel: 'iPhone16,2',
  osName: 'iPhone',
  osVersion: '18.3.22D15',
  hl: 'en',
  gl: 'US',
};

const PIPED_INSTANCES = [
  'https://pipedapi.kavin.rocks',
  'https://pipedapi.adminforge.de',
  'https://api.piped.private.coffee',
  'https://pipedapi.drgns.space',
  'https://piped-api.lunar.icu',
];

const STREAM_TTL_MS = 45 * 60 * 1000;
const MAX_CACHE_ENTRIES = 64; // Aelokia MAX_STREAM_CACHE_ENTRIES
const CLIENT_COOLDOWN_MS = 60_000; // Aelokia CLIENT_COOLDOWN_MS

const streamCache = new Map<string, { res: any; at: number }>();
const activeRequests = new Map<string, Promise<any>>(); // SharedStreamRequest port
const failedProvidersUntil = new Map<string, number>();

function providerCooling(name: string): boolean {
  const until = failedProvidersUntil.get(name) ?? 0;
  return Date.now() < until;
}

function markProviderFailed(name: string) {
  failedProvidersUntil.set(name, Date.now() + CLIENT_COOLDOWN_MS);
}

function hiRes(url: string): string {
  return url
    .replace(/=s\d+(-c)?$/, '=s544$1')
    .replace(/\/w\d+-h\d+\//, '/w544-h544/');
}

function bestAudioFormat(formats: any[]): any | null {
  if (!formats?.length) return null;
  const audio = formats.filter(
    (f: any) => typeof f?.mimeType === 'string' && f.mimeType.startsWith('audio/') && f.url,
  );
  if (!audio.length) return null;
  // Prefer AAC/mp4 (broadest browser support), then highest bitrate.
  const mp4 = audio.filter((f: any) => f.mimeType.startsWith('audio/mp4'));
  const pool = mp4.length ? mp4 : audio;
  return pool.sort((a, b) => (b.bitrate ?? 0) - (a.bitrate ?? 0))[0];
}

function expiresAtFrom(url: string): number {
  try {
    const u = new URL(url);
    const exp = Number(u.searchParams.get('expire'));
    if (exp > 0) return exp * 1000;
  } catch {
    /* ignore */
  }
  return Date.now() + 30 * 60 * 1000;
}

async function resolveViaInnerTube(videoId: string): Promise<any> {
  const r = await fetch(
    `https://music.youtube.com/youtubei/v1/player?key=${FALLBACK_KEY}&prettyPrint=false`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': IOS_UA,
        'X-YouTube-Client-Name': '5',
        'X-YouTube-Client-Version': IOS_CLIENT.clientVersion,
      },
      body: JSON.stringify({
        context: { client: IOS_CLIENT },
        videoId,
        contentCheckOk: true,
        racyCheckOk: true,
      }),
      signal: AbortSignal.timeout(10_000),
    },
  );
  if (!r.ok) throw new Error(`player HTTP ${r.status}`);
  const j: any = await r.json();

  const status = j?.playabilityStatus?.status;
  if (status !== 'OK') {
    throw new Error(`playability ${status ?? 'unknown'}`);
  }
  const fmt = bestAudioFormat(j?.streamingData?.adaptiveFormats);
  if (!fmt?.url) throw new Error('no audio format');

  const vd = j?.videoDetails ?? {};
  let title: string = vd?.title ?? '';
  let artist: string = vd?.author ?? '';
  if (artist.endsWith(' - Topic')) artist = artist.slice(0, -8).trim();
  if (title.includes(' - ') && (artist === 'YouTube Music' || !artist)) {
    const parts = title.split(' - ', 2);
    artist = parts[0].trim();
    title = parts[1].trim();
  }
  const thumbs = vd?.thumbnail?.thumbnails ?? [];
  const artworkUrl = thumbs.length
    ? hiRes(thumbs[thumbs.length - 1].url ?? '')
    : `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

  return {
    url: fmt.url,
    mimeType: fmt.mimeType,
    bitrate: fmt.bitrate ?? null,
    itag: fmt.itag ?? null,
    provider: 'innertube-ios',
    expiresAt: expiresAtFrom(fmt.url),
    durationSeconds: Number(vd?.lengthSeconds) || null,
    title: title || null,
    artist: artist || null,
    artworkUrl,
  };
}

async function resolveViaPiped(videoId: string, avoid: string): Promise<any> {
  for (const base of PIPED_INSTANCES) {
    const provider = `piped:${new URL(base).host}`;
    if (provider === avoid || providerCooling(provider)) continue;
    try {
      const r = await fetch(`${base}/streams/${videoId}`, {
        headers: { 'User-Agent': UA_FIREFOX, Accept: 'application/json' },
        signal: AbortSignal.timeout(7_000),
      });
      if (!r.ok) continue;
      const j: any = await r.json();
      if (j?.error || !j?.audioStreams?.length) continue;

      const mp4 = j.audioStreams.filter((s: any) => String(s?.mimeType ?? '').startsWith('audio/mp4'));
      const pool = (mp4.length ? mp4 : j.audioStreams).sort(
        (a: any, b: any) => (b.bitrate ?? 0) - (a.bitrate ?? 0),
      );
      const chosen = pool[0];
      if (!chosen?.url) continue;

      return {
        url: chosen.url,
        mimeType: chosen.mimeType ?? 'audio/mp4',
        bitrate: chosen.bitrate ?? null,
        itag: chosen.itag ?? null,
        provider,
        expiresAt: Date.now() + 30 * 60 * 1000,
        durationSeconds: Number(j?.duration) || null,
        title: j?.title ?? null,
        artist: (j?.uploader ?? '').replace(/\s*-\s*Topic$/i, '').trim() || null,
        artworkUrl: j?.thumbnailUrl ?? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
      };
    } catch {
      markProviderFailed(provider);
    }
  }
  throw new Error('all providers failed');
}

async function resolveStream(videoId: string, avoid: string, refresh: boolean): Promise<any> {
  const wantInnerTube = avoid !== 'innertube-ios' && !providerCooling('innertube-ios');
  if (wantInnerTube) {
    try {
      return await resolveViaInnerTube(videoId);
    } catch {
      markProviderFailed('innertube-ios');
    }
  }
  return resolveViaPiped(videoId, avoid);
}

export default async function handler(req: any, res: any) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'no-store');

  const videoId = String(req?.query?.videoId ?? '');
  if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) {
    res.status(400).json({ error: 'bad videoId' });
    return;
  }
  const refresh = req.query?.refresh === '1';
  const avoid = String(req.query?.avoid ?? '');

  if (!refresh && !avoid) {
    const hit = streamCache.get(videoId);
    if (hit && Date.now() - hit.at < STREAM_TTL_MS) {
      streamCache.delete(videoId);
      streamCache.set(videoId, hit);
      res.status(200).json({ ...hit.res, cached: true });
      return;
    }
  }

  // Join a resolve already in flight (Aelokia SharedStreamRequest port).
  const key = `${videoId}|${refresh ? 'r' : ''}|${avoid}`;
  let pending = activeRequests.get(key);
  if (!pending) {
    pending = resolveStream(videoId, avoid, refresh);
    activeRequests.set(key, pending);
  }

  try {
    const out = await pending;
    streamCache.delete(videoId); // LRU refresh
    if (streamCache.size >= MAX_CACHE_ENTRIES) {
      streamCache.delete(streamCache.keys().next().value);
    }
    streamCache.set(videoId, { res: out, at: Date.now() });
    res.status(200).json(out);
  } catch (e: any) {
    res.status(502).json({ error: 'resolve failed', detail: String(e?.message ?? e) });
  } finally {
    activeRequests.delete(key);
  }
}
