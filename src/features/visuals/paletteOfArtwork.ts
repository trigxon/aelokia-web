/**
 * Artwork palette loader — cached, CORS-safe cover colour extraction.
 *
 * Wraps the theme's `ArtworkPalette` extraction with a per-URL cache so
 * visual features (Beat Glow, lyric album-matching) can ask for "the
 * colours of the current cover" without re-decoding pixels. Covers load
 * with `crossOrigin='anonymous'` — the saavn/Audius CDNs send
 * `Access-Control-Allow-Origin: *`, so the canvas stays untainted; when a
 * host doesn't, we fall back to the neutral brand palette instead of
 * throwing.
 */
import { paletteFromPixels, type ArtworkPalette } from '$src/ui/theme/artworkPalette';

const cache = new Map<string, ArtworkPalette>();
const inflight = new Map<string, Promise<ArtworkPalette | null>>();
const MAX_CACHE = 60;

function extract(img: HTMLImageElement): ArtworkPalette | null {
  const size = 24; // tiny is plenty for hue statistics
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, size, size);
  const data = ctx.getImageData(0, 0, size, size).data;
  return paletteFromPixels(data);
}

function loadImg(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('artwork load failed'));
    img.src = url;
  });
}

export async function paletteOfArtwork(url: string): Promise<ArtworkPalette | null> {
  if (!url) return null;
  const hit = cache.get(url);
  if (hit) return hit;
  const existing = inflight.get(url);
  if (existing) return existing;
  const job = (async () => {
    try {
      const img = await loadImg(url);
      const palette = extract(img);
      if (palette) {
        if (cache.size >= MAX_CACHE) {
          const oldest = cache.keys().next().value;
          if (oldest !== undefined) cache.delete(oldest);
        }
        cache.set(url, palette);
        return palette;
      }
      return null;
    } catch {
      return null;
    } finally {
      inflight.delete(url);
    }
  })();
  inflight.set(url, job);
  return job;
}

/** Neutral violet stand-in for covers whose palette can't be read. */
export function fallbackPalette(): ArtworkPalette {
  return { primary: '#4c1d95', vibrant: '#8b5cf6', darkMuted: '#1e1b4b', light: '#c4b5fd' };
}
