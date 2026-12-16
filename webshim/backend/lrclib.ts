/**
 * LRCLIB client — synced lyrics for AELOKIA Web.
 *
 * LRCLIB (lrclib.net) is a free, open, CORS-enabled lyrics database.
 * The exact result contract mirrors the desktop backend's `lyrics_fetch`
 * response so the untouched karaoke lyrics UI renders natively.
 */

export interface BackendLyricsResult {
  lines?: Array<{
    timeMs?: number;
    durationMs?: number;
    text?: string;
    transliteration?: string;
    agent?: string;
    syllables?: Array<{
      timeMs?: number;
      durationMs?: number;
      text?: string;
      isBackground?: boolean;
    }>;
  }>;
  plainLyrics?: string;
  isSynced?: boolean;
  isWordSynced?: boolean;
  isInstrumental?: boolean;
  source?: string;
}

interface LrcLibHit {
  id: number;
  trackName: string;
  artistName: string;
  albumName?: string;
  duration?: number;
  instrumental?: boolean;
  plainLyrics?: string | null;
  syncedLyrics?: string | null;
}

const LRCLIB = 'https://lrclib.net/api';

function parseLrcLineTime(tag: string): number | null {
  const m = tag.match(/^(\d{1,2}):(\d{1,2})(?:[.:](\d{1,3}))?$/);
  if (!m) return null;
  const min = Number(m[1]);
  const sec = Number(m[2]);
  const fracRaw = m[3] ?? '0';
  const frac = Number(fracRaw) / 10 ** fracRaw.length;
  return Math.round((min * 60 + sec + frac) * 1000);
}

/** Parse an LRC document (possibly with enhanced word timings) into backend lines. */
export function parseLrc(lrc: string): NonNullable<BackendLyricsResult['lines']> {
  const lines: NonNullable<BackendLyricsResult['lines']> = [];
  const rawLines = lrc.split(/\r?\n/);
  for (const raw of rawLines) {
    const timeTags = [...raw.matchAll(/\[(\d{1,2}:\d{1,2}(?:[.:]\d{1,3})?)\]/g)];
    const text = raw.replace(/\[[^\]]*\]/g, '').trim();
    if (timeTags.length === 0) continue;
    for (const tag of timeTags) {
      const timeMs = parseLrcLineTime(tag[1]);
      if (timeMs === null) continue;
      let syllables: NonNullable<BackendLyricsResult['lines']>[number]['syllables'];
      // Enhanced LRC word timing: <mm:ss.xx> inside the line text.
      const wordMatches = [...text.matchAll(/<(\d{1,2}:\d{1,2}(?:[.:]\d{1,3})?)>([^<]*)/g)];
      if (wordMatches.length > 1) {
        syllables = [];
        for (let i = 0; i < wordMatches.length; i++) {
          const startMs = parseLrcLineTime(wordMatches[i][1]);
          if (startMs === null) continue;
          const nextMs =
            i + 1 < wordMatches.length ? parseLrcLineTime(wordMatches[i + 1][1]) : null;
          const wordText = wordMatches[i][2];
          if (!wordText) continue;
          syllables.push({
            timeMs: startMs,
            durationMs: Math.max(120, (nextMs ?? startMs + 500) - startMs),
            text: wordText,
          });
        }
      }
      lines.push({
        timeMs,
        text,
        ...(syllables && syllables.length > 1 ? { syllables } : {}),
      });
    }
  }
  lines.sort((a, b) => (a.timeMs ?? 0) - (b.timeMs ?? 0));
  // Fill in per-line durations from the next cue.
  for (let i = 0; i < lines.length; i++) {
    const next = lines[i + 1];
    lines[i].durationMs = Math.max(
      900,
      (next?.timeMs ?? (lines[i].timeMs ?? 0) + 4000) - (lines[i].timeMs ?? 0)
    );
  }
  return lines;
}

function hitToResult(hit: LrcLibHit): BackendLyricsResult {
  if (hit.instrumental) {
    return { isInstrumental: true, isSynced: false, isWordSynced: false, source: 'LRCLIB', lines: [] };
  }
  if (hit.syncedLyrics) {
    const lines = parseLrc(hit.syncedLyrics);
    const wordSynced = lines.some((l) => (l.syllables?.length ?? 0) > 1);
    return {
      lines,
      plainLyrics: hit.plainLyrics ?? undefined,
      isSynced: true,
      isWordSynced: wordSynced,
      source: 'LRCLIB',
    };
  }
  return {
    plainLyrics: hit.plainLyrics ?? '',
    isSynced: false,
    isWordSynced: false,
    source: 'LRCLIB',
    lines: (hit.plainLyrics ?? '')
      .split(/\r?\n/)
      .filter((l) => l.trim().length > 0)
      .map((text) => ({ timeMs: 0, durationMs: 0, text })),
  };
}

function scoreHit(hit: LrcLibHit, title: string, artist: string, durationSec: number): number {
  let score = 0;
  if (hit.trackName.toLowerCase() === title.toLowerCase()) score += 4;
  else if (hit.trackName.toLowerCase().includes(title.toLowerCase())) score += 2;
  if (hit.artistName.toLowerCase().includes(artist.toLowerCase())) score += 3;
  if (durationSec > 0 && hit.duration && Math.abs(hit.duration - durationSec) <= 2) score += 4;
  else if (durationSec > 0 && hit.duration && Math.abs(hit.duration - durationSec) <= 6) score += 1;
  if (hit.syncedLyrics) score += 2;
  return score;
}

/** Strip remix/feat/parenthetical decorations: "Song (Zaza Remix) - Radio Edit" → "song". */
function normalizeTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/\b(remix|radio edit|extended edit|instrumental|cover|rerecorded|sped up|slowed|version|edit|mix|bootleg|flip|vip|original|audio|lyrics?|hq|official video|mv)\b/g, ' ')
    .replace(/\b(feat|ft|featuring|with|prod|x)\b.*$/g, ' ')
    .replace(/[-–|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function titleMatches(searched: string, hitTitle: string): number {
  const a = normalizeTitle(searched);
  const b = normalizeTitle(hitTitle);
  if (!a || !b) return 0;
  if (a === b) return 4;
  if (a.includes(b) || b.includes(a)) return 2;
  return 0;
}

/**
 * Fetch the best-matching lyrics for a track. Mirrors the desktop flow:
 * exact `/api/get` first, then fuzzy `/api/search` (title + artist), then a
 * title-only search so covers and remixes get the base song's real lyrics.
 */
export async function lrclibFetch(opts: {
  title: string;
  artist: string;
  album?: string | null;
  durationSec?: number | null;
  wordByWord?: boolean;
}): Promise<BackendLyricsResult | null> {
  const { title, artist, album, durationSec } = opts;
  if (!title) return null;

  const tryExact = async (): Promise<BackendLyricsResult | null> => {
    const params = new URLSearchParams({
      track_name: title,
      artist_name: artist || 'Unknown',
    });
    if (album) params.set('album_name', album);
    if (durationSec && durationSec > 0) params.set('duration', String(Math.round(durationSec)));
    try {
      const res = await fetch(`${LRCLIB}/get?${params.toString()}`);
      if (res.ok) {
        const hit = (await res.json()) as LrcLibHit;
        return hitToResult(hit);
      }
    } catch {
      /* fall through to search */
    }
    return null;
  };

  const trySearch = async (
    query: string,
    scoreTitle: string,
    loose: boolean
  ): Promise<BackendLyricsResult | null> => {
    const params = new URLSearchParams({ q: query });
    try {
      const res = await fetch(`${LRCLIB}/search?${params.toString()}`);
      if (!res.ok) return null;
      const hits = (await res.json()) as LrcLibHit[];
      if (!Array.isArray(hits) || hits.length === 0) return null;
      const ranked = hits
        .map((h) => {
          let s: number;
          if (loose) {
            // Title-only pass (covers/remixes): the base song's lyrics apply.
            s = titleMatches(scoreTitle, h.trackName) * 2;
            if ((durationSec ?? 0) > 0 && h.duration) {
              const diff = Math.abs(h.duration - (durationSec ?? 0));
              if (diff <= 3) s += 5;
              else if (diff <= 12) s += 2;
              else if (diff > 45) s -= 3;
            }
          } else {
            s = scoreHit(h, title, artist || '', durationSec ?? 0);
          }
          if (h.syncedLyrics) s += 1;
          return { h, s };
        })
        .sort((a, b) => b.s - a.s);
      const best = ranked[0];
      // Tight pass needs a real match; loose pass needs the title to match.
      if (!best || best.s < (loose ? 5 : 4)) return null;
      return hitToResult(best.h);
    } catch {
      return null;
    }
  };

  const exact = await tryExact();
  if (exact && (exact.isInstrumental || (exact.lines && exact.lines.length > 0))) return exact;
  const tight = await trySearch(`${title} ${artist}`.trim(), title, false);
  if (tight && (tight.isInstrumental || (tight.lines && tight.lines.length > 0))) return tight;
  // Loose passes: covers & remixes may carry a different artist in the title
  // ("Song - Other Artist Remix"), so retry with progressively shorter titles.
  let looseTitle = normalizeTitle(title) || title;
  for (let attempt = 0; attempt < 3 && looseTitle; attempt++) {
    const loose = await trySearch(looseTitle, looseTitle, true);
    if (loose) return loose;
    const words = looseTitle.split(' ');
    if (words.length <= 1) break;
    words.pop();
    looseTitle = words.join(' ').trim();
  }
  return null;
}
