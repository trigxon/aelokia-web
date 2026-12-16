/**
 * Listening stats — the browser equivalent of the desktop's on-device
 * analytics. Plays are logged into IndexedDB and served back in the exact
 * `PlayLog` shape the frontend stats engine computes from.
 */
import { idbAll, idbClear, idbDelete, idbGet, idbPut, STORE } from './idb';

export interface PlayRow {
  key: string;
  title: string;
  artist: string;
  album: string;
  durationSec: number;
  atSec: number;
}

function rowKey(atSec: number, title: string): string {
  return `${atSec}|${title}`;
}

class StatsEngine {
  /** Log a play (deduplicated per second). */
  async notePlay(p: {
    title: string;
    artist: string;
    album: string;
    durationSec: number;
    atSec: number;
    completed: boolean;
  }): Promise<void> {
    const row: PlayRow = {
      key: rowKey(p.atSec, p.title),
      title: p.title,
      artist: p.artist,
      album: p.album,
      durationSec: Math.max(1, p.durationSec || 210),
      atSec: p.atSec,
    };
    await idbPut(STORE.PLAYLOG, row).catch(() => undefined);
  }

  /** The exact `PlayLog` contract the frontend stats engine expects. */
  async playLog(): Promise<{
    tracks: [string, string, string][];
    track: number[];
    at: number[];
    dur: number[];
  } | null> {
    const rows = await idbAll<PlayRow>(STORE.PLAYLOG).catch(() => [] as PlayRow[]);
    if (rows.length === 0) return { tracks: [], track: [], at: [], dur: [] };
    rows.sort((a, b) => a.atSec - b.atSec);
    // Compact play rows into the deduplicated track table the log indexes.
    const trackKeys: string[] = [];
    const trackIndex = new Map<string, number>();
    const tracks: [string, string, string][] = [];
    const track: number[] = [];
    const at: number[] = [];
    const dur: number[] = [];
    for (const row of rows) {
      const key = `${row.title}\0${row.artist}`;
      let idx = trackIndex.get(key);
      if (idx === undefined) {
        idx = trackKeys.length;
        trackKeys.push(key);
        trackIndex.set(key, idx);
        tracks.push([row.title, row.artist, row.album]);
      }
      track.push(idx);
      at.push(row.atSec);
      dur.push(row.durationSec);
    }
    return { tracks, track, at, dur };
  }

  /** `stats_track_genres` — genre per unique track, matched from Audius on demand. */
  async trackGenres(args: { tracks: Array<[string, string, string]> }): Promise<(string | null)[]> {
    const rows = await idbAll<PlayRow>(STORE.PLAYLOG).catch(() => [] as PlayRow[]);
    const genreByKey = new Map<string, string>();
    const genreRows = await idbAll<{ key: string; genre: string }>(STORE.KV).catch(() => []);
    for (const g of genreRows) if (g.key?.startsWith('genre:')) genreByKey.set(g.key.slice(7), g.genre);
    return (args.tracks ?? []).map(([title, artist]) => {
      const hit = rows.find((r) => r.title === title && r.artist === artist);
      return hit ? (genreByKey.get(`${title}\0${artist}`) ?? null) : null;
    });
  }

  async rememberGenre(title: string, artist: string, genre: string): Promise<void> {
    await idbPut(STORE.KV, { key: `genre:${title}\0${artist}`, genre }).catch(() => undefined);
  }

  /** `stats_compute_listening` — top tracks/artists/albums + recent plays with artwork. */
  async computeListening(args: { period: string }): Promise<{
    recentPlays?: Array<{ title: string; artist: string; artworkUrl: string; atSec: number; durationSec: number }>;
    topTracks?: Array<{ name: string; artist: string; artworkUrl: string }>;
    topArtists?: Array<{ name: string; artworkUrl: string }>;
    topAlbums?: Array<{ name: string; artist: string; artworkUrl: string }>;
  } | null> {
    const rows = await idbAll<PlayRow>(STORE.PLAYLOG).catch(() => [] as PlayRow[]);
    const periodDays: Record<string, number> = {
      today: 1,
      week: 7,
      month: 30,
      year: 365,
      allTime: 36500,
    };
    const days = periodDays[args.period] ?? 7;
    const cutoff = Date.now() / 1000 - days * 86400;
    const artworkRows = await idbAll<{ key: string; artworkUrl: string }>(STORE.KV).catch(() => []);
    const artworkByKey = new Map<string, string>();
    for (const a of artworkRows) if (a.key?.startsWith('art:')) artworkByKey.set(a.key.slice(4), a.artworkUrl);
    const scoped = rows.filter((r) => r.atSec >= cutoff);
    const recent = scoped
      .sort((a, b) => b.atSec - a.atSec)
      .slice(0, 40)
      .map((r) => ({
        title: r.title,
        artist: r.artist,
        artworkUrl: artworkByKey.get(`${r.title}\0${r.artist}`) ?? '',
        atSec: r.atSec,
        durationSec: r.durationSec,
      }));
    const playCounts = new Map<string, { name: string; artist: string; plays: number }>();
    const artistCounts = new Map<string, number>();
    const albumCounts = new Map<string, { name: string; artist: string; plays: number }>();
    for (const r of scoped) {
      const k = `${r.title}\0${r.artist}`;
      const t = playCounts.get(k) ?? { name: r.title, artist: r.artist, plays: 0 };
      t.plays += 1;
      playCounts.set(k, t);
      artistCounts.set(r.artist, (artistCounts.get(r.artist) ?? 0) + 1);
      if (r.album) {
        const ak = `${r.album}\0${r.artist}`;
        const al = albumCounts.get(ak) ?? { name: r.album, artist: r.artist, plays: 0 };
        al.plays += 1;
        albumCounts.set(ak, al);
      }
    }
    const byPlays = (a: { plays: number }, b: { plays: number }) => b.plays - a.plays;
    const topTracks = [...playCounts.values()].sort(byPlays).slice(0, 24).map((t) => ({
      name: t.name,
      artist: t.artist,
      artworkUrl: artworkByKey.get(`${t.name}\0${t.artist}`) ?? '',
    }));
    const topArtists = [...artistCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 24)
      .map(([name]) => ({ name, artworkUrl: '' }));
    const topAlbums = [...albumCounts.values()].sort(byPlays).slice(0, 24).map((a) => ({
      name: a.name,
      artist: a.artist,
      artworkUrl: '',
    }));
    return { recentPlays: recent, topTracks, topArtists, topAlbums };
  }

  async rememberArtwork(title: string, artist: string, artworkUrl: string): Promise<void> {
    if (!artworkUrl) return;
    await idbPut(STORE.KV, { key: `art:${title}\0${artist}`, artworkUrl }).catch(() => undefined);
  }

  async statsCount(): Promise<{ plays: number; tracks: number; artists: number } | null> {
    const rows = await idbAll<PlayRow>(STORE.PLAYLOG).catch(() => [] as PlayRow[]);
    return {
      plays: rows.length,
      tracks: new Set(rows.map((r) => r.title)).size,
      artists: new Set(rows.map((r) => r.artist)).size,
    };
  }

  async clear(): Promise<void> {
    await idbClear(STORE.PLAYLOG).catch(() => undefined);
    const kvRows = await idbAll<{ key: string }>(STORE.KV).catch(() => []);
    for (const r of kvRows) {
      if (r.key?.startsWith('genre:') || r.key?.startsWith('art:')) {
        await idbDelete(STORE.KV, r.key).catch(() => undefined);
      }
    }
  }

  async recentPlays(limit = 20): Promise<PlayRow[]> {
    const rows = await idbAll<PlayRow>(STORE.PLAYLOG).catch(() => [] as PlayRow[]);
    return rows.sort((a, b) => b.atSec - a.atSec).slice(0, limit);
  }

  /** True listening history for the History page (`yt_swr_history` data source). */
  async historyRows(limit = 200): Promise<PlayRow[]> {
    const rows = await idbAll<PlayRow>(STORE.PLAYLOG).catch(() => [] as PlayRow[]);
    return rows.sort((a, b) => b.atSec - a.atSec).slice(0, limit);
  }
}

export const stats = new StatsEngine();
