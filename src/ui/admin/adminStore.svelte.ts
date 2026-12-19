/**
 * AELOKIA Admin console store — session, GitHub cloud sync, audit log.
 * Lives entirely in the /admin entry; never imported by the main app.
 */
import type { Announcement, RemoteConfig } from '$src/state/remoteConfig.svelte';

const REPO = 'trigxon/aelokia-web';
const TOKEN_KEY = 'aelokia:admin-token';
const PAT_KEY = 'aelokia:admin-pat';
const AUDIT_KEY = 'aelokia:admin-audit';

// ---------------------------------------------------------------------------
// Audit log (local, optionally published to the repo)
// ---------------------------------------------------------------------------
export interface AuditEntry {
  ts: string;
  action: string;
  detail?: string;
}

function readAudit(): AuditEntry[] {
  try {
    return JSON.parse(localStorage.getItem(AUDIT_KEY) ?? '[]') as AuditEntry[];
  } catch {
    return [];
  }
}

function writeAudit(entries: AuditEntry[]) {
  try {
    localStorage.setItem(AUDIT_KEY, JSON.stringify(entries.slice(-300)));
  } catch {
    // ignore
  }
}

export function audit(action: string, detail?: string) {
  const entries = readAudit();
  entries.push({ ts: new Date().toISOString(), action, detail });
  writeAudit(entries);
}

export function getAudit(): AuditEntry[] {
  return readAudit().slice().reverse();
}

export function clearAudit() {
  writeAudit([]);
}

// ---------------------------------------------------------------------------
// Session
// ---------------------------------------------------------------------------
class AdminStore {
  token = $state<string | null>(null);
  authMode = $state<'setup' | 'login' | 'env' | 'checking'>('checking');
  expiresAt = $state(0);
  loginError = $state('');

  pat = $state('');
  patLogin = $state('');
  patStatus = $state<'none' | 'ok' | 'checking' | 'error'>('none');

  constructor() {
    try {
      this.token = localStorage.getItem(TOKEN_KEY);
      this.pat = localStorage.getItem(PAT_KEY) ?? '';
    } catch {
      /* ignore */
    }
  }

  private async api(path: string, body: unknown): Promise<{ ok: boolean; status: number; data: any }> {
    const res = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    let data: any = null;
    try {
      data = await res.json();
    } catch {
      /* non-json */
    }
    return { ok: res.ok, status: res.status, data };
  }

  async probeMode() {
    const r = await this.api('/api/admin/login', { mode: 'status' });
    if (r.ok && r.data?.mode) {
      this.authMode = r.data.mode === 'env' ? 'login' : r.data.mode;
      if (r.data.mode === 'env') this.authMode = 'login';
    } else {
      this.authMode = 'login';
    }
    return this.authMode;
  }

  async login(password: string): Promise<boolean> {
    this.loginError = '';
    const r = await this.api('/api/admin/login', { password });
    if (r.ok && r.data?.ok && r.data?.token) {
      this.token = r.data.token as string;
      this.expiresAt = r.data.expiresAt as number;
      try {
        localStorage.setItem(TOKEN_KEY, this.token);
        sessionStorage.setItem('aelokia:admin', '1');
      } catch {
        /* ignore */
      }
      audit('session.login', 'admin signed in');
      return true;
    }
    this.loginError =
      r.data?.error === 'too-many-attempts'
        ? 'Too many attempts — wait 10 minutes and try again.'
        : r.data?.error === 'setup-required'
          ? 'No administrator password is configured yet. Use First-run setup below.'
          : 'Wrong password.';
    return false;
  }

  async verifySession(): Promise<boolean> {
    if (!this.token) return false;
    const r = await this.api('/api/admin/session', { token: this.token });
    if (r.ok && r.data?.ok) {
      try {
        sessionStorage.setItem('aelokia:admin', '1');
      } catch {
        /* ignore */
      }
      return true;
    }
    this.logout(false);
    return false;
  }

  logout(rememberAudit = true) {
    if (rememberAudit) audit('session.logout', 'admin signed out');
    this.token = null;
    try {
      localStorage.removeItem(TOKEN_KEY);
      sessionStorage.removeItem('aelokia:admin');
    } catch {
      /* ignore */
    }
  }

  // -------------------------------------------------------------------------
  // GitHub PAT cloud sync
  // -------------------------------------------------------------------------
  async connectPat(pat: string): Promise<boolean> {
    this.patStatus = 'checking';
    this.pat = pat.trim();
    try {
      const res = await fetch('https://api.github.com/user', {
        headers: { Authorization: `Bearer ${this.pat}`, Accept: 'application/vnd.github+json' },
      });
      if (!res.ok) {
        this.patStatus = 'error';
        return false;
      }
      const user = (await res.json()) as { login?: string };
      this.patLogin = user.login ?? '';
      this.patStatus = 'ok';
      try {
        localStorage.setItem(PAT_KEY, this.pat);
      } catch {
        /* ignore */
      }
      // validate repo access too
      const repoRes = await fetch(`https://api.github.com/repos/${REPO}`, {
        headers: { Authorization: `Bearer ${this.pat}`, Accept: 'application/vnd.github+json' },
      });
      if (!repoRes.ok) {
        this.patStatus = 'error';
        return false;
      }
      audit('cloud.connect', `GitHub account ${this.patLogin} connected`);
      return true;
    } catch {
      this.patStatus = 'error';
      return false;
    }
  }

  disconnectPat() {
    this.pat = '';
    this.patLogin = '';
    this.patStatus = 'none';
    try {
      localStorage.removeItem(PAT_KEY);
    } catch {
      /* ignore */
    }
  }

  private ghHeaders(): Record<string, string> {
    return {
      Authorization: `Bearer ${this.pat}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
    };
  }

  /** Read a repo file's content + sha via the GitHub API. */
  async readRepoFile(path: string): Promise<{ content: string; sha: string } | null> {
    try {
      const res = await fetch(`https://api.github.com/repos/${REPO}/contents/${path}?ref=main`, {
        headers: this.ghHeaders(),
      });
      if (res.status === 404) return null;
      if (!res.ok) return null;
      const data = (await res.json()) as { content?: string; sha?: string };
      if (!data.content || !data.sha) return null;
      // atob returns a byte-per-char binary string; decode it as UTF-8.
      const bytes = Uint8Array.from(atob(data.content.replace(/\n/g, '')), (c) => c.charCodeAt(0));
      const content = new TextDecoder().decode(bytes);
      return { content, sha: data.sha };
    } catch {
      return null;
    }
  }

  /** Create/update a repo file. Returns commit sha or null. */
  async writeRepoFile(path: string, content: string, message: string): Promise<string | null> {
    try {
      const existing = await this.readRepoFile(path);
      const body = {
        message,
        content: btoa(unescape(encodeURIComponent(content))),
        branch: 'main',
        ...(existing ? { sha: existing.sha } : {}),
      };
      const res = await fetch(`https://api.github.com/repos/${REPO}/contents/${path}`, {
        method: 'PUT',
        headers: this.ghHeaders(),
        body: JSON.stringify(body),
      });
      if (!res.ok) return null;
      const data = (await res.json()) as { commit?: { sha?: string } };
      return data.commit?.sha ?? 'committed';
    } catch {
      return null;
    }
  }

  async fetchPublishedConfig(): Promise<RemoteConfig | null> {
    const file = await this.readRepoFile('admin/config.json');
    if (!file) return null;
    try {
      return JSON.parse(file.content) as RemoteConfig;
    } catch {
      return null;
    }
  }

  async publishConfig(config: RemoteConfig): Promise<boolean> {
    const ok = await this.writeRepoFile(
      'admin/config.json',
      JSON.stringify(config, null, 2) + '\n',
      'admin: publish remote config'
    );
    if (!ok) return false;
    audit('config.publish', `announcements: ${config.announcements.length}, maintenance: ${config.maintenance.enabled ? 'on' : 'off'}`);
    // best-effort audit archive publish
    const merged = [...readAudit()].slice(-300);
    await this.writeRepoFile('admin/audit-log.json', JSON.stringify({ entries: merged }, null, 2) + '\n', 'admin: publish audit log');
    return true;
  }

  /** First-run setup: publish the administrator password hash. */
  async publishCredentialsHash(hash: string): Promise<boolean> {
    const payload = JSON.stringify({ hash, createdAt: new Date().toISOString() }, null, 2) + '\n';
    const commit = await this.writeRepoFile('admin/credentials.json', payload, 'admin: create administrator credentials');
    const ok = commit !== null;
    if (ok) audit('credentials.create', 'administrator password created');
    return ok;
  }

  async telemetrySnapshot(): Promise<any | null> {
    try {
      const res = await fetch('/api/telemetry', {
        headers: { Authorization: `Bearer ${this.token ?? ''}` },
      });
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    }
  }
}

export const adminStore = new AdminStore();

// ---------------------------------------------------------------------------
// Client-side PBKDF2 — must produce byte-identical output to api/_lib.ts
// ---------------------------------------------------------------------------
export async function pbkdf2HashClient(password: string): Promise<string> {
  const te = new TextEncoder();
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', te.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as unknown as BufferSource, iterations: 120_000 },
    key,
    256
  );
  const out = new Uint8Array(16 + 32);
  out.set(salt, 0);
  out.set(new Uint8Array(bits), 16);
  let s = '';
  for (const c of out) s += String.fromCharCode(c);
  return btoa(s);
}
