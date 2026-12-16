/**
 * AELOKIA Web library — playlists, liked songs, downloads, search history,
 * exclusions, backup/restore and playlist import, persisted in IndexedDB.
 * Mirrors the desktop `commands::library` surface exactly.
 */
import { audius, mapTrack, streamUrl } from './audius';
import { idbAll, idbClear, idbDelete, idbGet, idbPut, STORE, lsGet, lsSet } from './idb';
import { stats } from './stats';

export interface BackendStoredTrack {
  name: string;
  artist: string;
  artworkUrl?: string;
  videoId?: string;
  album?: string;
  durationSeconds?: number;
  playbackUrl?: string;
}

export interface BackendSavedPlaylist {
  id: number;
  title: string;
  subtitle?: string;
  mode?: string;
  tracks?: BackendStoredTrack[];
  isPinned?: boolean;
  customCoverUri?: string;
  updatedAt?: number;
}

export interface BackendDownloadEntry {
  key?: string;
  title?: string;
  artist?: string;
  status?: string;
  progress?: number;
  badge?: string;
  tagNote?: string | null;
  filePath?: string | null;
  error?: string | null;
  artworkUrl?: string;
  videoId?: string;
  trackKey?: string;
  sizeBytes?: number;
  localPath?: string;
}

export function downloadEntryKey(title: string, artist: string): string {
  return `${artist.toLowerCase().trim()}|${title.toLowerCase().trim()}`;
}

function storedKey(t: { title: string; artist: string }): string {
  return `${t.title.toLowerCase()}|${t.artist.toLowerCase()}`;
}

class Library {
  private async nextPlaylistId(): Promise<number> {
    const rows = await this.allPlaylists();
    const max = rows.reduce((m, r) => Math.max(m, r.id), 0);
    return max + 1;
  }
  private async allPlaylists(): Promise<BackendSavedPlaylist[]> {
    const rows = await idbAll<BackendSavedPlaylist>(STORE.PLAYLISTS).catch(() => []);
    return rows.sort((a, b) => (a.mode === 'liked' ? -1 : b.mode === 'liked' ? 1 : a.id - b.id));
  }

  private async ensureLikedRow(): Promise<BackendSavedPlaylist> {
    const rows = await this.allPlaylists();
    const liked = rows.find((r) => r.mode === 'liked');
    if (liked) return liked;
    const row: BackendSavedPlaylist = { id: 0, title: 'Liked Songs', mode: 'liked', tracks: [], updatedAt: Date.now() };
    await idbPut(STORE.PLAYLISTS, row);
    return row;
  }

  private async putPlaylist(row: BackendSavedPlaylist): Promise<void> {
    await idbPut(STORE.PLAYLISTS, row);
  }

  private async findRow(id: number): Promise<BackendSavedPlaylist | undefined> {
    const rows = await this.allPlaylists();
    return rows.find((r) => r.id === id || (id === 0 && r.mode === 'liked'));
  }

  /* ─── playlists ─────────────────────────────────────────────── */

  async playlistsAll(): Promise<BackendSavedPlaylist[]> {
    await this.ensureLikedRow().catch(() => undefined);
    return this.allPlaylists();
  }

  async ensureLiked(): Promise<BackendSavedPlaylist> {
    return this.ensureLikedRow();
  }

  async likedKeys(): Promise<string[]> {
    const liked = await this.ensureLikedRow();
    return (liked.tracks ?? []).map((t) => storedKey({ title: t.name, artist: t.artist }));
  }

  async toggleLiked(args: { track: BackendStoredTrack }): Promise<boolean> {
    const row = await this.ensureLikedRow();
    const tracks = row.tracks ?? [];
    const key = storedKey({ title: args.track.name, artist: args.track.artist });
    const idx = tracks.findIndex((t) => storedKey({ title: t.name, artist: t.artist }) === key);
    if (idx >= 0) {
      tracks.splice(idx, 1);
      row.tracks = tracks;
      await this.putPlaylist(row);
      return false;
    }
    row.tracks = [args.track, ...tracks];
    await this.putPlaylist(row);
    return true;
  }

  async createPlaylist(args: { title: string }): Promise<BackendSavedPlaylist> {
    const id = await this.nextPlaylistId();
    const row: BackendSavedPlaylist = {
      id,
      title: (args.title || 'Untitled Playlist').trim(),
      mode: 'local',
      tracks: [],
      isPinned: false,
      updatedAt: Date.now(),
    };
    await this.putPlaylist(row);
    return row;
  }

  async renamePlaylist(args: { id: number; title: string }): Promise<void> {
    const row = await this.findRow(args.id);
    if (!row) return;
    row.title = args.title;
    row.updatedAt = Date.now();
    await this.putPlaylist(row);
  }

  async setPinned(args: { id: number; pinned: boolean }): Promise<void> {
    const row = await this.findRow(args.id);
    if (!row) return;
    row.isPinned = Boolean(args.pinned);
    await this.putPlaylist(row);
  }

  async setCustomCoverData(args: { id: number; dataUrl: string }): Promise<void> {
    const row = await this.findRow(args.id);
    if (!row) return;
    row.customCoverUri = args.dataUrl ?? '';
    await this.putPlaylist(row);
  }

  async deletePlaylist(args: { id: number }): Promise<void> {
    if (args.id === 0) return; // Liked Songs cannot be deleted
    await idbDelete(STORE.PLAYLISTS, args.id).catch(() => undefined);
  }

  async addTrackToPlaylist(args: { id: number; track: BackendStoredTrack }): Promise<boolean> {
    const row = await this.findRow(args.id);
    if (!row) return false;
    const tracks = row.tracks ?? [];
    const key = storedKey({ title: args.track.name, artist: args.track.artist });
    if (tracks.some((t) => storedKey({ title: t.name, artist: t.artist }) === key)) return true;
    tracks.push(args.track);
    row.tracks = tracks;
    row.updatedAt = Date.now();
    await this.putPlaylist(row);
    return true;
  }

  async removeTrackFromPlaylist(args: { id: number; trackKey: string }): Promise<void> {
    const row = await this.findRow(args.id);
    if (!row) return;
    row.tracks = (row.tracks ?? []).filter(
      (t) => storedKey({ title: t.name, artist: t.artist }) !== args.trackKey
    );
    row.updatedAt = Date.now();
    await this.putPlaylist(row);
  }

  async applyBatch(args: {
    id: number;
    add: BackendStoredTrack[];
    removeKeys: string[];
  }): Promise<void> {
    const row = await this.findRow(args.id);
    if (!row) return;
    const tracks = row.tracks ?? [];
    for (const key of args.removeKeys ?? []) {
      const idx = tracks.findIndex((t) => storedKey({ title: t.name, artist: t.artist }) === key);
      if (idx >= 0) tracks.splice(idx, 1);
    }
    for (const t of args.add ?? []) {
      const key = storedKey({ title: t.name, artist: t.artist });
      if (!tracks.some((e) => storedKey({ title: e.name, artist: e.artist }) === key)) {
        tracks.push(t);
      }
    }
    row.tracks = tracks;
    row.updatedAt = Date.now();
    await this.putPlaylist(row);
  }

  /* ─── search history ────────────────────────────────────────── */

  async searchHistoryLoad(args: { limit: number }): Promise<string[]> {
    const rows = await idbAll<{ key: string; query: string; at: number }>(STORE.SEARCHES).catch(() => []);
    return rows
      .sort((a, b) => b.at - a.at)
      .slice(0, args.limit ?? 12)
      .map((r) => r.query);
  }

  async searchHistoryPush(args: { query: string }): Promise<void> {
    const q = (args.query || '').trim();
    if (!q) return;
    await idbPut(STORE.SEARCHES, { key: q.toLowerCase(), query: q, at: Date.now() });
  }

  async searchHistoryRemove(args: { query: string }): Promise<void> {
    await idbDelete(STORE.SEARCHES, String(args.query ?? '').toLowerCase()).catch(() => undefined);
  }

  async searchHistoryClear(): Promise<void> {
    await idbClear(STORE.SEARCHES).catch(() => undefined);
  }

  /* ─── exclusions ────────────────────────────────────────────── */

  private async exclusionRows(): Promise<Array<{ key: string; name: string; artist: string }>> {
    const rows = await idbGet<Array<{ key: string; name: string; artist: string }>>(STORE.KV, 'exclusions').catch(
      () => [] as Array<{ key: string; name: string; artist: string }>
    );
    return rows ?? [];
  }

  async exclusionsList(): Promise<Array<{ key: string; name: string; artist: string }>> {
    return this.exclusionRows();
  }

  async exclusionsAdd(args: { key?: string; name?: string; artist?: string; entry?: { key: string; name: string; artist: string } }): Promise<void> {
    const entry = args.entry ?? {
      key: args.key ?? storedKey({ title: args.name ?? '', artist: args.artist ?? '' }),
      name: args.name ?? '',
      artist: args.artist ?? '',
    };
    if (!entry || !entry.key) return;
    const rows = await this.exclusionRows();
    if (!rows.some((r) => r.key === entry.key)) rows.push(entry);
    await idbPut(STORE.KV, rows, 'exclusions');
  }

  async exclusionsRemove(args: { key: string }): Promise<void> {
    const rows = await this.exclusionRows();
    await idbPut(
      STORE.KV,
      rows.filter((r) => r.key !== args.key),
      'exclusions'
    );
  }

  /* ─── downloads (real offline cache in IndexedDB) ───────────── */

  private async downloadRows(): Promise<BackendDownloadEntry[]> {
    return idbAll<BackendDownloadEntry>(STORE.DOWNLOADS).catch(() => [] as BackendDownloadEntry[]);
  }

  async downloadsAll(): Promise<BackendDownloadEntry[]> {
    return this.downloadRows();
  }

  async downloadsEnqueue(args: {
    args?: { title: string; artist: string; album?: string; artworkUrl?: string; videoId?: string };
    title?: string;
    artist?: string;
    album?: string;
    artworkUrl?: string;
    videoId?: string;
  }): Promise<void> {
    const a = (args.args ?? args) as {
      title: string;
      artist: string;
      album?: string;
      artworkUrl?: string;
      videoId?: string;
    };
    if (!a?.title || !a?.videoId) return;
    const videoId = String(a.videoId);
    const key = downloadEntryKey(a.title, a.artist ?? '');
    const rows = await this.downloadRows();
    if (rows.some((r) => r.key === key)) return;
    const entry: BackendDownloadEntry = {
      key,
      title: a.title,
      artist: a.artist ?? '',
      status: 'downloading',
      progress: 0,
      badge: 'MP3 / 320',
      filePath: null,
      error: null,
      artworkUrl: a.artworkUrl ?? '',
      videoId,
      sizeBytes: 0,
    };
    await idbPut(STORE.DOWNLOADS, entry);
    // Real download: fetch the stream into a blob.
    void (async () => {
      try {
        const res = await fetch(streamUrl(videoId));
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const total = Number(res.headers.get('content-length') || 0);
        let blob: Blob;
        if (res.body && total > 0) {
          const reader = res.body.getReader();
          const chunks: Uint8Array[] = [];
          let received = 0;
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            chunks.push(value);
            received += value.byteLength;
            entry.progress = Math.min(0.99, received / total);
            await idbPut(STORE.DOWNLOADS, entry);
          }
          blob = new Blob(chunks as BlobPart[], { type: 'audio/mpeg' });
        } else {
          blob = await res.blob();
        }
        await idbPut(STORE.BLOBS, blob, key);
        entry.status = 'done';
        entry.progress = 1;
        entry.sizeBytes = blob.size;
        entry.filePath = `idb://${key}`;
        await idbPut(STORE.DOWNLOADS, entry);
      } catch (err) {
        entry.status = 'error';
        entry.error = err instanceof Error ? err.message : 'Download failed';
        await idbPut(STORE.DOWNLOADS, entry);
      }
    })();
  }

  async downloadsCancel(args: { key: string }): Promise<void> {
    await idbDelete(STORE.DOWNLOADS, args.key).catch(() => undefined);
  }

  async downloadsCancelActive(): Promise<void> {
    const rows = await this.downloadRows();
    for (const r of rows) {
      if (r.status === 'downloading' || r.status === 'queued') {
        await idbDelete(STORE.DOWNLOADS, r.key ?? '').catch(() => undefined);
      }
    }
  }

  async downloadsDelete(args: { key: string }): Promise<void> {
    await idbDelete(STORE.DOWNLOADS, args.key).catch(() => undefined);
    await idbDelete(STORE.BLOBS, args.key).catch(() => undefined);
  }

  async downloadsReorganize(): Promise<boolean> {
    return true;
  }

  async downloadByKey(key: string): Promise<BackendDownloadEntry | undefined> {
    const rows = await this.downloadRows();
    return rows.find((r) => r.key === key);
  }

  /* ─── backup / restore ──────────────────────────────────────── */

  async backupExport(): Promise<string> {
    const [playlists, exclusions] = await Promise.all([
      this.allPlaylists(),
      this.exclusionRows(),
    ]);
    return JSON.stringify(
      {
        app: 'aelokia',
        version: 1,
        exportedAt: new Date().toISOString(),
        playlists,
        exclusions,
      },
      null,
      2
    );
  }

  async backupPreview(args: { content: string }): Promise<{
    valid: boolean;
    invalidReason?: string | null;
    playlistCount: number;
    exclusionCount: number;
    newerLocalTitles: string[];
  }> {
    try {
      const parsed = JSON.parse(args.content) as {
        playlists?: BackendSavedPlaylist[];
        exclusions?: Array<{ key: string; name: string; artist: string }>;
      };
      if (!Array.isArray(parsed.playlists)) {
        return { valid: false, invalidReason: 'That file is not an AELOKIA backup.', playlistCount: 0, exclusionCount: 0, newerLocalTitles: [] };
      }
      const local = await this.allPlaylists();
      const localByTitle = new Map(local.map((p) => [p.title.toLowerCase(), p]));
      const newerLocalTitles: string[] = [];
      for (const p of parsed.playlists) {
        const existing = localByTitle.get(p.title.toLowerCase());
        if (existing && (p.updatedAt ?? 0) <= (existing.updatedAt ?? 0)) {
          newerLocalTitles.push(existing.title);
        }
      }
      return {
        valid: true,
        playlistCount: parsed.playlists.length,
        exclusionCount: parsed.exclusions?.length ?? 0,
        newerLocalTitles,
      };
    } catch {
      return { valid: false, invalidReason: 'That file is not an AELOKIA backup.', playlistCount: 0, exclusionCount: 0, newerLocalTitles: [] };
    }
  }

  async backupRestoreFile(args: { content: string; overwriteNewer: boolean }): Promise<number> {
    const parsed = JSON.parse(args.content) as {
      playlists?: BackendSavedPlaylist[];
      exclusions?: Array<{ key: string; name: string; artist: string }>;
    };
    if (!Array.isArray(parsed.playlists)) throw new Error('Invalid backup file');
    const local = await this.allPlaylists();
    const localByTitle = new Map(local.map((p) => [p.title.toLowerCase(), p]));
    let restored = 0;
    for (const p of parsed.playlists) {
      if (p.mode === 'liked') {
        const liked = await this.ensureLikedRow();
        const merged = new Map((liked.tracks ?? []).map((t) => [storedKey({ title: t.name, artist: t.artist }), t]));
        for (const t of p.tracks ?? []) merged.set(storedKey({ title: t.name, artist: t.artist }), t);
        liked.tracks = [...merged.values()];
        await this.putPlaylist(liked);
        restored += 1;
        continue;
      }
      const existing = localByTitle.get(p.title.toLowerCase());
      if (!existing) {
        const id = await this.nextPlaylistId();
        await idbPut(STORE.PLAYLISTS, { ...p, id, updatedAt: p.updatedAt ?? Date.now() });
        restored += 1;
      } else if (args.overwriteNewer && (p.updatedAt ?? 0) > (existing.updatedAt ?? 0)) {
        await idbPut(STORE.PLAYLISTS, { ...existing, tracks: p.tracks ?? [], updatedAt: p.updatedAt });
        restored += 1;
      }
    }
    if (Array.isArray(parsed.exclusions)) {
      await idbPut(STORE.KV, parsed.exclusions, 'exclusions');
    }
    return restored;
  }

  /* ─── playlist import (links & files, matched on Audius) ───── */

  async previewLink(args: { rawLink: string }): Promise<{
    title: string;
    totalRows: number;
    matchedTracks: Array<BackendStoredTrack & { addedAtMillis: number }>;
  }> {
    const url = String(args.rawLink || '').trim();
    let playlistId: string | null = null;
    try {
      const u = new URL(url);
      if (u.hostname.includes('audius.co') || u.hostname.includes('audius.com')) {
        const m = u.pathname.match(/(?:playlist|album)\/([^/]+)/);
        if (m) playlistId = decodeURIComponent(m[1]);
      }
    } catch {
      throw new Error('That does not look like a playlist link.');
    }
    if (!playlistId) {
      throw new Error('Playlist links from Audius are supported — paste e.g. https://audius.co/<creator>/playlist/<name>-<id>.');
    }
    const rows = await audius.playlist(playlistId).catch(() => []);
    const pl = rows[0];
    if (!pl) throw new Error('That playlist could not be found (is it public?).');
    const matched = (pl.tracks ?? [])
      .filter((t) => t && t.id)
      .map((t) => {
        const m = mapTrack(t);
        return {
          name: m.title,
          artist: m.artist,
          artworkUrl: m.artworkUrl,
          videoId: m.videoId,
          album: m.album ?? '',
          durationSeconds: m.durationSeconds ?? 0,
          playbackUrl: '',
          addedAtMillis: Date.now(),
        };
      });
    return { title: pl.playlist_name || 'Imported Playlist', totalRows: matched.length, matchedTracks: matched };
  }

  async previewFile(args: { fileName: string; bytes: number[] }): Promise<{
    title: string;
    totalRows: number;
    matchedTracks: Array<BackendStoredTrack & { addedAtMillis: number }>;
  }> {
    const text = new TextDecoder().decode(new Uint8Array(args.bytes ?? []));
    let title = args.fileName?.replace(/\.[^.]+$/, '') || 'Imported Playlist';
    const rows: Array<{ title: string; artist: string }> = [];
    const ext = (args.fileName || '').toLowerCase();
    if (ext.endsWith('.m3u') || ext.endsWith('.m3u8')) {
      for (const line of text.split(/\r?\n/)) {
        const clean = line.trim();
        if (!clean || clean.startsWith('#')) continue;
        const base = clean.split('/').pop() ?? clean;
        const noExt = base.replace(/\.[^.]+$/, '').replace(/_/g, ' ');
        const m = noExt.match(/^(.*?)\s*-\s*(.*)$/);
        rows.push(m ? { artist: m[1].trim(), title: m[2].trim() } : { title: noExt, artist: '' });
      }
    } else if (ext.endsWith('.csv')) {
      for (const line of text.split(/\r?\n/).slice(1)) {
        if (!line.trim()) continue;
        const cells = line.split(',').map((c) => c.replace(/^"|"$/g, '').trim());
        if (cells.length >= 2) rows.push({ title: cells[0], artist: cells[1] });
      }
    } else {
      throw new Error('Supported formats: .m3u, .m3u8 and .csv');
    }
    // Match every row against Audius search (real matching, most relevant hit).
    const matched: Array<BackendStoredTrack & { addedAtMillis: number }> = [];
    const CONCURRENCY = 4;
    for (let i = 0; i < rows.length; i += CONCURRENCY) {
      const batch = rows.slice(i, i + CONCURRENCY);
      const results = await Promise.all(
        batch.map((r) => audius.searchTracks(`${r.title} ${r.artist}`.trim(), 3).catch(() => []))
      );
      results.forEach((hits, k) => {
        const row = batch[k];
        const best =
          hits.find((h) => (h.title ?? '').toLowerCase().includes(row.title.toLowerCase())) ?? hits[0];
        if (!best) return;
        const m = mapTrack(best);
        matched.push({
          name: m.title,
          artist: m.artist,
          artworkUrl: m.artworkUrl,
          videoId: m.videoId,
          album: m.album ?? '',
          durationSeconds: m.durationSeconds ?? 0,
          playbackUrl: '',
          addedAtMillis: Date.now(),
        });
      });
    }
    return { title, totalRows: rows.length, matchedTracks: matched };
  }

  async importPreview(args: {
    preview: { title: string; matchedTracks: Array<BackendStoredTrack & { addedAtMillis: number }> };
  }): Promise<BackendSavedPlaylist> {
    const id = await this.nextPlaylistId();
    const row: BackendSavedPlaylist = {
      id,
      title: args.preview.title || 'Imported Playlist',
      mode: 'local',
      tracks: args.preview.matchedTracks,
      isPinned: false,
      updatedAt: Date.now(),
    };
    await this.putPlaylist(row);
    return row;
  }

  /* ─── stats passthrough ─────────────────────────────────────── */

  async statsCount(): Promise<number> {
    const rows = await idbAll(STORE.PLAYLOG).catch(() => []);
    return rows.length;
  }

  async statsClear(): Promise<void> {
    await stats.clear();
  }

  async localFolders(): Promise<string[]> {
    return [];
  }

  async artworkCacheStats(): Promise<{ objectCount: number; totalBytes: number }> {
    return { objectCount: 0, totalBytes: 0 };
  }

  async audioCacheStats(): Promise<{ usedBytes: number; limitBytes: number }> {
    const rows = await this.downloadRows();
    let used = 0;
    for (const r of rows) used += r.sizeBytes ?? 0;
    const limitMb = lsGet<number>('cacheLimitMb', 1024);
    return { usedBytes: used, limitBytes: limitMb * 1024 * 1024 };
  }

  async audioCacheClear(): Promise<void> {
    const rows = await this.downloadRows();
    for (const r of rows) {
      if (r.status === 'done') {
        await idbDelete(STORE.BLOBS, r.key ?? '').catch(() => undefined);
      }
    }
  }

  async artworkCacheClear(): Promise<void> {
    /* images are cached by the browser HTTP cache; nothing extra stored */
  }
}

export const library = new Library();
