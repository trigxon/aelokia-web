// ============================================================
// Aelokia — Search suggestions (autocomplete)
// Primary: YouTube Music suggestion endpoint (measured ~0.1s,
// multilingual, typo-tolerant). Fallback: Piped /suggestions.
// ============================================================
'use strict';

const UA_BROWSER =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const REMIX_CTX = { client: { clientName: 'WEB_REMIX', clientVersion: '1.20240401.01.00', hl: 'en', gl: 'US' } };
const PIPED = ['https://api.piped.private.coffee'];

function suggestionsFromInnertube(data) {
  const out = [];
  const walk = (node, depth = 0) => {
    if (depth > 14 || !node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach((v) => walk(v, depth + 1)); return; }
    if (node.searchSuggestionRenderer) {
      const sug = node.searchSuggestionRenderer.suggestion;
      const text = Array.isArray(sug && sug.runs) ? sug.runs.map((r) => r.text || '').join('') : runsText(sug);
      if (text) out.push(text);
    }
    Object.values(node).forEach((v) => { if (v && typeof v === 'object') walk(v, depth + 1); });
  };
  walk(data);
  return out;
}

function runsText(x) {
  return Array.isArray(x && x.runs) ? x.runs.map((r) => r.text || '').join('') : x && x.simpleText || '';
}

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'public, max-age=600, stale-while-revalidate=3600');
  const q = String(req.query.q || '').trim();
  if (q.length < 2) return res.status(200).json({ suggestions: [] });

  // 1) YouTube Music suggestions (fast path)
  try {
    const r = await fetch('https://music.youtube.com/youtubei/v1/music/get_search_suggestions?prettyPrint=false', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': UA_BROWSER,
        Origin: 'https://music.youtube.com',
        Referer: 'https://music.youtube.com/',
      },
      body: JSON.stringify({ context: REMIX_CTX, input: q }),
      signal: AbortSignal.timeout(2500),
    });
    if (r.ok) {
      const data = await r.json();
      const list = suggestionsFromInnertube(data).slice(0, 8);
      if (list.length) return res.status(200).json({ suggestions: list });
    }
  } catch (e) { /* fall through */ }

  // 2) Piped fallback
  try {
    const r = await fetch(`${PIPED[0]}/suggestions?query=${encodeURIComponent(q)}`, {
      headers: { 'User-Agent': 'Aelokia/2.0' },
      signal: AbortSignal.timeout(3000),
    });
    if (r.ok) {
      const list = (await r.json()).slice(0, 8);
      return res.status(200).json({ suggestions: Array.isArray(list) ? list : [] });
    }
  } catch (e) { /* ignore */ }

  return res.status(200).json({ suggestions: [] });
};
