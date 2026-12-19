/**
 * AELOKIA Admin — login endpoint.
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
import {
  clientIp,
  fetchRepoCredentials,
  json,
  preflight,
  rateLimit,
  signToken,
  ADMIN_TOKEN_TTL_MS,
  verifyPassword,
} from '../_lib';

export const config = { runtime: 'nodejs' };

export default async function handler(request: Request): Promise<Response> {
  if (request.method === 'OPTIONS') return preflight();
  if (request.method !== 'POST') return json({ ok: false, error: 'method-not-allowed' }, 405);

  const ip = clientIp(request);
  let body: { password?: string; mode?: string } = {};
  try {
    body = (await request.json()) as { password?: string; mode?: string };
  } catch {
    return json({ ok: false, error: 'bad-request' }, 400);
  }

  // Probe: which auth mode is active?
  if (body.mode === 'status') {
    const envPassword = process.env.ADMIN_PASSWORD;
    const cred = await fetchRepoCredentials();
    const mode = envPassword ? 'env' : cred ? 'login' : 'setup';
    return json({ ok: true, mode });
  }

  const password = String(body.password ?? '');
  if (!password) return json({ ok: false, error: 'password-required' }, 400);

  if (!rateLimit(`login:${ip}`, 10, 10 * 60_000)) {
    return json({ ok: false, error: 'too-many-attempts' }, 429);
  }

  // 1) env override
  const envPassword = process.env.ADMIN_PASSWORD;
  if (envPassword && password === envPassword) {
    const token = await signToken({ role: 'admin', via: 'env' });
    return json({ ok: true, token, expiresAt: Date.now() + ADMIN_TOKEN_TTL_MS });
  }

  // 2) repo credentials
  const cred = await fetchRepoCredentials();
  if (cred && (await verifyPassword(password, cred))) {
    const token = await signToken({ role: 'admin', via: 'repo' });
    return json({ ok: true, token, expiresAt: Date.now() + ADMIN_TOKEN_TTL_MS });
  }

  // 3) nothing configured → setup mode
  if (!envPassword && !cred) {
    return json({ ok: false, error: 'setup-required', mode: 'setup' }, 401);
  }

  return json({ ok: false, error: 'invalid-credentials' }, 401);
}
