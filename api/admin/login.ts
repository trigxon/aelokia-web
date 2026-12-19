/**
 * AELOKIA Admin — login endpoint (self-contained).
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

// ---------------------------------------------------------------- CORS / JSON
const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type,Authorization',
};
function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS_HEADERS },
  });
}
const preflight = () => new Response(null, { status: 204, headers: CORS_HEADERS });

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
async function signToken(payload: Record<string, unknown>): Promise<string> {
  const body = { ...payload, exp: Date.now() + ADMIN_TOKEN_TTL_MS };
  const data = b64url(te.encode(JSON.stringify(body)));
  const sig = b64url(await crypto.subtle.sign('HMAC', await hmacKey(), te.encode(data)));
  return `${data}.${sig}`;
}

// ------------------------------------------------------------ password chain
export interface RepoCredentials {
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

export default async function handler(request: Request): Promise<Response> {
  if (request.method === 'OPTIONS') return preflight();
  if (request.method !== 'POST') return json({ ok: false, error: 'method-not-allowed' }, 405);

  const ip =
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    request.headers.get('x-real-ip') ||
    'unknown';

  let body: { password?: string; mode?: string } = {};
  try {
    body = (await request.json()) as { password?: string; mode?: string };
  } catch {
    return json({ ok: false, error: 'bad-request' }, 400);
  }

  if (body.mode === 'status') {
    const envPassword = process.env.ADMIN_PASSWORD;
    const cred = await fetchRepoCredentials();
    return json({ ok: true, mode: envPassword ? 'env' : cred ? 'login' : 'setup' });
  }

  const password = String(body.password ?? '');
  if (!password) return json({ ok: false, error: 'password-required' }, 400);

  if (!rateLimit(`login:${ip}`, 10, 10 * 60_000)) {
    return json({ ok: false, error: 'too-many-attempts' }, 429);
  }

  const envPassword = process.env.ADMIN_PASSWORD;
  if (envPassword && password === envPassword) {
    const token = await signToken({ role: 'admin', via: 'env' });
    return json({ ok: true, token, expiresAt: Date.now() + ADMIN_TOKEN_TTL_MS });
  }

  const cred = await fetchRepoCredentials();
  if (cred && (await verifyPassword(password, cred))) {
    const token = await signToken({ role: 'admin', via: 'repo' });
    return json({ ok: true, token, expiresAt: Date.now() + ADMIN_TOKEN_TTL_MS });
  }

  if (!envPassword && !cred) {
    return json({ ok: false, error: 'setup-required', mode: 'setup' }, 401);
  }

  return json({ ok: false, error: 'invalid-credentials' }, 401);
}
