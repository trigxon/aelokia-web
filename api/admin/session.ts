/**
 * AELOKIA Admin — session verification endpoint.
 * POST { token } → { ok:true, expiresAt } | 401
 */
import { bearerFrom, json, preflight, verifyToken } from '../_lib';

export const config = { runtime: 'nodejs' };

export default async function handler(request: Request): Promise<Response> {
  if (request.method === 'OPTIONS') return preflight();
  if (request.method !== 'POST') return json({ ok: false, error: 'method-not-allowed' }, 405);

  let token = bearerFrom(request);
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
