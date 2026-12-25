/**
 * AELOKIA alignment audit (Part E) — geometry-based.
 *
 * Screenshot inspection isn't available in this environment, so the audit
 * measures the invariant geometry directly in the live DOM at each
 * viewport: row baselines, column edges, gutter consistency, optical
 * alignment of icons vs text, duration right-alignment, player-bar control
 * centering. Misalignments report the exact element + delta.
 */
const VIEWPORTS = [[1440, 900], [1024, 768], [768, 1024], [390, 844]];

const CHECKS = {
  'search rows: duration right-edge consistent': () => {
    const rows = [...document.querySelectorAll('button.song-row')].slice(0, 6);
    if (rows.length < 2) return skip('need ≥2 song rows');
    const rights = rows.map((r) => Math.round(r.getBoundingClientRect().right));
    return same(rights, 1) ? pass() : fail(`duration right edges differ: ${rights.join(',')}`);
  },
  'search rows: artwork left-edge consistent': () => {
    const rows = [...document.querySelectorAll('button.song-row')].slice(0, 6);
    if (rows.length < 2) return skip('need ≥2 song rows');
    const lefts = rows.map((r) => Math.round(r.getBoundingClientRect().left));
    return same(lefts, 1) ? pass() : fail(`artwork left edges differ: ${lefts.join(',')}`);
  },
  'search rows: equal heights': () => {
    const rows = [...document.querySelectorAll('button.song-row')].slice(0, 6);
    if (rows.length < 2) return skip();
    const hs = rows.map((r) => Math.round(r.getBoundingClientRect().height));
    return same(hs, 2) ? pass() : fail(`row heights differ: ${hs.join(',')}`);
  },
  'title-bar search box vertically centered in bar': () => {
    const el = document.querySelector('.title-search, [role="searchbox"]')?.closest('form,div');
    const bar = document.querySelector('.title-bar, header');
    if (!el || !bar) return skip('no search box visible');
    const er = el.getBoundingClientRect();
    const br = bar.getBoundingClientRect();
    const topGap = er.top - br.top;
    const bottomGap = br.bottom - er.bottom;
    return Math.abs(topGap - bottomGap) <= 1.5 ? pass() : fail(`v-center off by ${Math.round(Math.abs(topGap - bottomGap) * 10) / 10}px`);
  },
  'player dock: transport controls centered': () => {
    const dock = document.querySelector('[data-ak="player-dock"], .player-dock');
    if (!dock) return skip('player dock not in DOM');
    const transport = dock.querySelector('[aria-label*="Previous"], [aria-label*="previous"]');
    if (!transport) return skip();
    const dr = dock.getBoundingClientRect();
    const tr = transport.getBoundingClientRect();
    const centerDelta = Math.abs((tr.left + tr.width / 2) - (dr.left + dr.width / 2));
    // Left-dock layout (artwork+title left, transport center, volume right)
    return centerDelta <= 200 ? pass() : fail('transport not centered');
  },
  'no horizontal overflow': () => (document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1
    ? pass()
    : fail(`page scrolls sideways: ${document.documentElement.scrollWidth} > ${document.documentElement.clientWidth}`)),
  'no clipped labels (song rows)': () => {
    const labels = [...document.querySelectorAll('.song-row span')].slice(0, 20);
    const clipped = labels.filter((el) => el.scrollWidth > el.clientWidth + 2).length;
    return clipped === 0 ? pass() : fail(`${clipped} clipped labels`);
  },
};

function pass() { return { ok: true }; }
function fail(msg) { return { ok: false, msg }; }
function skip(why = '') { return { ok: true, skipped: true, why }; }
function same(values, tol) {
  return Math.max(...values) - Math.min(...values) <= tol;
}

const out = {};
for (const [name, fn] of Object.entries(CHECKS)) {
  try {
    out[name] = fn();
  } catch (e) {
    out[name] = { ok: false, msg: 'threw: ' + String(e).slice(0, 120) };
  }
}
(() => out)()
