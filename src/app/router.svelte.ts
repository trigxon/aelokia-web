export interface RouteEntry {
  path: string;
  params: Record<string, string>;
}

/**
 * Web router state.
 *
 * The original LastWave Desktop router was an in-memory back-stack (no URLs —
 * a desktop app doesn't have any). The web port keeps that exact stack
 * behavior for the in-app Back/Forward buttons AND mirrors it into the
 * browser URL via the location hash, so the website-grade requirements all
 * hold: refresh keeps the page, browser Back/Forward work, and routes are
 * deep-linkable/shareable (`#/album/...`, `#/search`, …). The hash form keeps
 * every route working under the SPA rewrite without a server config change.
 */
class RouterState {
  history = $state<string[]>(['/home']);
  index = $state(0);

  path = $derived(this.history[this.index] ?? '/home');
  canGoBack = $derived(this.index > 0);
  canGoForward = $derived(this.index < this.history.length - 1);

  /** true once the initial hash has been read; prevents a spurious first push. */
  private synced = false;

  /** Route map: in-app path → hash. */
  private toHash(path: string): string {
    const normalized = path.startsWith('/') ? path : `/${path}`;
    return `#${normalized}`;
  }

  /** Hash → in-app path ('' → /home). */
  private fromHash(hash: string): string {
    const raw = hash.replace(/^#/, '');
    if (!raw || raw === '/') return '/home';
    return raw.startsWith('/') ? raw : `/${raw}`;
  }

  /** Read the current hash (guarded for non-browser environments). */
  private currentHash(): string {
    try { return typeof location !== 'undefined' ? location.hash : ''; } catch { return ''; }
  }

  /** Reflect the active route into the URL without triggering another entry. */
  private syncUrl(path: string, replace = false): void {
    try {
      if (typeof history === 'undefined') return;
      const target = this.toHash(path);
      if (this.currentHash() !== target) {
        if (replace) history.replaceState(null, '', target);
        else history.pushState(null, '', target);
      }
    } catch { /* non-browser context */ }
  }

  /** Boot from the URL (deep link) or /home. Called once on mount. */
  initFromLocation(): void {
    if (this.synced) return;
    this.synced = true;
    const hash = this.currentHash();
    if (hash) {
      const path = this.fromHash(hash);
      this.history = [path];
      this.index = 0;
    }
    // Nothing in the hash → keep the default /home stack.
    this.syncUrl(this.path, true);
  }

  /** Browser Back/Forward — walk the stack, mirror without pushing. */
  private onPopState = (): void => {
    const path = this.fromHash(this.currentHash());
    if (path === this.path) return;
    // The stack already contains the walkable history; find the entry.
    const at = this.history.indexOf(path);
    if (at >= 0) {
      this.index = at;
    } else {
      // A deep link arrived that isn't in the stack — append it.
      const next = this.history.slice(0, this.index + 1);
      next.push(path);
      this.history = next;
      this.index = next.length - 1;
    }
  };

  /** Attach browser history listeners. Called once on mount. */
  attach(): void {
    if (typeof window === 'undefined') return;
    window.addEventListener('popstate', this.onPopState);
    // Coverage for hash edits/manual hashchange without popstate in some engines.
    window.addEventListener('hashchange', this.onPopState);
  }

  /** Detach (tests / teardown). */
  detach(): void {
    if (typeof window === 'undefined') return;
    window.removeEventListener('popstate', this.onPopState);
    window.removeEventListener('hashchange', this.onPopState);
  }

  navigate(path: string) {
    const normalized = path.startsWith('/') ? path : `/${path}`;
    if (normalized === this.path) return;
    const next = this.history.slice(0, this.index + 1);
    next.push(normalized);
    this.history = next;
    this.index = next.length - 1;
    this.syncUrl(normalized);
  }

  back() {
    if (this.canGoBack) {
      this.index -= 1;
      this.syncUrl(this.history[this.index]);
    }
  }

  forward() {
    if (this.canGoForward) {
      this.index += 1;
      this.syncUrl(this.history[this.index]);
    }
  }

  matches(prefix: string): boolean {
    return this.path === prefix || this.path.startsWith(`${prefix}/`);
  }

  segment(idx: number): string {
    return this.path.split('/').filter(Boolean)[idx] ?? '';
  }
}

export const router = new RouterState();
