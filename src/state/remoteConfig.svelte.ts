/**
 * AELOKIA remote configuration — announcements, maintenance mode and feature
 * flags supervised from the admin console at /admin.
 *
 * The published config lives in the repository at admin/config.json and is
 * fetched anonymously from raw.githubusercontent.com (5-minute CDN window,
 * cache-busted per minute). Everything degrades gracefully: with no config
 * the app runs exactly as before (all features on, no announcements).
 */

export type AnnouncementStyle = 'purple' | 'info' | 'success' | 'warn';

export interface Announcement {
  id: string;
  text: string;
  style: AnnouncementStyle;
  icon?: string;
  startAt?: string;
  endAt?: string;
  dismissible?: boolean;
  enabled?: boolean;
}

export interface RemoteConfig {
  version: number;
  publishedAt?: string;
  publishedBy?: string;
  maintenance: { enabled: boolean; message?: string };
  announcements: Announcement[];
  flags: Record<string, boolean>;
  homeShelves: Record<string, boolean>;
}

export const DEFAULT_REMOTE_CONFIG: RemoteConfig = {
  version: 1,
  maintenance: { enabled: false },
  announcements: [],
  flags: {},
  homeShelves: {},
};

// Primary source is the same-origin /api/config function (no CDN, ≤60 s cache);
// the public CDNs act as fallbacks if the function is unreachable.
const CONFIG_URLS = [
  '/api/config',
  'https://cdn.jsdelivr.net/gh/trigxon/aelokia-web@main/admin/config.json',
  'https://raw.githubusercontent.com/trigxon/aelokia-web/main/admin/config.json',
];
const POLL_MS = 60_000;
const DISMISSED_KEY = 'aelokia:dismissed-announcements';

function sanitize(raw: unknown): RemoteConfig {
  const cfg = DEFAULT_REMOTE_CONFIG;
  if (!raw || typeof raw !== 'object') return { ...cfg };
  const r = raw as Partial<RemoteConfig>;
  return {
    version: typeof r.version === 'number' ? r.version : 1,
    publishedAt: typeof r.publishedAt === 'string' ? r.publishedAt : undefined,
    publishedBy: typeof r.publishedBy === 'string' ? r.publishedBy : undefined,
    maintenance: {
      enabled: r.maintenance?.enabled === true,
      message: typeof r.maintenance?.message === 'string' ? r.maintenance.message : undefined,
    },
    announcements: Array.isArray(r.announcements)
      ? r.announcements
          .filter((a): a is Announcement => Boolean(a) && typeof (a as Announcement).id === 'string' && typeof (a as Announcement).text === 'string')
          .slice(0, 5)
          .map((a) => ({
            id: a.id,
            text: a.text.slice(0, 240),
            style: (['purple', 'info', 'success', 'warn'] as const).includes(a.style) ? a.style : 'purple',
            icon: typeof a.icon === 'string' ? a.icon.slice(0, 4) : undefined,
            startAt: a.startAt,
            endAt: a.endAt,
            dismissible: a.dismissible !== false,
            enabled: a.enabled !== false,
          }))
      : [],
    flags: r.flags && typeof r.flags === 'object' ? r.flags : {},
    homeShelves: r.homeShelves && typeof r.homeShelves === 'object' ? r.homeShelves : {},
  };
}

class RemoteConfigState {
  config = $state<RemoteConfig>(structuredClone(DEFAULT_REMOTE_CONFIG));
  loaded = $state(false);
  lastFetchAt = $state(0);
  private dismissedIds = $state<string[]>([]);
  private timer: ReturnType<typeof setInterval> | null = null;
  private fetching = false;

  constructor() {
    try {
      this.dismissedIds = JSON.parse(localStorage.getItem(DISMISSED_KEY) ?? '[]') as string[];
    } catch {
      this.dismissedIds = [];
    }
  }

  /** Announcements active right now (enabled, inside their window, not dismissed). */
  activeAnnouncements = $derived.by(() => {
    const now = Date.now();
    return this.config.announcements.filter((a) => {
      if (a.enabled === false) return false;
      if (a.startAt && new Date(a.startAt).getTime() > now) return false;
      if (a.endAt && new Date(a.endAt).getTime() < now) return false;
      if (a.dismissible && this.dismissedIds.includes(a.id)) return false;
      return true;
    });
  });

  maintenanceActive = $derived(this.config.maintenance.enabled && !isAdminSessionBypass());

  /** Feature flag with a permissive default: unknown/offline → feature stays on. */
  flag(key: string): boolean {
    const v = this.config.flags[key];
    return v !== false;
  }

  homeShelf(key: string): boolean {
    const v = this.config.homeShelves[key];
    return v !== false;
  }

  dismiss(id: string) {
    const a = this.config.announcements.find((x) => x.id === id);
    if (a && a.dismissible === false) return;
    if (!this.dismissedIds.includes(id)) this.dismissedIds = [...this.dismissedIds, id];
    try {
      localStorage.setItem(DISMISSED_KEY, JSON.stringify(this.dismissedIds.slice(-30)));
    } catch {
      // ignore
    }
  }

  async fetchOnce(): Promise<void> {
    if (this.fetching) return;
    this.fetching = true;
    try {
      const bust = Date.now();
      // Race both CDNs; each response carries a publishedAt — take the freshest
      // valid payload so a stale CDN edge can never hold the app back.
      const picks = await Promise.allSettled(
        CONFIG_URLS.map(async (base) => {
          const ctl = new AbortController();
          const to = setTimeout(() => ctl.abort(), 8000);
          try {
            const res = await fetch(`${base}?t=${bust}`, { signal: ctl.signal, cache: 'no-store' });
            if (!res.ok) return null;
            return sanitize(await res.json());
          } finally {
            clearTimeout(to);
          }
        })
      );
      const valid = picks
        .map((p) => (p.status === 'fulfilled' ? (p.value as RemoteConfig | null) : null))
        .filter((c): c is RemoteConfig => Boolean(c));
      if (valid.length) {
        const newest = valid.reduce((a, b) =>
          (b.publishedAt ?? '') > (a.publishedAt ?? '') ? b : a
        );
        if ((newest.publishedAt ?? '') >= (this.config.publishedAt ?? '')) {
          this.config = newest;
        }
      }
      this.loaded = true;
      this.lastFetchAt = Date.now();
    } catch {
      // offline or malformed → keep current config
      this.loaded = true;
      this.lastFetchAt = Date.now();
    } finally {
      this.fetching = false;
    }
  }

  start() {
    if (this.timer) return;
    void this.fetchOnce();
    this.timer = setInterval(() => void this.fetchOnce(), POLL_MS);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}

/** Signed-in admins bypass the maintenance screen. */
export function isAdminSessionBypass(): boolean {
  try {
    return sessionStorage.getItem('aelokia:admin') === '1';
  } catch {
    return false;
  }
}

export const remoteConfig = new RemoteConfigState();
