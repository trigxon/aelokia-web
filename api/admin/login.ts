/**
 * AELOKIA Admin — login endpoint (self-contained, classic Vercel signature).
 *
 * POST { password }          → { ok, token, expiresAt }  | 401 { ok:false, error }
 * POST { mode: 'status' }    → { ok:true, mode: 'setup'|'login'|'env' }
 *
 * Verification chain:
 *   1. env ADMIN_PASSWORD (set in Vercel project settings) — highest priority
 *   2. repo admin/credentials.json (PBKDF2 hash, published from the admin
 *      console on first-run setup via the owner's GitHub PAT)
 *   3. neither configured → mode:'setup' (the console offers creation)
 */

const ADMIN_TOKEN_TTL_MS = 12 * 60 * 60 * 1000;
const RAW_BASE = 'https://raw.githubusercontent.com/trigxon/aelokia-web/main';
const TOKEN_SECRET = 'aelokia-admin-session-v1-8f4d2c91b7e35a6d';
const te = new TextEncoder();

interface Req {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
}
interface Res {
  status(code: number): Res;
  setHeader(key: string, value: string): Res;
  json(data: unknown): void;
}

function send(res: Res, status: number, data: unknown): void {
  res.status(status);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.json(data);
}

// --------------------------------------------------------------- rate limiter
const buckets = new Map<string, number[]>();
function rateLimit(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  const arr = (buckets.get(key) ?? []).filter((t) => now - t < windowMs);
  if (arr.length >= limit) {
    buckets.set(key, arr);
    return false;
  }
  arr.push(now);
  buckets.set(key, arr);
  return true;
}

// ------------------------------------------------------------- signed tokens
async function hmacKey(): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', te.encode(TOKEN_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
    'verify',
  ]);
}
function b64url(buf: ArrayBuffer | Uint8Array): string {
  const b = new Uint8Array(buf as ArrayBuffer);
  let s = '';
  for (const c of b) s += String.fromCharCode(c);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export async function signToken(payload: Record<string, unknown>): Promise<string> {
  const body = { ...payload, exp: Date.now() + ADMIN_TOKEN_TTL_MS };
  const data = b64url(te.encode(JSON.stringify(body)));
  const sig = b64url(await crypto.subtle.sign('HMAC', await hmacKey(), te.encode(data)));
  return `${data}.${sig}`;
}

// ------------------------------------------------------------ password chain
interface RepoCredentials {
  hash: string;
  createdAt: string;
}
let credCache: { at: number; cred: RepoCredentials | null } = { at: 0, cred: null };
async function fetchRepoCredentials(): Promise<RepoCredentials | null> {
  const now = Date.now();
  if (now - credCache.at < 5 * 60_000) return credCache.cred;
  let cred: RepoCredentials | null = null;
  try {
    const res = await fetch(`${RAW_BASE}/admin/credentials.json?t=${Math.floor(now / 300_000)}`, {
      headers: { 'Cache-Control': 'no-cache' },
    });
    if (res.ok) {
      const data = (await res.json()) as RepoCredentials;
      if (data && typeof data.hash === 'string' && data.hash.length > 20) cred = data;
    }
  } catch {
    // network hiccup → unknown
  }
  credCache = { at: now, cred };
  return cred;
}
async function pbkdf2Hash(password: string, saltBytes?: Uint8Array): Promise<string> {
  const salt = saltBytes ?? crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', te.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as unknown as BufferSource, iterations: 120_000 },
    key,
    256
  );
  const out = new Uint8Array(16 + 32);
  out.set(salt, 0);
  out.set(new Uint8Array(bits), 16);
  return btoa(String.fromCharCode(...out));
}
async function verifyPassword(password: string, cred: RepoCredentials): Promise<boolean> {
  try {
    const raw = atob(cred.hash);
    const salt = new Uint8Array(16);
    for (let i = 0; i < 16; i++) salt[i] = raw.charCodeAt(i);
    const candidate = await pbkdf2Hash(password, salt);
    if (candidate.length !== cred.hash.length) return false;
    let diff = 0;
    for (let i = 0; i < candidate.length; i++) diff |= candidate.charCodeAt(i) ^ cred.hash.charCodeAt(i);
    return diff === 0;
  } catch {
    return false;
  }
}

export const config = { runtime: 'nodejs' };

export default async function handler(req: Req, res: Res): Promise<void> {
  if (req.method === 'OPTIONS') {
    res.status(204);
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
    res.json(null);
    return;
  }
  if (req.method !== 'POST') {
    send(res, 405, { ok: false, error: 'method-not-allowed' });
    return;
  }

  const ip = String(req.headers['x-forwarded-for'] ?? '').split(',')[0]?.trim() || 'unknown';

  const body = (req.body ?? {}) as { password?: string; mode?: string };
  if (typeof body !== 'object') {
    send(res, 400, { ok: false, error: 'bad-request' });
    return;
  }

  if (body.mode === 'status') {
    const envPassword = process.env.ADMIN_PASSWORD;
    const cred = await fetchRepoCredentials();
    send(res, 200, { ok: true, mode: envPassword ? 'env' : cred ? 'login' : 'setup' });
    return;
  }

  const password = String(body.password ?? '');
  if (!password) {
    send(res, 400, { ok: false, error: 'password-required' });
    return;
  }

  if (!rateLimit(`login:${ip}`, 10, 10 * 60_000)) {
    send(res, 429, { ok: false, error: 'too-many-attempts' });
    return;
  }

  const envPassword = process.env.ADMIN_PASSWORD;
  if (envPassword && password === envPassword) {
    send(res, 200, { ok: true, token: await signToken({ role: 'admin', via: 'env' }), expiresAt: Date.now() + ADMIN_TOKEN_TTL_MS });
    return;
  }

  const cred = await fetchRepoCredentials();
  if (cred && (await verifyPassword(password, cred))) {
    send(res, 200, { ok: true, token: await signToken({ role: 'admin', via: 'repo' }), expiresAt: Date.now() + ADMIN_TOKEN_TTL_MS });
    return;
  }

  if (!envPassword && !cred) {
    send(res, 401, { ok: false, error: 'setup-required', mode: 'setup' });
    return;
  }

  send(res, 401, { ok: false, error: 'invalid-credentials' });
}
