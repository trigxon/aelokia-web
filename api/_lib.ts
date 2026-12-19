/**
 * AELOKIA Admin API — shared helpers.
 * Serverless utilities: signed sessions, rate limiting, CORS, password chain.
 * This file (leading underscore) is not deployed as a function.
 */

export const ADMIN_TOKEN_TTL_MS = 12 * 60 * 60 * 1000; // 12h sessions

const RAW_BASE = 'https://raw.githubusercontent.com/trigxon/aelokia-web/main';

/** Fallback token secret. Override with env ADMIN_SECRET for production hardening. */
const TOKEN_SECRET = 'aelokia-admin-session-v1-8f4d2c91b7e35a6d';

// ---------------------------------------------------------------------------
// Rate limiting (per warm instance; best-effort)
// ---------------------------------------------------------------------------
const buckets = new Map<string, number[]>();

export function rateLimit(key: string, limit: number, windowMs: number): boolean {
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

// ---------------------------------------------------------------------------
// CORS + JSON helpers
// ---------------------------------------------------------------------------
export const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type,Authorization',
};

export function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS_HEADERS },
  });
}

export function preflight(): Response {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

// ---------------------------------------------------------------------------
// Signed admin tokens (HMAC-SHA256)
// ---------------------------------------------------------------------------
const te = new TextEncoder();

async function hmacKey(): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    te.encode(TOKEN_SECRET),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

function b64url(buf: ArrayBuffer | Uint8Array): string {
  const b = new Uint8Array(buf as ArrayBuffer);
  let s = '';
  for (const c of b) s += String.fromCharCode(c);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function signToken(
  payload: Record<string, unknown>,
  ttlMs = ADMIN_TOKEN_TTL_MS
): Promise<string> {
  const body = { ...payload, exp: Date.now() + ttlMs };
  const data = b64url(te.encode(JSON.stringify(body)));
  const sig = b64url(await crypto.subtle.sign('HMAC', await hmacKey(), te.encode(data)));
  return `${data}.${sig}`;
}

export async function verifyToken(token: string | null | undefined): Promise<Record<string, unknown> | null> {
  if (!token) return null;
  const dot = token.lastIndexOf('.');
  if (dot <= 0) return null;
  const data = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  let expected = '';
  try {
    expected = b64url(await crypto.subtle.sign('HMAC', await hmacKey(), te.encode(data)));
  } catch {
    return null;
  }
  if (expected !== sig) return null;
  try {
    const pad = data.length % 4 === 0 ? '' : '='.repeat(4 - (data.length % 4));
    const body = JSON.parse(atob(data.replace(/-/g, '+').replace(/_/g, '/') + pad));
    if (typeof body.exp !== 'number' || body.exp < Date.now()) return null;
    return body;
  } catch {
    return null;
  }
}

export function bearerFrom(request: Request): string | null {
  const h = request.headers.get('Authorization');
  if (h?.startsWith('Bearer ')) return h.slice(7).trim();
  return null;
}

// ---------------------------------------------------------------------------
// Password chain: env ADMIN_PASSWORD → repo credentials.json → setup mode
// ---------------------------------------------------------------------------
export interface RepoCredentials {
  hash: string; // base64: salt(16) + PBKDF2-SHA256(32), 120k iterations
  createdAt: string;
}

let credCache: { at: number; cred: RepoCredentials | null } = { at: 0, cred: null };

export async function fetchRepoCredentials(): Promise<RepoCredentials | null> {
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
    // network hiccup → treat as unknown (null)
  }
  credCache = { at: now, cred };
  return cred;
}

export async function pbkdf2Hash(password: string, saltBytes?: Uint8Array): Promise<string> {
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

export async function verifyPassword(password: string, cred: RepoCredentials): Promise<boolean> {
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

export function clientIp(request: Request): string {
  return (
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    request.headers.get('x-real-ip') ||
    'unknown'
  );
}
