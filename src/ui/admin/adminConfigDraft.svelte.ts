/**
 * Shared admin config draft — the editor state for the console.
 * Loads the published config (or defaults) and tracks unsaved changes.
 */
import { DEFAULT_REMOTE_CONFIG, type Announcement, type RemoteConfig } from '$src/state/remoteConfig.svelte';
import { adminStore, audit } from './adminStore.svelte';

class AdminDraft {
  config = $state<RemoteConfig>(structuredClone(DEFAULT_REMOTE_CONFIG));
  loaded = $state(false);
  loading = $state(false);
  dirty = $state(false);
  publishing = $state(false);
  lastPublishAt = $state('');
  statusMessage = $state('');
  statusKind = $state<'ok' | 'error' | ''>('');

  async load(force = false) {
    if (this.loaded && !force) return;
    this.loading = true;
    const pub = await adminStore.fetchPublishedConfig();
    this.config = pub ?? structuredClone(DEFAULT_REMOTE_CONFIG);
    this.lastPublishAt = this.config.publishedAt ?? '';
    this.loaded = true;
    this.loading = false;
    this.dirty = false;
  }

  touch() {
    this.dirty = true;
  }

  async publish(): Promise<boolean> {
    if (!adminStore.pat) {
      this.flash('Connect a GitHub token in Cloud Sync first — publishing writes to the repository.', 'error');
      return false;
    }
    this.publishing = true;
    const next: RemoteConfig = {
      ...this.config,
      version: this.config.version ?? 1,
      publishedAt: new Date().toISOString(),
      publishedBy: 'admin',
    };
    const ok = await adminStore.publishConfig(next);
    this.publishing = false;
    if (ok) {
      this.config = next;
      this.lastPublishAt = next.publishedAt ?? '';
      this.dirty = false;
      this.flash('Published — visitors pick it up within a minute or two.', 'ok');
    } else {
      this.flash('Publish failed — check the GitHub token permissions and try again.', 'error');
    }
    return ok;
  }

  flash(msg: string, kind: 'ok' | 'error') {
    this.statusMessage = msg;
    this.statusKind = kind;
    setTimeout(() => {
      this.statusMessage = '';
      this.statusKind = '';
    }, 4200);
  }

  // ------- announcements -------
  addAnnouncement() {
    this.config.announcements = [
      ...this.config.announcements,
      { id: `a${Date.now().toString(36)}`, text: '', style: 'purple', dismissible: true, enabled: true },
    ];
    this.touch();
  }

  updateAnnouncement(id: string, patch: Partial<Announcement>) {
    this.config.announcements = this.config.announcements.map((a) => (a.id === id ? { ...a, ...patch } : a));
    this.touch();
  }

  removeAnnouncement(id: string) {
    this.config.announcements = this.config.announcements.filter((a) => a.id !== id);
    this.touch();
    audit('announcement.remove', id);
  }

  moveAnnouncement(id: string, dir: -1 | 1) {
    const idx = this.config.announcements.findIndex((a) => a.id === id);
    const swap = idx + dir;
    if (idx < 0 || swap < 0 || swap >= this.config.announcements.length) return;
    const list = [...this.config.announcements];
    [list[idx], list[swap]] = [list[swap], list[idx]];
    this.config.announcements = list;
    this.touch();
  }

  // ------- maintenance + flags -------
  setMaintenance(enabled: boolean, message?: string) {
    this.config.maintenance = { enabled, message: message ?? this.config.maintenance.message };
    this.touch();
    audit('maintenance.set', enabled ? 'enabled' : 'disabled');
  }

  setFlag(key: string, value: boolean) {
    this.config.flags = { ...this.config.flags, [key]: value };
    this.touch();
    audit('flag.set', `${key} → ${value ? 'on' : 'off'}`);
  }
}

export const adminDraft = new AdminDraft();

/** Feature flags supervised by the console (all default on). */
export const FLAG_DEFS: { key: string; label: string; hint: string }[] = [
  { key: 'nav_stats', label: 'Stats', hint: 'Listening statistics page in the side rail' },
  { key: 'nav_podcasts', label: 'Podcasts', hint: 'Podcasts page in the side rail' },
  { key: 'nav_store', label: 'Store', hint: 'Plugin & theme store in the side rail' },
  { key: 'nav_jam', label: 'Jam', hint: 'Listen-together page in the side rail' },
  { key: 'eq', label: '15-band equalizer', hint: 'The equalizer dock panel' },
];
