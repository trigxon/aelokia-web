/**
 * AELOKIA smart realtime title (Part F).
 *
 * The single owner of document.title. Every state (playing, paused,
 * searching, page context) flows through here — no scattered
 * `document.title =` anywhere else.
 *
 * Pattern: `{context} | AELOKIA` (one separator, used consistently).
 * Playback/pause/track-change update immediately; search-query updates are
 * debounced (~200 ms) so typing doesn't flicker the tab.
 *
 * Must be called inside a Svelte component context (AppRoot) — reactivity
 * rides on $effect over the router/player/library stores.
 */
import { router } from '$src/app/router.svelte';
import { libraryStore } from '$src/state/library.svelte';
import { playerStore } from '$src/state/player.svelte';

const BRAND = 'AELOKIA';
const DEFAULT_TITLE = `${BRAND} — Music, unbounded`;
const MAX_CONTEXT_CHARS = 60;
const SEARCH_TITLE_DEBOUNCE_MS = 200;

/** Last search query the title service saw (fed via notifySearchQuery). */
let searchQuery = '';
let searchTimer: ReturnType<typeof setTimeout> | null = null;

/** Current route → page label (F1 table). */
function pageLabel(): string {
  const path = router.path;
  const seg = (i: number) => router.segment(i);
  if (path === '/home' || path === '/') return '';
  if (router.matches('/search')) return searchQuery ? `Search: ${searchQuery}` : 'Search';
  if (router.matches('/liked')) return 'Liked Songs';
  if (path === '/history' || router.matches('/history')) return 'Recently Played';
  if (path === '/library') return 'Your Library';
  if (router.matches('/album')) {
    const album = libraryStore.albums.find((a) => a.id === seg(1));
    return album ? `${album.title}${album.artist ? ` — ${album.artist}` : ''}` : 'Album';
  }
  if (router.matches('/artist')) {
    const artist = libraryStore.artists.find((a) => a.id === seg(1));
    return artist ? artist.name : 'Artist';
  }
  if (router.matches('/playlist') || router.matches('/yt-playlist') || router.matches('/spotify-playlist')) {
    const pl = libraryStore.playlists.find((p) => p.id === seg(1));
    return pl ? pl.title : 'Playlist';
  }
  if (router.matches('/settings')) return 'Settings';
  if (path === '/now-playing') return 'Now Playing';
  if (path === '/stats') return 'Stats';
  if (path === '/downloads') return 'Downloads';
  if (path === '/genres' || router.matches('/genre')) return 'Genres';
  return '';
}

function truncate(text: string): string {
  const t = text.trim();
  if (t.length <= MAX_CONTEXT_CHARS) return t;
  return `${t.slice(0, MAX_CONTEXT_CHARS - 1).trimEnd()}…`;
}

function baseTitle(context: string): string {
  const ctx = truncate(context);
  return ctx ? `${ctx} | ${BRAND}` : DEFAULT_TITLE;
}

/** Playback state wins over everything else when a track is loaded. */
function computeTitle(): string {
  const track = playerStore.currentTrack;
  if (track) {
    const title = track.title?.trim() || '';
    const artist = track.artist?.trim() || '';
    if (title || artist) {
      const label = [title, artist].filter(Boolean).join(' — ');
      const glyph = playerStore.isPlaying ? '▶' : '⏸';
      return baseTitle(`${glyph} ${label}`);
    }
  }
  return baseTitle(pageLabel());
}

/** Feed the live search query (debounced ~200 ms). */
export function notifySearchQuery(query: string): void {
  searchQuery = query.trim();
  if (searchTimer) clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    searchQuery = searchQuery;
    applyTitle();
  }, SEARCH_TITLE_DEBOUNCE_MS);
}

/** Apply now — exported for immediate state flips (play/pause). */
export function applyTitle(): void {
  try {
    const next = computeTitle();
    if (document.title !== next) document.title = next;
  } catch { /* non-browser guard */ }
}

/**
 * Attach the reactive title driver (Part F). Call ONCE from AppRoot's
 * component context: the reactive reads live in a component-side
 * $effect (compiler-transformed only inside .svelte files), which calls
 * applyTitle() on every route/track/play-state change. This function
 * returns the teardown.
 */
export function attachTitleService(): () => void {
  const disposers: Array<() => void> = [];
  // Play-state/track events flip the title immediately (event-driven belt).
  disposers.push(playerStore.on('playState', () => applyTitle()));
  disposers.push(playerStore.on('trackChange', () => applyTitle()));
  return () => {
    for (const d of disposers) d();
    if (searchTimer) clearTimeout(searchTimer);
  };
}
