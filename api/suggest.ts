/**
 * Aelokia web — search autocomplete proxy.
 *
 * Port of SearchRepository.getSuggestions(): YouTube-scoped Google
 * suggest queries, with the clients6 endpoint as fallback (Aelokia's
 * exact two-URL chain). GET /api/suggest?q=<query>
 */

const UA_FIREFOX =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0';

export default async function handler(req: any, res: any) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'public, max-age=60');

  const q = String(req?.query?.q ?? '').trim();
  if (!q) {
    res.status(200).json({ suggestions: [] });
    return;
  }

  const encoded = encodeURIComponent(q);
  const urls = [
    `https://suggestqueries.google.com/complete/search?client=firefox&ds=yt&q=${encoded}`,
    `https://suggestqueries-clients6.youtube.com/complete/search?client=firefox&ds=yt&q=${encoded}`,
  ];

  for (const url of urls) {
    try {
      const r = await fetch(url, {
        headers: { 'User-Agent': UA_FIREFOX, Accept: 'application/json' },
        signal: AbortSignal.timeout(5_000),
      });
      if (!r.ok) continue;
      const body = await r.text();
      // Firefox client returns bare JSON: [query, [suggestions]]
      const j = JSON.parse(body);
      const list = Array.isArray(j?.[1]) ? j[1].filter((s: any) => typeof s === 'string') : [];
      if (list.length) {
        res.status(200).json({ suggestions: list.slice(0, 8) });
        return;
      }
    } catch {
      /* try next endpoint */
    }
  }

  res.status(200).json({ suggestions: [] });
}
