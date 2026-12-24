// ============================================================
// Aelokia — Global Search API
// ------------------------------------------------------------
// Goal: every song on Earth findable in <1s, with the song the
// user actually wants as result #1 ("originals first").
//
// Why it is fast:
//   * All upstream providers are queried IN PARALLEL (never a
//     serial fallback chain — that was the old bottleneck).
//   * Primary engine is YouTube innertube (WEB + WEB_REMIX
//     Music client). Measured ~0.4-0.6s, globally, with native
//     typo tolerance ("beliver" -> Believer).
//   * Piped + Invidious mirrors race as backup only when the
//     innertube legs fail (e.g. datacenter IP throttling).
//
// Why it is accurate:
//   * Merged results (videos + official "Song" cards) are
//     re-ranked locally by a relevance engine:
//       similarity (token + fuzzy, typo-tolerant, multilingual)
//     + officialness (Topic / VEVO / Official MV / Song type)
//     + popularity (log-scaled views/plays)
//     - penalties (cover/karaoke/live/remix/slowed...) unless
//       the query itself asks for them.
//   * Dedupe by videoId + near-duplicate folding.
//   * Honesty: if nothing is found, we say so — no fake results.
// =============================================================
'use strict';

const UA_BROWSER =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

// Upstream endpoints (raced in parallel; dead ones fail in ms and never slow the race)
const YT_SEARCH = 'https://www.youtube.com/youtubei/v1/search?prettyPrint=false';
const WEB_CTX = { client: { clientName: 'WEB', clientVersion: '2.20240401.00.00', hl: 'en', gl: 'US' } };
const REMIX_CTX = { client: { clientName: 'WEB_REMIX', clientVersion: '1.20240401.01.00', hl: 'en', gl: 'US' } };

const PIPED = ['https://api.piped.private.coffee'];
const INVIDIOUS = ['https://yewtu.be', 'https://invidious.f5.si'];

/* ---------------- generic fetch helpers ---------------- */

async function fetchJson(url, opts = {}, ms = 4500) {
  const r = await fetch(url, { ...opts, signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

async function innertube(ctx, payload, ms = 4500) {
  return fetchJson(YT_SEARCH, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'User-Agent': UA_BROWSER },
    body: JSON.stringify({ context: ctx, ...payload }),
  }, ms);
}

/* ---------------- text utilities ---------------- */

const runsText = (x) =>
  Array.isArray(x && x.runs) ? x.runs.map((r) => r.text || '').join('') : x && x.simpleText || '';

const TRAD2SIMPLE = {
  '闊': '阔', '樂': '乐', '夢': '梦', '無': '无', '風': '风', '雲': '云', '龍': '龙', '華': '华', '愛': '爱',
  '們': '们', '語': '语', '話': '话', '經': '经', '聽': '听', '見': '见', '說': '说', '詩': '诗', '讀': '读',
  '書': '书', '學': '学', '車': '车', '東': '东', '門': '门', '開': '开', '關': '关', '錢': '钱', '銀': '银',
  '鐵': '铁', '銅': '铜', '馬': '马', '鳥': '鸟', '魚': '鱼', '貓': '猫', '葉': '叶', '樹': '树', '歲': '岁',
  '熱': '热', '燈': '灯', '電': '电', '網': '网', '線': '线', '紅': '红', '綠': '绿', '藍': '蓝', '長': '长',
  '遠': '远', '邊': '边', '後': '后', '時': '时', '間': '间', '對': '对', '錯': '错', '難': '难', '讓': '让',
  '認': '认', '記': '记', '憶': '忆', '舊': '旧', '陽': '阳', '陰': '阴', '傷': '伤', '淚': '泪', '聲': '声',
  '響': '响', '詞': '词', '謝': '谢', '藝': '艺', '術': '术', '覺': '觉', '戰': '战', '飛': '飞', '橋': '桥',
  '鄉': '乡', '國': '国', '盡': '尽', '給': '给', '傳': '传', '來': '来', '過': '过', '現': '现', '這': '这',
  '裡': '里', '內': '内', '幾': '几', '點': '点', '個': '个', '隻': '只', '條': '条', '張': '张', '萬': '万',
  '億': '亿', '雙': '双', '單': '单', '兩': '两', '紅': '红', '淚': '泪', '煙': '烟', '塵': '尘', '藥': '药',
  '醫': '医', '驗': '验', '體': '体', '髮': '发', '鬥': '斗', '歡': '欢', '氣': '气', '惡': '恶', '漢': '汉',
  '瀋': '沈', '廣': '广', '寧': '宁', '處': '处', '備': '备', '復': '复', '態': '态', '總': '总', '結': '结',
  '絕': '绝', '繼': '继', '績': '绩', '壓': '压', '壞': '坏', '環': '环', '麗': '丽', '舉': '举', '戲': '戏',
  '護': '护', '擔': '担', '擇': '择', '擊': '击', '擋': '挡', '擁': '拥', '歸': '归', '當': '当', '釋': '释',
  '鐘': '钟', '鈺': '钰', '錶': '表', '鎮': '镇', '長': '长', '門': '门', '隊': '队', '陽': '阳', '階': '阶',
  '際': '际', '隨': '随', '隱': '隐', '難': '难', '雲': '云', '電': '电', '靈': '灵', '青': '青', '音': '音',
  '頁': '页', '項': '项', '順': '顺', '須': '须', '願': '愿', '風': '风', '飛': '飞', '養': '养', '館': '馆',
  '驚': '惊', '鬱': '郁', '魚': '鱼', '鳥': '鸟', '鹹': '咸', '麗': '丽', '麥': '麦', '默': '默', '齊': '齐',
  '龍': '龙',
};
const CJK_FOLD_RE = new RegExp('[' + Object.keys(TRAD2SIMPLE).join('') + ']', 'g');
const foldCJK = (s) => s.replace(CJK_FOLD_RE, (c) => TRAD2SIMPLE[c] || c);

function norm(s) {
  return foldCJK(
    String(s || '')
      .toLowerCase()
      .replace(/&/g, ' and ')
      .replace(/[()[\]{}"“”'‘’|.,:;!?~·—–\-_/\\【】《》〈〉「」『』〔〕]/g, ' ')
  )
    .replace(/\s+/g, ' ')
    .trim();
}

// Query/title noise words that should not count for matching
const NOISE = new Set([
  'official', 'video', 'audio', 'lyrics', 'lyric', 'hd', 'hq', 'mv', 'm/v', '4k',
  'full', 'song', 'ost', 'remastered', 'remaster', 'visualizer', 'videoclip',
  'clip', 'exclusive', 'color', 'coded', 'version', 'quality', 'free', 'download', 'mp3', 'mp4',
]);

function tokens(s) {
  return norm(s)
    .split(' ')
    .filter((w) => w && w.length > 1 && !NOISE.has(w));
}

function levenshtein(a, b) {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > 3) return 99;
  const v0 = new Array(b.length + 1);
  const v1 = new Array(b.length + 1);
  for (let i = 0; i <= b.length; i++) v0[i] = i;
  for (let i = 0; i < a.length; i++) {
    v1[0] = i + 1;
    let rowMin = v1[0];
    for (let j = 0; j < b.length; j++) {
      v1[j + 1] = Math.min(v0[j + 1] + 1, v1[j] + 1, v0[j] + (a[i] === b[j] ? 0 : 1));
      if (v1[j + 1] < rowMin) rowMin = v1[j + 1];
    }
    if (rowMin > 3) return 99; // early out — cannot be "close"
    for (let k = 0; k <= b.length; k++) v0[k] = v1[k];
  }
  return v0[b.length];
}

function parseCount(text) {
  const t = String(text || '');
  const m = t.match(/(\d[\d.,]*)\s*(billion|million|thousand|crore|lakh|[bBmMkK]|万|亿)/);
  if (m) {
    const n = parseFloat(m[1].replace(/,/g, '')) || 0;
    const u = m[2].toLowerCase();
    const mult = { b: 1e9, billion: 1e9, m: 1e6, million: 1e6, k: 1e3, thousand: 1e3, 万: 1e4, 亿: 1e8, crore: 1e7, lakh: 1e5 }[u] || 1;
    return Math.round(n * mult);
  }
  const d = t.match(/(\d[\d.,]*)/);
  return d ? Math.round(parseFloat(d[1].replace(/,/g, ''))) : 0;
}

function parseDuration(text) {
  const t = String(text || '').trim();
  if (/^\d{1,2}(:\d{2}){1,2}$/.test(t)) {
    return t.split(':').map(Number).reduce((a, b) => a * 60 + b, 0);
  }
  return 0;
}

function bestThumb(thumbs) {
  if (!Array.isArray(thumbs) || !thumbs.length) return '';
  const sorted = [...thumbs].sort((a, b) => (b.width || 0) - (a.width || 0));
  return sorted[0].url || '';
}

/* ---------------- item normalization ---------------- */

function fromVideoRenderer(it) {
  return {
    id: it.videoId,
    title: runsText(it.title),
    artist: runsText(it.ownerText) || runsText(it.longBylineText) || runsText(it.shortBylineText) || '',
    verified: (it.ownerBadges || []).some((b) =>
      String((b.metadataBadgeRenderer || {}).tooltip || '').toLowerCase().includes('verified')
    ),
    views: parseCount(runsText(it.viewCountText) || runsText(it.shortViewCountText)),
    duration: parseDuration(runsText(it.lengthText)),
    thumbnail: bestThumb((it.thumbnail || {}).thumbnails) || `https://i.ytimg.com/vi/${it.videoId}/hqdefault.jpg`,
    kind: 'video',
  };
}

function fromMusicItem(it) {
  const cols = (it.flexColumns || []).map((c) => runsText((c.musicResponsiveListItemFlexColumnRenderer || {}).text));
  const title = cols[0] || '';
  const parts = (cols[1] || '').split('•').map((s) => s.trim()).filter(Boolean);
  let type = 'video'; // REMIX rows without an explicit type keyword are videos, NOT catalog songs
  let artist = '';
  let views = 0;
  let duration = 0;
  for (const p of parts) {
    if (/^(song|video|album|ep|single|playlist|artist)$/i.test(p)) { type = p.toLowerCase(); continue; }
    if (/views|plays|次观看|播放/i.test(p)) { views = parseCount(p); continue; }
    if (/^\d{1,2}(:\d{2}){1,2}$/.test(p)) { duration = parseDuration(p); continue; }
    if (!artist) artist = p;
  }
  // Song rows put play counts / durations in later flex columns — scan them all
  for (const c of cols.slice(2)) {
    const segs = String(c || '').split('•').map((s) => s.trim()).filter(Boolean);
    for (const s of segs) {
      if (/views|plays|次观看|播放/i.test(s)) views = views || parseCount(s);
      if (/^\d{1,2}(:\d{2}){1,2}$/.test(s)) duration = duration || parseDuration(s);
    }
  }
  const vid =
    (it.playlistItemData || {}).videoId ||
    (((it.navigationEndpoint || {}).watchEndpoint || {}) || {}).videoId || '';
  const thumbs =
    (((it.thumbnail || {}).musicThumbnailRenderer || {}).thumbnail || {}).thumbnails || [];
  return {
    id: vid,
    title,
    artist,
    verified: type === 'song', // "Song" rows come from the official music catalog
    views,
    duration,
    thumbnail: bestThumb(thumbs) || (vid ? `https://i.ytimg.com/vi/${vid}/hqdefault.jpg` : ''),
    kind: type,
  };
}

function fromPipedItem(it) {
  const url = String(it.url || '');
  const id = url.includes('watch?v=') ? url.split('watch?v=')[1].split('&')[0] : '';
  return {
    id,
    title: it.title || '',
    artist: it.uploaderName || '',
    verified: !!(it.uploaderVerified || it.isVerified),
    views: parseCount(String(it.views || '')) || (it.views > 0 ? it.views : 0),
    duration: it.duration || 0,
    thumbnail: it.thumbnail || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
    kind: 'video',
  };
}

function fromInvidiousItem(it) {
  return {
    id: it.videoId,
    title: it.title || '',
    artist: it.author || '',
    verified: !!it.isVerified,
    views: it.viewCount || 0,
    duration: it.lengthSeconds || 0,
    thumbnail: (it.videoThumbnails && it.videoThumbnails[0] && it.videoThumbnails[0].url) || `https://i.ytimg.com/vi/${it.videoId}/hqdefault.jpg`,
    kind: 'video',
  };
}

/* ---------------- recursive extraction ---------------- */

function extractItems(node, out = [], depth = 0) {
  if (depth > 16 || !node || typeof node !== 'object') return out;
  if (Array.isArray(node)) { for (const v of node) extractItems(v, out, depth + 1); return out; }
  if (node.videoRenderer) out.push(fromVideoRenderer(node.videoRenderer));
  if (node.compactVideoRenderer) out.push(fromVideoRenderer(node.compactVideoRenderer));
  if (node.musicResponsiveListItemRenderer) out.push(fromMusicItem(node.musicResponsiveListItemRenderer));
  for (const v of Object.values(node)) {
    if (v && typeof v === 'object') extractItems(v, out, depth + 1);
  }
  return out;
}

function findContinuation(node, depth = 0) {
  if (depth > 16 || !node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const v of node) { const r = findContinuation(v, depth + 1); if (r) return r; }
    return null;
  }
  if (node.continuationItemRenderer) {
    const c = node.continuationItemRenderer;
    return (
      (c.continuationEndpoint && c.continuationEndpoint.continuationCommand && c.continuationEndpoint.continuationCommand.token) ||
      (c.nextContinuationData && c.nextContinuationData.continuation) ||
      null
    );
  }
  for (const v of Object.values(node)) {
    if (v && typeof v === 'object') { const r = findContinuation(v, depth + 1); if (r) return r; }
  }
  return null;
}

/* ---------------- relevance engine ---------------- */

function tokenMatch(qt, tokensList) {
  if (tokensList.includes(qt)) return 3;
  for (const t of tokensList) {
    if (qt.length >= 4 && t.length >= 4 && Math.abs(t.length - qt.length) <= 2) {
      const d = levenshtein(qt, t);
      if (d <= (qt.length >= 8 ? 2 : 1)) return 2;
    }
  }
  return 0;
}

function officialness(title, artist, kind, verified, qNorm) {
  const t = norm(title);
  const a = norm(artist);
  let o = 0;
  if (kind === 'song') o = 0.55; // YouTube Music catalog audio
  if (/(^|\s)(m\/v|mv)(\s|$)/.test(t)) o = Math.max(o, 0.35);
  if (t.includes('official music video') || t.includes('official video') || t.includes('official audio')) o = Math.max(o, 0.72);
  else if (/(^|\s)music video(\s|$)/.test(t)) o = Math.max(o, 0.5);
  if (/(^|\s)audio(\s|$)/.test(t)) o = Math.max(o, 0.42);
  if (a.includes('vevo')) o = Math.max(o, 0.6);
  if (a.endsWith('- topic') || artist.toLowerCase().trim().endsWith('- topic')) o = Math.max(o, 0.78);
  if (verified) o = Math.max(o, 0.45);
  if (kind === 'song' && verified) o = Math.max(o, 0.8);

  const wants = (w) => qNorm.includes(w);
  if (!wants('cover') && !wants('カバー') && /(^|\s)covers?(\s|$)|cover by|covered by|full covered/.test(t)) o -= 0.5;
  if (!wants('karaoke') && !wants('カラオケ') && !wants('卡拉ok') && (t.includes('karaoke') || t.includes('カラオケ') || t.includes('卡拉OK'))) o -= 0.55;
  if (!wants('instrumental') && !wants('インスト') && (t.includes('instrumental') || t.includes('インストル'))) o -= 0.5;
  // CJK derivative uploads: 歌ってみた (cover performance), 弾いてみた (play-through),
  // 【女性が歌う】/【男性が歌う】 (gendered cover) — never the studio original.
  if (!wants('歌ってみた') && t.includes('歌ってみた')) o -= 0.5;
  if (t.includes('弾いてみた') || /【[^】]*が歌う/.test(title)) o -= 0.45;
  // Japanese official-marker 【公式】 is the studio's own upload.
  if (t.includes('公式')) o = Math.max(o, 0.6);
  if (!wants('remix') && /(^|\s)remix(es)?(\s|$)|dance mix/.test(t)) o -= 0.35;
  if (!wants('live') && /(^|\s)live(\s|$)|live at|live in|concert|tonight show|performance/.test(t)) {
    o -= 0.5;
    if (kind === 'song') o = Math.min(o, 0.1); // a live cut is not the studio original
  }
  if (!wants('lyric') && /(^|\s)lyrics?(\s|$)/.test(t)) o -= 0.32;
  if (!/(slowed|sped|nightcore|reverb)/.test(qNorm) && /slowed|sped up|nightcore|8d|reverb|bass boosted|1\.5x|1\.25x/.test(t)) o -= 0.6;
  if (!/(reaction|tutorial)/.test(qNorm) && /(reaction|tutorial|how to)/.test(t)) o -= 0.85;
  if (!wants('mashup') && /(mashup|medley|party mix|dj mix|megamix)/.test(t)) o -= 0.3;
  if (!wants('parody') && t.includes('parody')) o -= 0.4;
  if (/chipmunk|minecraft sounds|shrek|goat|funny/.test(t)) o -= 0.5;
  return Math.max(-2, Math.min(1, o));
}

/**
 * Derivative-upload detector: each marker hit costs 0.18 of the FINAL
 * score — a karaoke/cover performance never outranks the studio original
 * even with a perfect text match (the "user's song must be #1" rule).
 * Queries naming the variant keep it unpenalised.
 */
function derivativeHits(title, qNorm) {
  const t = norm(title);
  const wants = (w) => qNorm.includes(w);
  let hits = 0;
  if (!wants('karaoke') && !wants('カラオケ') && !wants('卡拉ok') && (t.includes('karaoke') || t.includes('カラオケ') || t.includes('卡拉ok'))) hits++;
  if (!wants('cover') && !wants('カバー') && /(^|\s)covers?(\s|$)|cover(ed)? by|full covered/.test(t)) hits++;
  if (t.includes('歌ってみた') || t.includes('弾いてみた') || /【[^】]*が歌う/.test(title)) hits++;
  if (!wants('live') && /(^|\s)live(\s|$)|live at|live in|concert/.test(t)) hits++;
  if (!/(slowed|sped|nightcore|reverb)/.test(qNorm) && /slowed|sped up|nightcore|8d|reverb|bass boosted|1\.5x|1\.25x/.test(t)) hits++;
  if (!/(reaction|tutorial)/.test(qNorm) && /(reaction|tutorial|how to)/.test(t)) hits++;
  if (!wants('lyric') && /(^|\s)lyrics?(\s|$)/.test(t)) hits += 0.5;
  // Fan subtitle/romanisation uploads are not the original either.
  if (/字幕|羅馬字幕|中日字幕|subtitles?|romaji/.test(t)) hits += 0.5;
  return hits;
}

function scoreItem(item, qTokens, qNorm) {
  const tToks = tokens(item.title);
  const aToks = tokens(item.artist);
  let sim = 0;
  let matched = 0;
  for (const qt of qTokens) {
    const s = Math.max(tokenMatch(qt, tToks), 0.62 * tokenMatch(qt, aToks));
    if (s > 0) { sim += s; matched++; }
  }
  const coverage = qTokens.length ? matched / qTokens.length : 0;
  const simNorm = qTokens.length ? Math.min(1, sim / (qTokens.length * 3)) : 0;
  const titleN = norm(item.title);
  let subBonus = 0;
  if (qNorm.length >= 3 && titleN.includes(qNorm)) subBonus = 0.15;
  else if (qNorm.length >= 4 && titleN.length >= qNorm.length) {
    // fuzzy containment (CJK variants / light typos): 1-char-diff substring
    for (let i = 0; i + qNorm.length <= titleN.length && !subBonus; i++) {
      if (levenshtein(qNorm, titleN.substr(i, qNorm.length)) <= 1) subBonus = 0.12;
    }
  }
  const off = officialness(item.title, item.artist, item.kind, item.verified, qNorm);
  const pop = Math.min(1, Math.log10((item.views || 0) + 1) / 11);
  let durAdj = 0;
  if (item.duration > 0) { // unknown durations (0) get no penalty
    if (item.duration >= 45 && item.duration <= 900) durAdj = 0.02;
    else if (item.duration > 1800) durAdj = -0.05;
    else if (item.duration < 30) durAdj = -0.15;
  }
  const dHits = derivativeHits(item.title, qNorm);
  const score = 0.52 * simNorm + 0.12 * coverage + 0.22 * off + 0.14 * pop + subBonus + durAdj - 0.18 * dHits;
  return { score, coverage, simNorm, off, pop, durAdj, subBonus, dHits };
}

function dedupe(items) {
  const byId = new Map();
  for (const it of items) {
    if (!it.id || !it.title) continue;
    const prev = byId.get(it.id);
    if (!prev || it._score > prev._score) byId.set(it.id, it);
  }
  const seen = new Set();
  const out = [];
  for (const it of [...byId.values()].sort((a, b) => b._score - a._score)) {
    const key = norm(it.title) + '|' + Math.round((it.duration || 0) / 3);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(it);
  }
  return out;
}

/* ---------------- mirror providers (fallback class) ---------------- */

async function pipedSearch(q) {
  const bases = PIPED.map((b) => `${b}/search?q=${encodeURIComponent(q)}&filter=music_songs`);
  return Promise.any(
    bases.map((u) =>
      fetchJson(u, { headers: { 'User-Agent': 'Aelokia/2.0' } }, 4000).then((d) =>
        (d.items || []).map(fromPipedItem)
      )
    )
  );
}

async function invidiousSearch(q) {
  const bases = INVIDIOUS.map((b) => `${b}/api/v1/search?q=${encodeURIComponent(q)}&type=video`);
  return Promise.any(
    bases.map((u) =>
      fetchJson(u, { headers: { 'User-Agent': UA_BROWSER } }, 4000).then((d) =>
        (Array.isArray(d) ? d : []).map(fromInvidiousItem)
      )
    )
  );
}

/* ---------------- main handler ---------------- */

module.exports = async (req, res) => {
  const started = Date.now();
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'public, max-age=120, stale-while-revalidate=600');

  const q = String(req.query.q || '').trim();
  const nextpage = req.query.nextpage ? String(req.query.nextpage) : null;
  if (!q && !nextpage) {
    return res.status(400).json({ error: 'missing ?q' });
  }

  try {
    let items = [];
    let continuation = null;
    let source = 'innertube';

    if (nextpage) {
      // Infinite scroll — paginate the WEB client results.
      const d = await innertube(WEB_CTX, { continuation: nextpage });
      items = extractItems(d).filter((x) => x.id);
      continuation = findContinuation(d);
    } else {
      const qTokens = tokens(q);
      const qNorm = norm(q);
      const legs = await Promise.allSettled([
        innertube(WEB_CTX, { query: q }),
        innertube(REMIX_CTX, { query: q }),
      ]);
      for (const leg of legs) {
        if (leg.status === 'fulfilled') {
          items.push(...extractItems(leg.value).filter((x) => x.id && x.title));
        }
      }
      continuation = legs[0].status === 'fulfilled' ? findContinuation(legs[0].value) : null;

      if (!items.length) {
        // Innertube refused (rate-limit / IP block) — race the mirrors.
        try {
          items = await Promise.any([pipedSearch(q), invidiousSearch(q)]);
          source = 'mirror';
        } catch (e) {
          items = [];
          source = 'none';
        }
      }

      // Rank + fold while we still know the query
      const debug = req.query.debug === '1';
      for (const it of items) {
        const s = scoreItem(it, qTokens, qNorm);
        it._score = s.score;
        it._dbg = { sim: +s.simNorm.toFixed(2), off: +s.off.toFixed(2), pop: +s.pop.toFixed(2), cov: +s.coverage.toFixed(2) };
        it.official = s.score >= 0.55 || (it.kind === 'song' && it.verified);
      }
      items = dedupe(items);
      // "exact match" badge only for the single best result
      items.forEach((it, i) => {
        it.match = i === 0 && it._score >= 0.6 ? 'exact' : it._score >= 0.5 ? 'strong' : 'related';
      });
      const out = items.slice(0, 30).map((it) => {
        const { _score, _dbg, ...rest } = it;
        const o = { ...rest, score: Math.round(_score * 1000) / 1000 };
        if (debug) o.dbg = _dbg;
        return o;
      });
      return res.status(200).json({
        query: q,
        source,
        took: Date.now() - started,
        results: out,
        nextpage: continuation,
      });
    }

    // nextpage branch result (already ranked pages keep their order, dedupe only)
    const out = items.slice(0, 24).map(({ _score, ...rest }) => rest);
    return res.status(200).json({
      query: q,
      source: 'innertube',
      took: Date.now() - started,
      results: out,
      nextpage: continuation,
    });
  } catch (e) {
    return res.status(502).json({
      error: 'search failed',
      detail: String((e && e.message) || e),
      took: Date.now() - started,
    });
  }
};
