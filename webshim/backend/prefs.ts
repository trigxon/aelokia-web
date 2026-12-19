/**
 * Preferences store — the browser equivalent of the Rust `Prefs` store.
 *
 * Values are persisted in localStorage under canonical camelCase keys and
 * served through `prefs_get_all_settings` with the exact shape the desktop
 * backend emits, so the untouched frontend settings store hydrates 1:1.
 * `prefs_set_*` commands accept the same `ak_*` keys the desktop uses and
 * are normalized to the canonical keys.
 */
import { lsGet, lsSet, lsDelete } from './idb';

const PREFS_KEY = 'prefs';

export interface PrefsData {
  [key: string]: unknown;
}

/** `ak_video_lyrics_scrim` → `videoLyricsScrim` (generic snake → camel). */
function camel(snake: string): string {
  return snake.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());
}

/** Known non-obvious renames between the desktop pref keys and canonical keys. */
const PREF_KEY_RENAMES: Record<string, string> = {
  ak_accent: 'accentColor',
  ak_accent_mode: 'accentMode',
  ak_accent_source: 'accentSource',
  ak_submit_now_playing: 'scrobbleNowPlaying',
  ak_lb_token: 'lbToken',
  ak_lb_user: 'listenBrainzUser',
  ak_lb_server: 'listenBrainzServer',
  ak_download_lyrics: 'downloadLyrics',
  ak_sync_yt_history: 'syncYtHistory',
  ak_sync_yt_library: 'syncYtLibrary',
  ak_verbose_logs: 'verboseLogs',
  ak_home_shelves: 'homeShelves',
  ak_reduce_motion: 'reduceMotion',
  ak_performance_mode: 'performanceMode',
};

function normalizeKey(rawKey: string): string {
  if (PREF_KEY_RENAMES[rawKey]) return PREF_KEY_RENAMES[rawKey];
  const stripped = rawKey.startsWith('ak_') ? rawKey.slice(3) : rawKey;
  return camel(stripped);
}

// Defaults mirror the desktop `prefs_get_all_settings` + AELOKIA identity.
const DEFAULTS: PrefsData = {
  displayName: '',
  jamDisplayName: '',
  profilePicturePath: '',
  profilePictureDataUrl: '',
  languageTag: '',
  themeMode: 'dark',
  amoled: false,
  customThemeBase: 0xff1a2a44,
  accentMode: 'app',
  accentSource: 'aelokia',
  // AELOKIA violet — the brand accent.
  accentColor: 0xff8b5cf6,
  glassmorphism: false,
  appFont: '',
  uiScale: 1.0,
  nowPlayingStyle: 'fullBleed',
  nowPlayingLyricsVisible: true,
  nowPlayingAutoHideSec: 3,
  // Beat Glow (Lumn-style rim lighting) + lyrics studio prefs (Verci-style).
  beatGlowEnabled: true,
  beatGlowIntensity: 0.6,
  lyricsFont: '',
  lyricsColor: 'album',
  dynamicNowPlaying: false,
  closeToTray: true,
  miniPlayerStyle: 'classic',
  miniPlayerThemed: false,
  tilingWindowManager: false,
  preferLossless: true,
  jiosaavnEnabled: true,
  losslessQuality: 27,
  audioCacheLimitMb: 1024,
  downloadQuality: 27,
  downloadDir: '',
  downloadLyrics: false,
  downloadStructure: '{artist} - {title}',
  autoplaySimilar: true,
  crossfadeEnabled: false,
  crossfadeSeconds: 6,
  wasapiExclusive: false,
  bitPerfect: false,
  audioDeviceId: 'browser-default',
  loudnessMode: 'track',
  autoMixEnabled: false,
  autoMixBars: 8,
  autoMixSpectral: true,
  scrobblerEnabled: true,
  primaryScrobbler: '',
  scrobbleNowPlaying: true,
  scrobblePercent: 0,
  listenBrainzConnected: false,
  listenBrainzUser: '',
  listenBrainzServer: '',
  libreFmConnected: false,
  libreFmUser: '',
  libreFmServer: '',
  discordRichPresence: true,
  macosNowPlaying: true,
  wordByWord: true,
  lyricsProviderId: 'auto',
  lyricsAnimation: 'wave',
  lyricsTextScale: 1.0,
  contributeLyrics: true,
  lyricsTransliteration: false,
  lyricsTranslationLang: 'off',
  lyricsAutoHideSeconds: 5,
  podcastsEnabled: true,
  canvasEnabled: true,
  musicVideoEnabled: false,
  videoQuality: 1080,
  videoLyricsScrim: 'medium',
  spotifyCanvasEnabled: true,
  preferSpotifyCanvas: false,
  recommendationSource: 'youtube',
  syncYtLibrary: true,
  syncYtHistory: true,
  ignoredUpdateVersion: '',
  hazeMaterial: 'automatic',
  hazeIntensity: 'medium',
  ambientStyle: 'apple',
  addonsEnabled: true,
  addonUrls: [] as string[],
  disabledAddonUrls: [] as string[],
  lastFmConfigured: false,
  verboseLogs: false,
  // Player-side prefs (unprefixed in the desktop store, read by hydrateFromPrefs).
  playerVolume: 0.82,
  skipSilence: false,
};

let cache: PrefsData | null = null;

function data(): PrefsData {
  if (!cache) {
    cache = { ...DEFAULTS, ...lsGet<PrefsData>(PREFS_KEY, {}) };
  }
  return cache;
}

function persist(): void {
  if (cache) lsSet(PREFS_KEY, cache);
}

export const prefs = {
  get<T>(key: string, fallback: T): T {
    const value = data()[key];
    return value === undefined ? fallback : (value as T);
  },
  getRawKey<T>(rawKey: string, fallback: T): T {
    return this.get<T>(normalizeKey(rawKey), fallback);
  },
  set(key: string, value: unknown): void {
    data()[key] = value;
    persist();
  },
  setRawKey(rawKey: string, value: unknown): void {
    const key = normalizeKey(rawKey);
    if (PREF_KEY_RENAMES[rawKey] === 'homeShelves') {
      // Stored as a JSON string on the desktop; keep both forms.
      data()['homeShelvesRaw'] = value;
      persist();
      return;
    }
    this.set(key, value);
  },
  remove(key: string): void {
    delete data()[key];
    delete data()[`${key}Raw`];
    persist();
  },
  has(key: string): boolean {
    return data()[key] !== undefined;
  },
  /** Full snapshot shaped exactly like the desktop `prefs_get_all_settings`. */
  allSettings(): PrefsData {
    const d = data();
    const out: PrefsData = {};
    for (const key of Object.keys(DEFAULTS)) {
      out[key] = d[key];
    }
    // Extra keys the frontend may have written (e.g. displayName).
    for (const key of Object.keys(d)) {
      if (!(key in out) && !key.endsWith('Raw')) out[key] = d[key];
    }
    return out;
  },
  /** Raw `prefs_get` by desktop key name (returns `ak_`-space values). */
  getByRawKey(rawKey: string): unknown {
    const key = normalizeKey(rawKey);
    if (key === 'homeShelves' && data()['homeShelvesRaw'] !== undefined) {
      return data()['homeShelvesRaw'];
    }
    return data()[key] ?? null;
  },
  clearAll(): void {
    cache = null;
    lsDelete(PREFS_KEY);
  },
};
