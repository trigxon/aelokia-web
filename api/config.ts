/**
 * AELOKIA remote config endpoint (public, read-only).
 *
 * GET /api/config → the published admin/config.json
 *
 * Serves the remote configuration with no CDN in the path: the function
 * fetches the GitHub Contents API (freshest possible), falls back to the
 * raw CDN (≤5 min stale), and caches in memory for 60 s per warm instance.
 */
import type { Res, Req } from './_types';

const REPO_API = 'https://api.github.com/repos/trigxon/aelokia-web/contents/admin/config.json?ref=main';
const RAW_URL = 'https://raw.githubusercontent.com/trigxon/aelokia-web/main/admin/config.json';
const EMPTY = { version: 1, maintenance: { enabled: false }, announcements: [], flags: {}, homeShelves: {} };

let cache: { at: number; text: string } = { at: 0, text: '' };
const CACHE_MS = 60_000;

function send(res: Res, status: number, text: string): void {
  res.status(status);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=30');
  res.end(text);
}

async function fetchFresh(): Promise<string> {
  // 1) GitHub Contents API — freshest
  try {
    const r = await fetch(REPO_API, {
      headers: { Accept: 'application/vnd.github.raw+json', 'User-Agent': 'aelokia-config' },
    });
    if (r.ok) {
      const text = await r.text();
      JSON.parse(text); // validity check
      return text;
    }
  } catch {
    /* fall through */
  }
  // 2) raw CDN — usually ≤5 min stale
  const r2 = await fetch(`${RAW_URL}?t=${Date.now()}`, { cache: 'no-store' });
  if (r2.ok) {
    const text = await r2.text();
    JSON.parse(text);
    return text;
  }
  throw new Error('config-unavailable');
}

export const config = { runtime: 'nodejs' };

export default async function handler(req: Req, res: Res): Promise<void> {
  if (req.method === 'OPTIONS') {
    send(res, 204, '');
    return;
  }
  if (req.method !== 'GET') {
    send(res, 405, JSON.stringify({ error: 'method-not-allowed' }));
    return;
  }
  const now = Date.now();
  if (cache.text && now - cache.at < CACHE_MS) {
    send(res, 200, cache.text);
    return;
  }
  try {
    const text = await fetchFresh();
    cache = { at: now, text };
    send(res, 200, text);
  } catch {
    if (cache.text) send(res, 200, cache.text);
    else send(res, 200, JSON.stringify(EMPTY));
  }
}
