/**
 * AELOKIA Admin — session verification endpoint (classic Vercel signature).
 * POST { token } → { ok:true, expiresAt } | 401
 */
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

  const auth = req.headers['authorization'];
  let token = typeof auth === 'string' && auth.startsWith('Bearer ') ? auth.slice(7).trim() : null;
  const body = (req.body ?? {}) as { token?: string };
  if (!token && body && typeof body.token === 'string') token = body.token;

  const payload = await verifyToken(token);
  if (!payload || payload.role !== 'admin') {
    send(res, 401, { ok: false, error: 'invalid-session' });
    return;
  }
  send(res, 200, { ok: true, expiresAt: payload.exp });
}
