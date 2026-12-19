/**
 * AELOKIA Admin — session verification endpoint (self-contained).
 * POST { token } → { ok:true, expiresAt } | 401
 */
const TOKEN_SECRET = 'aelokia-admin-session-v1-8f4d2c91b7e35a6d';
const te = new TextEncoder();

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

export default async function handler(request: Request): Promise<Response> {
  if (request.method === 'OPTIONS') return preflight();
  if (request.method !== 'POST') return json({ ok: false, error: 'method-not-allowed' }, 405);

  let token = request.headers.get('Authorization')?.startsWith('Bearer ')
    ? request.headers.get('Authorization')!.slice(7).trim()
    : null;
  if (!token) {
    try {
      const body = (await request.json()) as { token?: string };
      token = body.token ?? null;
    } catch {
      token = null;
    }
  }
  const payload = await verifyToken(token);
  if (!payload || payload.role !== 'admin') {
    return json({ ok: false, error: 'invalid-session' }, 401);
  }
  return json({ ok: true, expiresAt: payload.exp });
}
