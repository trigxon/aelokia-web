/**
 * Settings, integrations and platform commands. Integrations that require
 * the desktop runtime (YouTube account sync, Spotify, Last.fm, Discord RPC,
 * the LAN companion, native updates) return their honest signed-out states
 * instead of pretending to work — documented in docs/LIMITATIONS.md.
 */
import { prefs } from './prefs';

export const miscCommands = {
  /* ─── prefs ─────────────────────────────────────────────────── */

  async prefsGet(args: { key: string }): Promise<unknown> {
    return prefs.getByRawKey(args.key);
  },

  async prefsGetAllSettings(): Promise<Record<string, unknown>> {
    return prefs.allSettings();
  },

  async prefsSetBool(args: { key: string; value: boolean }): Promise<void> {
    prefs.setRawKey(args.key, Boolean(args.value));
  },

  async prefsSetInt(args: { key: string; value: number }): Promise<void> {
    prefs.setRawKey(args.key, Math.round(args.value));
  },

  async prefsSetDouble(args: { key: string; value: number }): Promise<void> {
    prefs.setRawKey(args.key, Number(args.value));
  },

  async prefsSetString(args: { key: string; value: string }): Promise<void> {
    prefs.setRawKey(args.key, String(args.value ?? ''));
  },

  async prefsSetStringList(args: { key: string; value: string[] }): Promise<void> {
    prefs.setRawKey(args.key, args.value ?? []);
  },

  async prefsRemove(args: { key: string }): Promise<void> {
    prefs.remove(args.key.replace(/^ak_/, '').replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase()));
  },

  /* ─── language ─────────────────────────────────────────────── */

  async languageGet(): Promise<string> {
    return prefs.get<string>('languageTag', '');
  },

  async languageSet(args: { tag: string; systemLocale?: string | null }): Promise<void> {
    const tag = args.tag === 'system' ? '' : args.tag;
    prefs.set('languageTag', tag);
  },

  async languageEffective(args: { systemLocale?: string | null }): Promise<string> {
    return prefs.get<string>('languageTag', '') || args.systemLocale?.split('-')[0] || 'en';
  },

  /* ─── diagnostics ──────────────────────────────────────────── */

  async diagnosticsIsVerbose(): Promise<boolean> {
    return prefs.get<boolean>('verboseLogs', false);
  },

  async diagnosticsSetVerbose(args: { enabled: boolean }): Promise<void> {
    prefs.set('verboseLogs', Boolean(args.enabled));
  },

  async diagnosticsLogInfo(args: { line: string }): Promise<void> {
    if (prefs.get<boolean>('verboseLogs', false)) console.info('[diag]', args.line);
  },

  async diagnosticsPreviousExitClean(): Promise<boolean> {
    return true;
  },

  async diagnosticsSessionFiles(): Promise<string[]> {
    return [];
  },

  async diagnosticsOpenLogFolder(): Promise<void> {
    /* no log folder in the browser */
  },

  async dialogPickFolder(): Promise<string | null> {
    // Local folder watching needs the desktop runtime.
    return null;
  },

  async appReleaseMemory(): Promise<void> {
    /* the browser manages memory */
  },

  async audioCacheStats(): Promise<{ usedBytes: number; limitBytes: number }> {
    return { usedBytes: 0, limitBytes: 1024 * 1024 * 1024 };
  },

  async audioCacheClear(): Promise<void> {
    /* handled by the library module */
  },

  /* ─── window / platform ────────────────────────────────────── */

  async setWindowMaterial(): Promise<void> {
    /* mica/acrylic are native window effects; the web theme has its own haze */
  },

  async windowShowSnapLayouts(): Promise<void> {
    /* Windows-only snap flyout */
  },

  async windowSetMiniMode(args: { enabled: boolean }): Promise<void> {
    // The web mini player is an in-app overlay; the frontend state drives it.
  },

  async audioOutputState(): Promise<{
    platform: string;
    exclusiveRequested: boolean;
    bitPerfectRequested: boolean;
    devices: Array<{
      id: string;
      name: string;
      driver: string;
      maxSampleRateHz: number;
      maxBitDepth: number;
      supportsExclusive: boolean;
      isDefault: boolean;
    }>;
  }> {
    return {
      platform: 'web',
      exclusiveRequested: false,
      bitPerfectRequested: false,
      devices: [
        {
          id: 'browser-default',
          name: 'Browser Audio Output',
          driver: 'WebAudio',
          maxSampleRateHz: 48000,
          maxBitDepth: 16,
          supportsExclusive: false,
          isDefault: true,
        },
      ],
    };
  },

  async audioOutputRefreshDevices(): Promise<unknown> {
    return this.audioOutputState();
  },

  async audioOutputSelectDevice(): Promise<unknown> {
    return this.audioOutputState();
  },

  async audioOutputSetExclusive(): Promise<unknown> {
    return this.audioOutputState();
  },

  async audioOutputSetBitPerfect(): Promise<unknown> {
    return this.audioOutputState();
  },

  /* ─── updates (web app updates itself via redeploy) ───────── */

  async updatesCheck(): Promise<null> {
    return null;
  },

  async updatesInstall(_args?: unknown): Promise<void> {
    /* production deploys ship new builds; there is no in-app updater */
  },

  async updatesCancel(_args?: unknown): Promise<void> {
    /* nothing to cancel */
  },

  /* ─── integrations: honest signed-out states ───────────────── */

  async spotifyConnected(): Promise<boolean> {
    return false;
  },

  async spotifyConnectSpDc(_args?: unknown): Promise<void> {
    throw new Error('Spotify integration requires the desktop app.');
  },

  async spotifyDisconnect(): Promise<void> {
    /* already disconnected */
  },

  async lastfmAuthState(): Promise<{ status: string; username?: string }> {
    return { status: 'signedOut' };
  },

  async lastfmBeginWebAuth(_args?: unknown): Promise<string> {
    throw new Error('Last.fm sign-in requires the desktop app.');
  },

  async lastfmEnterGuestMode(_args?: unknown): Promise<void> {
    throw new Error('Guest scrobbling requires the desktop app.');
  },

  async discordPresenceUpdate(_args?: unknown): Promise<void> {
    /* Discord RPC needs the native app */
  },

  async discordPresenceShutdown(): Promise<void> {
    /* nothing to do */
  },

  async extraScrobblersConnectListenBrainz(_args?: unknown): Promise<void> {
    throw new Error('ListenBrainz scrobbling requires the desktop app.');
  },

  async extraScrobblersConnectLibreFm(_args?: unknown): Promise<void> {
    throw new Error('Libre.fm scrobbling requires the desktop app.');
  },

  async scrobblerSwrRecentTracks(_args?: unknown): Promise<never[]> {
    return [];
  },

  /* ─── companion (LAN) ───────────────────────────────────────── */

  async companionStatus(): Promise<{ enabled: boolean; paired: boolean; url: string | null }> {
    return { enabled: false, paired: false, url: null };
  },

  /* ─── jam (listen together) ────────────────────────────────── */

  async jamSnapshot(): Promise<null> {
    // Listening together runs on the desktop jam server; the web build keeps
    // the page but the room controls need the desktop runtime.
    return null;
  },

  async jamCreateRoom(_args?: unknown): Promise<void> {
    throw new Error('Jam rooms need the AELOKIA desktop app.');
  },

  async jamJoinRoom(_args?: unknown): Promise<void> {
    throw new Error('Jam rooms need the AELOKIA desktop app.');
  },

  /* ─── podcasts ──────────────────────────────────────────────── */

  async podcastsHome(): Promise<never[]> {
    // Podcast feeds need the desktop extractor; music streaming covers the rest.
    return [];
  },

  async podcastsRemember(_args?: unknown): Promise<void> {
    /* no podcast state in the web build */
  },

  async podcastsResumeMs(_args?: unknown): Promise<number> {
    return 0;
  },

  /* ─── plugins (browser-safe, localStorage-backed) ───────────── */

  async pluginsState(): Promise<{
    safeMode: boolean;
    disabledAll: boolean;
    pluginsDir: string;
    plugins: Array<{
      manifest: Record<string, unknown>;
      enabled: boolean;
      content: string;
      scriptContent?: string;
    }>;
  }> {
    const raw = localStorage.getItem('aelokia:installedPlugins');
    let plugins: Array<{ manifest: Record<string, unknown>; enabled: boolean; content: string; scriptContent?: string }> = [];
    if (raw) {
      try {
        plugins = JSON.parse(raw);
      } catch {
        plugins = [];
      }
    }
    return {
      safeMode: localStorage.getItem('aelokia:pluginSafeMode') === '1',
      disabledAll: localStorage.getItem('aelokia:pluginsAllDisabled') === '1',
      pluginsDir: 'Browser storage',
      plugins,
    };
  },

  async pluginsSetEnabled(args: { id: string; enabled: boolean }): Promise<void> {
    const list = readPlugins();
    const item = list.find((p) => (p.manifest as { id?: string }).id === args.id);
    if (item) {
      item.enabled = Boolean(args.enabled);
      writePlugins(list);
    }
  },

  async pluginsSetAllDisabled(args: { disabled: boolean }): Promise<void> {
    localStorage.setItem('aelokia:pluginsAllDisabled', args.disabled ? '1' : '0');
  },

  async pluginsInstall(args: { manifest: Record<string, unknown>; content: string; scriptContent?: string }): Promise<void> {
    const list = readPlugins();
    const id = (args.manifest as { id?: string }).id ?? `plugin-${Date.now()}`;
    const existing = list.findIndex((p) => (p.manifest as { id?: string }).id === id);
    const entry = { manifest: args.manifest, enabled: true, content: args.content, scriptContent: args.scriptContent };
    if (existing >= 0) list[existing] = entry;
    else list.push(entry);
    writePlugins(list);
  },

  async pluginsUninstall(args: { id: string }): Promise<void> {
    writePlugins(readPlugins().filter((p) => (p.manifest as { id?: string }).id !== args.id));
  },

  /* ─── secure storage ───────────────────────────────────────── */

  async secureRead(args: { key: string }): Promise<string | null> {
    return sessionStorage.getItem(`aelokia:secure:${args.key}`);
  },

  async secureWrite(args: { key: string; value: string }): Promise<void> {
    sessionStorage.setItem(`aelokia:secure:${args.key}`, args.value);
  },

  async secureDelete(args: { key: string }): Promise<void> {
    sessionStorage.removeItem(`aelokia:secure:${args.key}`);
  },

  async secureClearAll(): Promise<void> {
    for (const key of [...sessionStorage.keys()]) {
      if (key.startsWith('aelokia:secure:')) sessionStorage.removeItem(key);
    }
  },
};

function readPlugins(): Array<{ manifest: Record<string, unknown>; enabled: boolean; content: string; scriptContent?: string }> {
  try {
    return JSON.parse(localStorage.getItem('aelokia:installedPlugins') ?? '[]');
  } catch {
    return [];
  }
}

function writePlugins(list: Array<{ manifest: Record<string, unknown>; enabled: boolean; content: string; scriptContent?: string }>): void {
  localStorage.setItem('aelokia:installedPlugins', JSON.stringify(list));
}
