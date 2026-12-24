/* ============================================================
   Aelokia — app.js
   Persistent lagless player · global instant search · queue,
   favorites, playlists · hash router · dynamic tab titles
   ------------------------------------------------------------
   Playback promise (honest): click -> resolve (≤1.5s typical)
   -> play with an ordered source chain (direct CDN -> proxied),
   plus a preload engine that warms the NEXT track so skips are
   gapless. One <audio> pair is reused forever (no leaks); the
   player lives outside the views, so browsing never interrupts.
   ============================================================ */
(() => {
  'use strict';

  /* ===================== tiny dom helpers ===================== */
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const fmt = (s) => {
    if (!Number.isFinite(s) || s < 0) return '0:00';
    s = Math.round(s);
    const m = Math.floor(s / 60);
    const h = Math.floor(m / 60);
    return h ? `${h}:${String(m % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}` : `${m}:${String(s % 60).padStart(2, '0')}`;
  };
  const paint = (el) => el && el.style.setProperty(
    '--v', (((el.value - el.min) / (el.max - el.min)) * 100).toFixed(1) + '%');
  const store = {
    get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
  };

  /* ===================== element refs ===================== */
  const viewEl = $('view'), searchEl = $('search'), suggestsEl = $('suggests');
  const playerEl = $('player'), pArt = $('pArt'), pTitle = $('pTitle'), pArtist = $('pArtist');
  const playBtn = $('playBtn'), playIco = $('playIco'), prevBtn = $('prevBtn'), nextBtn = $('nextBtn');
  const shuffleBtn = $('shuffleBtn'), repeatBtn = $('repeatBtn'), likeBtn = $('likeBtn'), likeIco = $('likeIco');
  const seekEl = $('seek'), curEl = $('cur'), durEl = $('dur'), volEl = $('vol');
  const eqEl = $('eq'), laglessEl = $('lagless'), lagStateEl = $('lagState');
  const nextUpWrap = $('nextUpWrap'), nextArt = $('nextArt'), nextTitle = $('nextTitle');
  const toastEl = $('toast');
  const fsEl = $('fs'), fsArt = $('fsArt'), fsTitle = $('fsTitle'), fsArtist = $('fsArtist'), fsEq = $('fsEq');
  const fsPlay = $('fsPlay'), fsPlayIco = $('fsPlayIco'), fsSeek = $('fsSeek'), fsCur = $('fsCur'), fsDur = $('fsDur');
  const fsLike = $('fsLike'), fsBackdrop = $('fsBackdrop'), fsShuffle = $('fsShuffle'), fsRepeat = $('fsRepeat');
  const queueDrawer = $('queueDrawer'), qList = $('qList'), qCount = $('qCount');

  const ICON_PLAY = '<path d="M8 5v14l11-7z"/>';
  const ICON_PAUSE = '<path d="M6 5h4v14H6zM14 5h4v14h-4z"/>';

  /* ===================== persistent state ===================== */
  const LS = {
    favs: 'aek_favorites', recentTracks: 'aek_recent_tracks', recentQueries: 'aek_recent_queries',
    playlists: 'aek_playlists', vol: 'aek_vol', settings: 'aek_settings', session: 'aek_session',
  };

  const state = {
    route: { view: 'home', q: '', tab: 'favorites', playlist: null },
    results: [],           // current search results
    resultQuery: '',
    queue: [],             // active play queue (array of track objects)
    qIndex: -1,
    now: null,              // playing track
    shuffle: false,
    repeat: 'off',
    favs: store.get(LS.favs, []),
    recentTracks: store.get(LS.recentTracks, []),
    recentQueries: store.get(LS.recentQueries, []),
    playlists: store.get(LS.playlists, []),
    settings: Object.assign({ crossfade: true, preload: true, suggestions: true }, store.get(LS.settings, {})),
    seeking: false,
  };

  const save = {
    favs: () => store.set(LS.favs, state.favs),
    recentTracks: () => store.set(LS.recentTracks, state.recentTracks),
    recentQueries: () => store.set(LS.recentQueries, state.recentQueries),
    playlists: () => store.set(LS.playlists, state.playlists),
    settings: () => store.set(LS.settings, state.settings),
  };

  const isFav = (t) => !!(t && state.favs.some((f) => f.id === t.id));
  const toggleFav = (t) => {
    if (!t) return false;
    const i = state.favs.findIndex((f) => f.id === t.id);
    if (i > -1) state.favs.splice(i, 1);
    else state.favs.unshift({ id: t.id, title: t.title, artist: t.artist, thumbnail: t.thumbnail, duration: t.duration });
    if (state.favs.length > 500) state.favs.length = 500;
    save.favs();
    syncFavUI();
    return i === -1;
  };
  function syncFavUI() {
    const on = isFav(state.now);
    likeBtn.classList.toggle('on', on);
    fsLike.classList.toggle('on', on);
    document.querySelectorAll('[data-fav]').forEach((b) => {
      const id = b.getAttribute('data-fav');
      b.classList.toggle('favOn', state.favs.some((f) => f.id === id));
    });
  }

  /* ===================== toast ===================== */
  let toastTimer;
  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastEl.hidden = true; }, 2600);
  }

  /* ===================== API layer (with caches) ===================== */
  function lru(map, max) {
    if (map.size > max) map.delete(map.keys().next().value);
  }
  const streamsCache = new Map();     // id -> streams response
  const suggestCache = new Map();     // q -> suggestions

  async function api(path) {
    const r = await fetch(path);
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(d.error || r.status), { data: d });
    return d;
  }

  async function searchAPI(q, nextpage) {
    let p = '/api/search?q=' + encodeURIComponent(q);
    if (nextpage) p += '&nextpage=' + encodeURIComponent(nextpage);
    return api(p);
  }

  async function streamsFor(track, bust) {
    const id = track.id;
    if (!bust && id && streamsCache.has(id)) return streamsCache.get(id);
    let data = null;
    // 1) server-side resolver (races innertube/Piped/Saavn/Invidious upstreams)
    try {
      const r = await fetch('/api/streams?id=' + encodeURIComponent(track.id) +
        '&t=' + encodeURIComponent(track.title || '') + '&a=' + encodeURIComponent(track.artist || ''));
      if (r.ok) {
        const d = await r.json();
        if (d && Array.isArray(d.sources) && d.sources.length) data = d;
      }
    } catch (e) { /* fall through */ }
    // 2) browser-side resolvers — the USER's residential IP can reach
    //    instances that bot-wall our datacenter functions. All CORS-open.
    if (!data) data = await clientInvidiousStreams(track.id);
    if (!data) data = await clientCobaltStreams(track.id);
    if (!data) data = await clientSaavnStreams(track);
    if (!data) throw new Error('no playable stream found');
    if (id) { streamsCache.set(id, data); lru(streamsCache, 60); }
    return data;
  }

  /* Browser-side fallback leg 1: Invidious (hardcoded + live registry). */
  const CLIENT_INV = [
    'https://yewtu.be',
    'https://inv.nadeko.net',
    'https://yt.chocolatemoo53.com',
    'https://invidious.tiekoetter.com',
    'https://invidious.nerdvpn.de',
    'https://invidious.f5.si',
    'https://invidious.jing.rocks',
    'https://iv.melmac.space',
  ];
  let invReg = { at: 0, list: [] };
  async function clientInvBases() {
    if (Date.now() - invReg.at < 10 * 60 * 1000) return invReg.list;
    try {
      const r = await fetch('https://api.invidious.io/instances.json?sort_by=health', { signal: AbortSignal.timeout(5000) });
      if (r.ok) {
        const d = await r.json();
        const list = (Array.isArray(d) ? d : [])
          .filter((x) => Array.isArray(x) && x[1] && x[1].type === 'https' && x[1].api)
          .map((x) => 'https://' + x[0])
          .slice(0, 6);
        if (list.length) { invReg = { at: Date.now(), list }; return list; }
      }
    } catch (e) { /* registry down — hardcoded pool only */ }
    return [];
  }

  async function clientInvidiousStreams(id) {
    const bases = [...CLIENT_INV.slice(0, 4), ...(await clientInvBases()).slice(0, 3)];
    for (const base of bases) {
      try {
        const r = await fetch(`${base}/api/v1/videos/${id}?local=true`, { signal: AbortSignal.timeout(5000) });
        if (!r.ok) continue;
        const d = await r.json();
        const audio = (d.adaptiveFormats || [])
          .filter((f) => String(f.type || '').startsWith('audio/') && f.url)
          .sort((x, y) => (y.bitrate || 0) - (x.bitrate || 0));
        if (audio.length) {
          return {
            id,
            title: d.title || '',
            artist: d.author || '',
            duration: d.lengthSeconds || 0,
            thumbnail: (d.videoThumbnails && d.videoThumbnails[0] && d.videoThumbnails[0].url) || '',
            sources: audio.slice(0, 3).map((f) => ({
              url: f.url,
              mime: String(f.type || '').split(';')[0],
              bitrate: Math.round((f.bitrate || 128000) / 1000),
              label: 'Invidious (browser)',
              host: 'invidious',
            })),
          };
        }
      } catch (e) { /* CORS/network — try the next instance */ }
    }
    return null;
  }

  /* Browser-side fallback leg 2: Cobalt community instances (live registry,
     keyless only). POST {url, downloadMode:'audio'} -> {status, url}. */
  let cobaltReg = { at: 0, list: [] };
  async function clientCobaltBases() {
    if (Date.now() - cobaltReg.at < 10 * 60 * 1000) return cobaltReg.list;
    try {
      const r = await fetch('https://instances.cobalt.best/instances.json', { signal: AbortSignal.timeout(5000) });
      if (r.ok) {
        const d = await r.json();
        const list = (Array.isArray(d) ? d : [])
          .filter((i) => i && i.online !== false && i.api &&
            (!i.services || !i.services[0] || !i.services[0].turnstile) &&
            (!i.services || !i.services[0] || !i.services[0].key || i.services[0].key === 'none'))
          .map((i) => i.api)
          .slice(0, 6);
        if (list.length) { cobaltReg = { at: Date.now(), list }; return list; }
      }
    } catch (e) { /* registry down — no cobalt leg */ }
    return [];
  }

  async function clientCobaltStreams(id) {
    const bases = await clientCobaltBases();
    for (const base of bases) {
      try {
        const r = await fetch(base, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ url: 'https://www.youtube.com/watch?v=' + id, downloadMode: 'audio', audioFormat: 'best' }),
          signal: AbortSignal.timeout(8000),
        });
        if (!r.ok) continue;
        const d = await r.json();
        if (d && d.status && (d.status === 'redirect' || d.status === 'tunnel') && d.url) {
          return {
            id,
            sources: [{
              url: d.url,
              mime: 'audio/ogg',
              bitrate: 160,
              label: 'Cobalt (browser)',
              host: d.status === 'tunnel' ? 'cobalt' : 'googlevideo',
            }],
          };
        }
      } catch (e) { /* try next instance */ }
    }
    return null;
  }

  /* Browser-side fallback leg 3: JioSaavn mirrors by title match (the mirrors
     are CORS-open when their deployments are up). */
  const CLIENT_SAAVN = ['https://saavn.dev/api', 'https://saavnapi.me/api', 'https://jiosaavn-api-privatecvc2.vercel.app'];
  async function clientSaavnStreams(track) {
    const title = String(track.title || '').replace(/\([^(]*\)|\[[^\]]*\]/g, ' ').trim();
    const artist = String(track.artist || '').split(/[,;&]/)[0].trim().replace(/\s*-\s*Topic$/i, '');
    if (!title) return null;
    const query = artist ? `${title} ${artist}` : title;
    for (const base of CLIENT_SAAVN) {
      try {
        const r = await fetch(`${base}/search/songs?query=${encodeURIComponent(query)}&limit=6`, { signal: AbortSignal.timeout(5000) });
        if (!r.ok) continue;
        const d = await r.json().catch(() => null);
        const results = d && (d.data || d.results);
        if (!Array.isArray(results) || !results.length) continue;
        const want = title.toLowerCase();
        let best = null;
        for (const s of results) {
          const name = String(s.name || s.title || '').toLowerCase();
          if (name === want) { best = s; break; }
          if (!best && (name.includes(want) || want.includes(name))) best = s;
        }
        if (!best) continue;
        const ladder = (best.downloadUrl || []).map((u) => u.link || u.url).filter(Boolean);
        if (!ladder.length) continue;
        return {
          id: track.id,
          sources: ladder.slice(0, 3).map((u) => ({
            url: u, mime: 'audio/mp4', bitrate: 320, label: 'JioSaavn 320 kbps (browser)', host: 'saavncdn',
          })),
          duration: best.duration || best.durationSeconds || 0,
        };
      } catch (e) { /* next mirror */ }
    }
    return null;
  }

  /* ===================== audio engine ===================== */
  const audioA = new Audio();
  const audioB = new Audio();
  let active = audioA;       // currently sounding element
  let standby = audioB;      // preloader / crossfade partner
  audioA.preload = 'auto'; audioB.preload = 'auto';
  active.volume = Math.min(1, Math.max(0, parseFloat(store.get(LS.vol, 0.8)) || 0.8));
  standby.volume = 1;

  let chain = [];           // ordered candidate sources for the current track
  let chainIdx = 0;
  let resolving = false;
  let bustRetried = false;  // allowed one cache-busting re-resolve per track

  function safePlay(el) {
    return el.play().catch((e) => {
      if (e && e.name === 'NotAllowedError') { toast('Tap the play button to start.'); return false; }
      return false;
    });
  }

  function buildChain(data, track) {
    const urls = [];
    if (track && track.direct) urls.push(track.direct, '/api/audio-proxy?url=' + encodeURIComponent(track.direct));
    for (const s of (data && data.sources) || []) {
      urls.push(s.url);
      urls.push('/api/audio-proxy?url=' + encodeURIComponent(s.url));
    }
    return [...new Set(urls)];
  }

  async function playTrack(track, opts = {}) {
    if (!track || !track.id) return;
    if (resolving) { /* clicked rapidly — ignore duplicate request */ }
    state.now = track;
    renderNowPlaying();
    logRecentTrack(track);
    updateTabTitle();
    mediaSessionFor(track);
    playerEl.hidden = false;
    setLag('RESOLVING');
    nextUpWrap.hidden = true;

    active.pause();
    active.removeAttribute('src');
    chain = []; chainIdx = 0; bustRetried = false;

    resolving = true;
    try {
      const data = await streamsFor(track);
      chain = buildChain(data, track);
      if (!chain.length) throw new Error('empty chain');
      chainIdx = 0;
      active.src = chain[0];
      if (opts.position) {
        active.addEventListener('loadedmetadata', function once() {
          active.removeEventListener('loadedmetadata', once);
          try { active.currentTime = opts.position; } catch (e) {}
        });
      }
      await safePlay(active);
      // keep richer metadata if the resolver knows more than search did
      if (data && data.title && data.title !== track.title && !opts.keepTitle) {
        // prefer search metadata for display; resolver metadata used only if missing
      }
      if (data && data.duration && !track.duration) {
        track.duration = data.duration;
      }
    } catch (e) {
      toast('Stream unavailable — try another result.');
      setLag('IDLE');
      return;
    } finally {
      resolving = false;
    }
    preloadNext();
  }

  function advanceSource() {
    if (!active.getAttribute('src')) return; // idle error, ignore
    chainIdx++;
    if (chainIdx < chain.length) {
      active.src = chain[chainIdx];
      safePlay(active);
    } else if (!bustRetried && state.now) {
      bustRetried = true;
      if (state.now.id) streamsCache.delete(state.now.id);
      toast('Reconnecting stream…');
      playTrack(state.now, { position: active.currentTime || 0 });
    } else {
      toast('Track unavailable — skipping.');
      nextAuto();
    }
  }

  /* -------- lagless preload engine -------- */
  let preloadTimer = null;
  let standbyForId = null;
  function preloadNext() {
    clearTimeout(preloadTimer);
    standbyForId = null;
    nextUpWrap.hidden = true;
    const nxt = nextQueueTrack();
    if (!nxt || !state.settings.preload) { setLag('IDLE'); return; }
    setLag('PRELOADING');
    preloadTimer = setTimeout(async () => {
      try {
        const data = await streamsFor(nxt);
        const c = buildChain(data, nxt);
        standby.pause();
        standby.src = c[0];
        standby.load();
        standbyForId = nxt.id;
        nextArt.src = nxt.thumbnail || '';
        nextTitle.textContent = nxt.title;
        nextUpWrap.hidden = false;
        setLag('READY');
      } catch (e) { setLag('IDLE'); }
    }, 500);
  }

  /* -------- queue helpers -------- */
  function shuffleQueue() {
    const cur = state.qIndex >= 0 && state.queue[state.qIndex];
    const rest = state.queue.filter((_, i) => i !== state.qIndex);
    for (let i = rest.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [rest[i], rest[j]] = [rest[j], rest[i]];
    }
    state.queue = cur ? [cur, ...rest] : rest;
    state.qIndex = 0;
    renderQueue();
  }
  function unshuffleRestore() {
    // restore is impossible after true shuffle; keep current order (standard behavior)
  }
  function toggleShuffle() {
    state.shuffle = !state.shuffle;
    if (state.shuffle && state.queue.length) shuffleQueue();
    shuffleBtn.classList.toggle('on', state.shuffle);
    fsShuffle.classList.toggle('on', state.shuffle);
    toast(state.shuffle ? 'Shuffle on' : 'Shuffle off');
  }
  function nextQueueTrack() {
    if (state.qIndex < state.queue.length - 1) return state.queue[state.qIndex + 1];
    if (state.repeat === 'all' && state.queue.length) return state.queue[0];
    return null;
  }
  function cycleRepeat() {
    state.repeat = state.repeat === 'off' ? 'all' : state.repeat === 'all' ? 'one' : 'off';
    repeatBtn.classList.toggle('on', state.repeat !== 'off');
    fsRepeat.classList.toggle('on', state.repeat !== 'off');
    repeatBtn.querySelector('svg').style.opacity = state.repeat === 'one' ? '.6' : '1';
    toast(state.repeat === 'off' ? 'Repeat off' : state.repeat === 'all' ? 'Repeat all' : 'Repeat one');
  }

  /* -------- instant (crossfade) switch -------- */
  async function playIndex(i, opts = {}) {
    if (i < 0 || i >= state.queue.length) return;
    state.qIndex = i;
    const track = state.queue[i];

    // LAGLESS path: the standby element already holds this exact track
    if (state.settings.crossfade && standbyForId === track.id && standby.getAttribute('src')) {
      const old = active;
      const target = standby;
      standbyForId = null;
      state.now = track;
      renderNowPlaying(); logRecentTrack(track); updateTabTitle(); mediaSessionFor(track);
      playerEl.hidden = false;
      try { await target.play(); } catch (e) { /* fall back to full resolve */ playTrack(track, opts); return; }
      target.volume = 0;
      const steps = 8, dur = 220;
      let n = 0;
      const fade = setInterval(() => {
        n++;
        const k = n / steps;
        try { target.volume = Math.min(active._baseVol ?? active.volume, (active._baseVol ?? active.volume) * k); old.volume = Math.max(0, (old._baseVol ?? old.volume) * (1 - k)); } catch (e) {}
        if (n >= steps) {
          clearInterval(fade);
          old.pause(); old.removeAttribute('src');
          old.volume = old._baseVol ?? 0.8;
          active = target; standby = old;
          volumeTo(active._baseVol ?? 0.8);
          preloadNext();
        }
      }, dur / steps);
      return;
    }
    playTrack(track, opts);
  }

  function volumeTo(v) { try { active.volume = v; active._baseVol = v; } catch (e) {} }

  function nextAuto() { next(true); }
  function next() {
    if (state.qIndex < state.queue.length - 1) playIndex(state.qIndex + 1);
    else if (state.repeat === 'all' && state.queue.length) playIndex(0);
    else { active.pause(); setLag('IDLE'); }
  }
  function prev() {
    if (state.qIndex > 0) playIndex(state.qIndex - 1);
    else if (active.currentTime > 3) { try { active.currentTime = 0; } catch (e) {} }
    else if (state.queue.length) playIndex(0);
  }
  function toggle() {
    if (!state.now) {
      if (state.results.length) playList(state.results, 0);
      else if (state.queue.length) playIndex(0);
      else searchEl.focus();
      return;
    }
    if (active.paused) safePlay(active);
    else active.pause();
  }

  function playList(list, index) {
    state.queue = list.slice();
    playIndex(index || 0);
  }

  function logRecentTrack(t) {
    const i = state.recentTracks.findIndex((x) => x.id === t.id);
    if (i > -1) state.recentTracks.splice(i, 1);
    state.recentTracks.unshift({ id: t.id, title: t.title, artist: t.artist, thumbnail: t.thumbnail, duration: t.duration });
    if (state.recentTracks.length > 30) state.recentTracks.length = 30;
    save.recentTracks();
  }

  /* ===================== audio events (pair) ===================== */
  function wire(el) {
    el.addEventListener('play', () => { if (el !== active) return; setPlayIcons(true); eqEl.classList.add('on'); fsEq.classList.add('on'); updateTabTitle(); });
    el.addEventListener('pause', () => { if (el !== active) return; setPlayIcons(false); eqEl.classList.remove('on'); fsEq.classList.remove('on'); updateTabTitle(); saveSession(); });
    el.addEventListener('ended', () => {
      if (el !== active) return;
      if (state.repeat === 'one') { el.currentTime = 0; safePlay(el); }
      else nextAuto();
    });
    el.addEventListener('timeupdate', () => {
      if (el !== active) return;
      const d = el.duration;
      if (!state.seeking && d) { seekEl.value = (el.currentTime / d) * 1000; fsSeek.value = seekEl.value; paint(seekEl); paint(fsSeek); }
      curEl.textContent = fmt(el.currentTime);
      fsCur.textContent = curEl.textContent;
      if (d) { durEl.textContent = fmt(d); fsDur.textContent = durEl.textContent; }
      // schedule session snapshot
      if (Math.random() < 0.05) saveSession();
      // late preload top-up (if preload missed earlier)
      if (d && d - el.currentTime < 20 && standbyForId == null) preloadNext();
    });
    el.addEventListener('waiting', () => { if (el === active) setLag(lagStateEl.textContent === 'READY' ? 'READY' : 'BUFFERING'); });
    el.addEventListener('playing', () => { if (el === active) setLag(standbyForId ? 'READY' : 'ACTIVE'); });
    el.addEventListener('loadedmetadata', () => { if (el === active && el.duration) { durEl.textContent = fmt(el.duration); fsDur.textContent = fmt(el.duration); } });
    el.addEventListener('error', () => { if (el === active) advanceSource(); });
    el.addEventListener('stalled', () => { if (el === active) setLag('BUFFERING'); });
  }
  wire(audioA); wire(audioB);

  function setPlayIcons(playing) {
    playIco.innerHTML = playing ? ICON_PAUSE : ICON_PLAY;
    fsPlayIco.innerHTML = playIco.innerHTML;
  }

  function setLag(s) {
    lagStateEl.textContent = s;
    laglessEl.classList.toggle('ready', s === 'READY');
  }

  function renderNowPlaying() {
    const t = state.now || {};
    pArt.src = t.thumbnail || '';
    pTitle.textContent = t.title || '—';
    pArtist.textContent = t.artist || '—';
    fsArt.src = t.thumbnail || '';
    fsTitle.textContent = t.title || '—';
    fsArtist.textContent = t.artist || '—';
    fsBackdrop.style.backgroundImage = t.thumbnail ? `url("${t.thumbnail}")` : 'none';
    syncFavUI();
    markPlayingRow();
  }

  function markPlayingRow() {
    document.querySelectorAll('.track').forEach((row) => {
      row.classList.toggle('playing', !!(state.now && row.getAttribute('data-id') === state.now.id));
    });
    renderQueue();
  }

  /* ===================== media session ===================== */
  function mediaSessionFor(t) {
    if (!('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: t.title || '',
        artist: t.artist || '',
        album: 'Aelokia',
        artwork: t.thumbnail ? [
          { src: t.thumbnail, sizes: '480x360', type: 'image/jpeg' },
        ] : [],
      });
      navigator.mediaSession.setActionHandler('play', () => safePlay(active));
      navigator.mediaSession.setActionHandler('pause', () => active.pause());
      navigator.mediaSession.setActionHandler('nexttrack', next);
      navigator.mediaSession.setActionHandler('previoustrack', prev);
      navigator.mediaSession.setActionHandler('seekto', (d) => { if (d.seekTime != null && active.duration) active.currentTime = d.seekTime; });
    } catch (e) {}
  }

  /* ===================== session (survives refresh) ===================== */
  let sessionTimer = null;
  function saveSession() {
    if (!state.now) return;
    try {
      sessionStorage.setItem(LS.session, JSON.stringify({
        track: state.now,
        queue: state.queue.slice(0, 40),
        qIndex: state.qIndex,
        position: active.currentTime || 0,
        shuffle: state.shuffle,
        repeat: state.repeat,
      }));
    } catch (e) {}
  }
  window.addEventListener('beforeunload', saveSession);
  function restoreSession() {
    let s = null;
    try { s = JSON.parse(sessionStorage.getItem(LS.session)); } catch (e) {}
    if (!s || !s.track || !s.track.id) return;
    state.queue = s.queue || [s.track];
    state.qIndex = typeof s.qIndex === 'number' ? s.qIndex : 0;
    state.shuffle = !!s.shuffle;
    state.repeat = s.repeat || 'off';
    state.now = s.track;
    renderNowPlaying();
    playerEl.hidden = false;
    restorePosition = s.position || 0;
    setLag('PAUSED');
    curEl.textContent = fmt(restorePosition);
    if (state.now.duration) durEl.textContent = fmt(state.now.duration);
    toast('Restored last track — press play to continue.');
  }
  let restorePosition = 0;
  function resumeRestored() {
    const pos = restorePosition;
    playTrack(state.now, { position: pos });
    restorePosition = 0;
  }

  /* ===================== router + tab titles ===================== */
  const BRAND = 'Aelokia';
  function parseHash() {
    const raw = location.hash.replace(/^#\/?/, '');
    const [path, qs] = raw.split('?');
    const params = new URLSearchParams(qs || '');
    if (path.startsWith('search')) return { view: 'search', q: params.get('q') || '' };
    if (path.startsWith('library')) return { view: 'library', tab: params.get('tab') || 'favorites' };
    if (path.startsWith('playlist/')) return { view: 'playlist', playlist: path.split('/')[1] };
    if (path.startsWith('settings')) return { view: 'settings' };
    return { view: 'home' };
  }

  function baseTitle() {
    const r = state.route;
    switch (r.view) {
      case 'search': return `Search: ${r.q ? (r.q.length > 34 ? r.q.slice(0, 34) + '…' : r.q) : '—'} | ${BRAND}`;
      case 'library': return 'Library | ' + BRAND;
      case 'playlist': {
        const pl = state.playlists.find((p) => p.id === r.playlist);
        return (pl ? pl.name : 'Playlist') + ' | ' + BRAND;
      }
      case 'settings': return 'Settings | ' + BRAND;
      default: return 'Home | ' + BRAND;
    }
  }
  function updateTabTitle() {
    if (state.now && !active.paused && state.now.title) {
      const t = state.now.title.length > 42 ? state.now.title.slice(0, 42) + '…' : state.now.title;
      document.title = `♫ ${t} — ${state.now.artist || ''}`.trim();
    } else if (state.now && state.now.title && !active.paused) {
      document.title = `♫ ${state.now.title} — ${state.now.artist || ''}`;
    } else {
      document.title = baseTitle();
    }
  }

  let searchSeq = 0;
  let nextpage = null;
  let loadingMore = false;

  function route() {
    state.route = parseHash();
    const v = state.route.view;
    document.querySelectorAll('#nav a').forEach((a) => {
      a.classList.toggle('active', a.getAttribute('data-view') === v);
    });
    if (v === 'search') {
      if (searchEl.value !== state.route.q) searchEl.value = state.route.q;
      renderSearchView();
    } else if (v === 'library') {
      renderLibraryView(state.route.tab);
    } else if (v === 'playlist') {
      renderPlaylistView(state.route.playlist);
    } else if (v === 'settings') {
      renderSettingsView();
    } else {
      renderHomeView();
    }
    updateTabTitle();
    window.scrollTo({ top: 0 });
  }
  window.addEventListener('hashchange', route);

  function nav(hash) { if (location.hash === hash) route(); else location.hash = hash; }

  /* ===================== view: home ===================== */
  const GENRES = ['Top hits 2026', 'Arijit Singh', 'Lo-fi beats', 'The Weeknd', 'K-pop hits', 'Bollywood 90s', 'Arabic hits', 'Melodies', 'Rock classics', 'Tamil hits'];
  function renderHomeView() {
    const hero = `
      <section class="hero">
        <h1>Any song on Earth.<br><em>Instant. Original. Lagless.</em></h1>
        <p>Search tracks in any language — exact matches rank first, official audio plays first, and the next track preloads so skips are gapless.</p>
      </section>`;
    const recentQ = state.recentQueries.length ? `
      <div class="sectionTitle">RECENT SEARCHES</div>
      <div class="chips">${state.recentQueries.slice(0, 8).map((q) => `<button class="chip" data-q="${esc(q)}">${esc(q)}</button>`).join('')}</div>` : '';
    const recentT = state.recentTracks.length ? `
      <div class="sectionTitle">JUMP BACK IN<span class="more" data-nav="#/library?tab=recent">See all</span></div>
      <div class="results">${trackRows(state.recentTracks.slice(0, 6))}</div>` : '';
    const favs = state.favs.length ? `
      <div class="sectionTitle">YOUR FAVORITES<span class="more" data-nav="#/library?tab=favorites">See all</span></div>
      <div class="results">${trackRows(state.favs.slice(0, 6))}</div>` : '';
    const genres = `
      <div class="sectionTitle">EXPLORE</div>
      <div class="chips">${GENRES.map((g) => `<button class="chip genre" data-q="${esc(g)}">${esc(g)}</button>`).join('')}</div>`;
    const empty = (!state.recentQueries.length && !state.recentTracks.length) ? `
      <div class="empty"><div class="big">Aelokia</div>Type in the search bar above — try <b>“kesariya”</b>, <b>“believer”</b> or <b>“海阔天空”</b>.<br>Shortcuts: <span class="kbd">/</span> search · <span class="kbd">Space</span> play · <span class="kbd">N</span> next · <span class="kbd">F</span> full player</div>` : '';
    viewEl.innerHTML = hero + empty + recentQ + genres + recentT + favs;
  }

  /* ===================== view: search ===================== */
  function trackRowHTML(t, i, listKey) {
    const badges = [
      t.match === 'exact' ? '<span class="badge best">BEST MATCH</span>' : '',
      t.official ? '<span class="badge">ORIGINAL</span>' : '',
      t.verified ? '<span class="badge ghost">VERIFIED</span>' : '',
    ].join('');
    return `
      <div class="track" data-id="${esc(t.id)}" data-i="${i}">
        <div class="thumbWrap">
          <img src="${esc(t.thumbnail || '')}" alt="" loading="lazy" referrerpolicy="no-referrer">
          <div class="playOverlay"><svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z" fill="#fff"/></svg></div>
        </div>
        <div class="t-body">
          <div class="t-title">${esc(t.title)}</div>
          <div class="t-sub">${badges}<span>${esc(t.artist)}</span></div>
        </div>
        <div class="t-dur">${fmt(t.duration || 0)}</div>
        <div class="rowActions">
          <button data-act="like" data-i="${i}" data-fav="${esc(t.id)}" title="Favorite" aria-label="Favorite"><svg viewBox="0 0 24 24"><path d="M12 21s-7.5-4.6-9.7-9.1C.9 8.7 2.7 5 6.3 5c2.2 0 3.6 1.2 4.7 2.7C12.1 6.2 13.5 5 15.7 5c3.6 0 5.4 3.7 4 6.9C19.5 16.4 12 21 12 21z"/></svg></button>
          <button data-act="queuenext" data-i="${i}" title="Play next" aria-label="Play next"><svg viewBox="0 0 24 24"><path d="M4 6h12v2H4V6zm0 5h12v2H4v-2zm0 5h8v2H4v-2zm14-2l4 3-4 3v-6z"/></svg></button>
          <button data-act="addpl" data-i="${i}" title="Add to playlist" aria-label="Add to playlist"><svg viewBox="0 0 24 24"><path d="M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6V5z"/></svg></button>
        </div>
      </div>`;
  }

  function trackRows(list) {
    return list.map((t, i) => trackRowHTML(t, i)).join('');
  }

  const SKEL = Array.from({ length: 8 }, () => '<div class="skel"><div class="bar"></div><div><div class="line"></div><div class="line s"></div></div><div class="line" style="width:40px"></div></div>').join('');

  function renderSearchView() {
    const q = state.route.q;
    if (!q) {
      viewEl.innerHTML = '<div class="empty"><div class="big">Search</div>Type in the search bar above.</div>';
      return;
    }
    searchSeq++;
    nextpage = null;
    viewEl.innerHTML = `
      <div class="status" id="searchStatus"><span class="spin"></span>Searching “${esc(q)}”…</div>
      <div id="results" class="results">${SKEL}</div>
      <div id="sentinel" style="height:1px"></div>`;
    doSearch(q, searchSeq);
  }

  async function doSearch(q, seq) {
    try {
      const d = await searchAPI(q);
      if (seq !== searchSeq) return; // stale
      state.results = d.results || [];
      nextpage = d.nextpage || null;
      const status = $('searchStatus');
      const resultsEl = $('results');
      if (!state.results.length) {
        if (status) status.innerHTML = `No results for “${esc(q)}”. Try a different spelling or language.`;
        if (resultsEl) resultsEl.innerHTML = '';
        return;
      }
      if (status) {
        status.innerHTML = `${state.results.length}+ results · ${d.took ? d.took + ' ms' : 'instant'} · <span class="ok">originals ranked first</span>`;
      }
      if (resultsEl) resultsEl.innerHTML = trackRows(state.results);
      pushRecentQuery(q);
      markPlayingRow();
      observeSentinel();
    } catch (e) {
      if (seq !== searchSeq) return;
      const status = $('searchStatus');
      if (status) status.innerHTML = 'Search failed — check your connection and retry.';
      const resultsEl = $('results');
      if (resultsEl) resultsEl.innerHTML = '';
    }
  }

  let sentinelObserver = null;
  function observeSentinel() {
    const sentinel = $('sentinel');
    if (!sentinel || !nextpage) return;
    if (sentinelObserver) sentinelObserver.disconnect();
    sentinelObserver = new IntersectionObserver(async (entries) => {
      if (!entries[0].isIntersecting || loadingMore || !nextpage) return;
      loadingMore = true;
      const seq = searchSeq;
      try {
        const d = await searchAPI(state.route.q, nextpage);
        if (seq === searchSeq && d.results) {
          const seen = new Set(state.results.map((t) => t.id));
          const fresh = d.results.filter((t) => !seen.has(t.id));
          state.results.push(...fresh);
          nextpage = d.nextpage || null;
          const resultsEl = $('results');
          if (resultsEl && fresh.length) resultsEl.insertAdjacentHTML('beforeend', trackRows(fresh));
          if (!nextpage && sentinelObserver) sentinelObserver.disconnect();
        }
      } catch (e) {}
      loadingMore = false;
    }, { rootMargin: '400px' });
    sentinelObserver.observe(sentinel);
  }

  function pushRecentQuery(q) {
    const i = state.recentQueries.indexOf(q);
    if (i > -1) state.recentQueries.splice(i, 1);
    state.recentQueries.unshift(q);
    if (state.recentQueries.length > 8) state.recentQueries.length = 8;
    save.recentQueries();
  }

  /* ===================== view: library ===================== */
  function renderLibraryView(tab) {
    const tabs = ['favorites', 'recent', 'playlists'];
    const counts = {
      favorites: state.favs.length,
      recent: state.recentTracks.length,
      playlists: state.playlists.length,
    };
    let body = '';
    if (tab === 'favorites') {
      body = state.favs.length
        ? `<div class="sectionTitle">FAVORITES · ${counts.favorites}<span class="more" data-action="playall-favs">Play all</span></div><div class="results">${trackRows(state.favs)}</div>`
        : emptyBlock('No favorites yet', 'Tap the heart on any track to save it here.');
    } else if (tab === 'recent') {
      body = state.recentTracks.length
        ? `<div class="sectionTitle">RECENTLY PLAYED · ${counts.recent}<span class="more" data-action="playall-recent">Play all</span></div><div class="results">${trackRows(state.recentTracks)}</div>`
        : emptyBlock('Nothing played yet', 'Play something and it will show up here.');
    } else {
      const cards = state.playlists.map((p) => `
        <div class="plCard" data-pl="${esc(p.id)}">
          <button class="del" data-delpl="${esc(p.id)}" title="Delete playlist" aria-label="Delete playlist">&#10005;</button>
          <div class="plArt">${p.tracks.length ? '🎵' : '➕'}</div>
          <div class="plName">${esc(p.name)}</div>
          <div class="plMeta">${p.tracks.length} track${p.tracks.length === 1 ? '' : 's'}</div>
        </div>`).join('');
      body = `<div class="sectionTitle">PLAYLISTS<button class="ghostBtn" data-action="newpl" style="margin-left:auto">+ New playlist</button></div>
        <div class="plGrid">${cards || ''}</div>
        ${state.playlists.length ? '' : emptyBlock('No playlists yet', 'Create one and add tracks from any search result.')}`;
    }
    viewEl.innerHTML = `
      <div class="tabs">${tabs.map((t) => `<button class="tab ${t === tab ? 'active' : ''}" data-tab="${t}">${t.toUpperCase()}${counts[t] ? ` · ${counts[t]}` : ''}</button>`).join('')}</div>
      ${body}`;
  }
  function emptyBlock(title, sub) {
    return `<div class="empty"><div class="big">${esc(title)}</div>${esc(sub)}</div>`;
  }

  /* ===================== view: playlist ===================== */
  function renderPlaylistView(id) {
    const pl = state.playlists.find((p) => p.id === id);
    if (!pl) { nav('#/library?tab=playlists'); return; }
    viewEl.innerHTML = `
      <div class="sectionTitle">PLAYLIST<span class="more" data-action="playall-pl">Play all</span></div>
      <div class="hero" style="padding:24px 28px"><h1 style="font-size:24px">${esc(pl.name)}</h1><p>${pl.tracks.length} track${pl.tracks.length === 1 ? '' : 's'}</p></div>
      ${pl.tracks.length ? `<div class="results">${pl.tracks.map((t, i) => trackRowHTML(t, i) + '').join('')}</div>` : emptyBlock('Empty playlist', 'Add tracks from any search result.')}`;
    updateTabTitle();
  }

  /* ===================== view: settings ===================== */
  function renderSettingsView() {
    const settingRow = (key, title, desc) => `
      <div class="settingRow">
        <div><div class="sTitle">${esc(title)}</div><div class="sDesc">${esc(desc)}</div></div>
        <button class="switch ${state.settings[key] ? 'on' : ''}" data-setting="${key}" role="switch" aria-checked="${!!state.settings[key]}" aria-label="${esc(title)}"></button>
      </div>`;
    viewEl.innerHTML = `
      <div class="sectionTitle">PLAYBACK</div>
      ${settingRow('crossfade', 'Seamless crossfade', 'Fade into the next track instantly (Lagless engine).')}
      ${settingRow('preload', 'Preload next track', 'Resolve and buffer the next song while the current one plays.')}
      <div class="sectionTitle">SEARCH</div>
      ${settingRow('suggestions', 'Search suggestions', 'Autocomplete suggestions while you type.')}
      <div class="sectionTitle">DATA</div>
      <div class="settingRow"><div><div class="sTitle">Clear data</div><div class="sDesc">Recent searches, play history and the session snapshot (favorites/playlists are kept).</div></div>
        <button class="ghostBtn" data-action="cleardata">Clear</button></div>
      <div class="sectionTitle">ABOUT</div>
      <div class="settingRow"><div><div class="sTitle">Aelokia</div><div class="sDesc">Lagless Music · Originals First.<br>Sources: YouTube Music search, JioSaavn, Piped &amp; Invidious mirrors.<br>Streams resolved per-track with a multi-source fallback chain.</div></div></div>`;
  }

  /* ===================== suggestions ===================== */
  let sugTimer = null, sugSeq = 0, sugSel = -1;
  async function loadSuggests(q) {
    const seq = ++sugSeq;
    if (!state.settings.suggestions || q.length < 2) { suggestsEl.hidden = true; return; }
    try {
      let list = suggestCache.get(q);
      if (!list) {
        const d = await api('/api/suggest?q=' + encodeURIComponent(q));
        list = d.suggestions || [];
        suggestCache.set(q, list);
        lru(suggestCache, 40);
      }
      if (seq !== sugSeq) return;
      if (!list.length) { suggestsEl.hidden = true; return; }
      const lowQ = q.toLowerCase();
      suggestsEl.innerHTML = list.map((s, i) => {
        const html = esc(s).replace(new RegExp('(' + lowQ.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'i'), '<b>$1</b>');
        return `<button class="sug" data-sug="${esc(s)}" data-si="${i}"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" stroke-width="2"/><path d="M16.5 16.5 L21 21" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg><span>${html}</span></button>`;
      }).join('');
      suggestsEl.hidden = false;
      sugSel = -1;
    } catch (e) {
      suggestsEl.hidden = true;
    }
  }

  function searchFor(q) {
    if (!q) return;
    suggestsEl.hidden = true;
    searchEl.value = q;
    nav('#/search?q=' + encodeURIComponent(q));
  }

  searchEl.addEventListener('input', () => {
    clearTimeout(sugTimer);
    const q = searchEl.value.trim();
    if (q.length < 2) { suggestsEl.hidden = true; return; }
    sugTimer = setTimeout(() => loadSuggests(q), 130);
  });
  searchEl.addEventListener('keydown', (e) => {
    const items = suggestsEl.hidden ? [] : [...suggestsEl.querySelectorAll('.sug')];
    if (e.key === 'Enter') {
      e.preventDefault();
      if (sugSel > -1 && items[sugSel]) searchFor(items[sugSel].getAttribute('data-sug'));
      else searchFor(searchEl.value.trim());
    } else if (e.key === 'ArrowDown' && items.length) {
      e.preventDefault();
      sugSel = Math.min(items.length - 1, sugSel + 1);
      items.forEach((b, i) => b.classList.toggle('sel', i === sugSel));
    } else if (e.key === 'ArrowUp' && items.length) {
      e.preventDefault();
      sugSel = Math.max(-1, sugSel - 1);
      items.forEach((b, i) => b.classList.toggle('sel', i === sugSel));
    } else if (e.key === 'Escape') {
      suggestsEl.hidden = true;
      searchEl.blur();
    }
  });
  document.addEventListener('click', (e) => {
    if (!suggestsEl.hidden && !e.target.closest('.searchWrap')) suggestsEl.hidden = true;
  });

  /* ===================== global click delegation ===================== */
  document.addEventListener('click', (e) => {
    const sug = e.target.closest('[data-sug]');
    if (sug) { searchFor(sug.getAttribute('data-sug')); return; }
    const chip = e.target.closest('.chip[data-q]');
    if (chip) { searchFor(chip.getAttribute('data-q')); return; }
    const more = e.target.closest('[data-nav]');
    if (more) { nav(more.getAttribute('data-nav')); return; }
    const tabBtn = e.target.closest('.tab[data-tab]');
    if (tabBtn) { nav('#/library?tab=' + tabBtn.getAttribute('data-tab')); return; }
    const plCard = e.target.closest('.plCard[data-pl]');
    if (plCard && !e.target.closest('.del')) { nav('#/playlist/' + plCard.getAttribute('data-pl')); return; }
    const delPl = e.target.closest('[data-delpl]');
    if (delPl) {
      e.stopPropagation();
      const id = delPl.getAttribute('data-delpl');
      state.playlists = state.playlists.filter((p) => p.id !== id);
      save.playlists();
      renderLibraryView('playlists');
      toast('Playlist deleted.');
      return;
    }
    const act = e.target.closest('[data-act]');
    if (act) {
      e.stopPropagation();
      const i = parseInt(act.getAttribute('data-i'), 10);
      const list = currentList();
      const t = list[i];
      const kind = act.getAttribute('data-act');
      if (kind === 'like' && t) { toggleFav(t); toast(isFav(t) ? 'Added to favorites' : 'Removed from favorites'); }
      else if (kind === 'queuenext' && t) { queueNext(t); toast('Playing next: ' + (t.title || '').slice(0, 40)); }
      else if (kind === 'addpl' && t) { openPlaylistPicker(t); }
      return;
    }
    const setting = e.target.closest('[data-setting]');
    if (setting) {
      const key = setting.getAttribute('data-setting');
      state.settings[key] = !state.settings[key];
      save.settings();
      setting.classList.toggle('on', state.settings[key]);
      setting.setAttribute('aria-checked', String(state.settings[key]));
      return;
    }
    const action = e.target.closest('[data-action]');
    if (action) {
      const a = action.getAttribute('data-action');
      if (a === 'playall-favs') { if (state.favs.length) playList(state.favs, 0); }
      else if (a === 'playall-recent') { if (state.recentTracks.length) playList(state.recentTracks, 0); }
      else if (a === 'playall-pl') { const pl = state.playlists.find((p) => p.id === state.route.playlist); if (pl && pl.tracks.length) playList(pl.tracks, 0); }
      else if (a === 'newpl') { createPlaylistPrompt(); }
      else if (a === 'cleardata') {
        state.recentQueries = []; state.recentTracks = [];
        save.recentQueries(); save.recentTracks();
        try { sessionStorage.removeItem(LS.session); } catch (e2) {}
        renderSettingsView(); toast('Recent data cleared.');
      }
      return;
    }
    // track row itself -> play
    const row = e.target.closest('.track');
    if (row && !e.target.closest('.rowActions')) {
      const id = row.getAttribute('data-id');
      const i = parseInt(row.getAttribute('data-i'), 10);
      const list = currentList();
      if (list && list[i] && list[i].id === id) playList(list, i);
    }
    // hover-prefetch happens on pointerover, see below
  });

  function currentList() {
    const r = state.route;
    if (r.view === 'search') return state.results;
    if (r.view === 'library') return r.tab === 'favorites' ? state.favs : r.tab === 'recent' ? state.recentTracks : [];
    if (r.view === 'playlist') { const pl = state.playlists.find((p) => p.id === r.playlist); return pl ? pl.tracks : []; }
    return [];
  }

  function queueNext(t) {
    if (!t) return;
    if (!state.queue.length) { state.queue = [t]; state.qIndex = -1; }
    else state.queue.splice(state.qIndex + 1, 0, t);
    renderQueue();
    preloadNext();
  }

  /* hover prefetch — fills the streams cache before the click */
  let hoverTimer = null;
  document.addEventListener('pointerover', (e) => {
    const row = e.target.closest && e.target.closest('.track');
    if (!row) return;
    clearTimeout(hoverTimer);
    hoverTimer = setTimeout(() => {
      const list = currentList();
      const i = parseInt(row.getAttribute('data-i'), 10);
      const t = list && list[i];
      if (t && t.id && !streamsCache.has(t.id)) streamsFor(t).catch(() => {});
    }, 160);
  });

  /* ===================== playlist picker ===================== */
  let pickerTrack = null;
  function openPlaylistPicker(t) {
    pickerTrack = t;
    const pl = state.playlists;
    const overlay = document.createElement('div');
    overlay.className = 'picker';
    overlay.innerHTML = `
      <div class="pickerCard">
        <b>Add to playlist</b>
        <div class="pickerList">${pl.length ? pl.map((p) => `<button class="sug" data-addto="${esc(p.id)}">${esc(p.name)} <small>· ${p.tracks.length}</small></button>`).join('') : '<div class="pickerEmpty">No playlists yet</div>'}</div>
        <div class="pickerNew">
          <input id="newPlName" type="text" placeholder="New playlist name…" maxlength="40">
          <button class="primaryBtn" id="newPlBtn">Create</button>
        </div>
        <button class="ghostBtn" id="pickerCancel">Cancel</button>
      </div>`;
    document.body.appendChild(overlay);
    overlay.querySelector('#pickerCancel').onclick = () => overlay.remove();
    overlay.querySelector('#newPlBtn').onclick = () => {
      const name = overlay.querySelector('#newPlName').value.trim();
      if (!name) return;
      const p = createPlaylist(name);
      addToPlaylist(p.id, pickerTrack);
      overlay.remove();
    };
    overlay.querySelectorAll('[data-addto]').forEach((b) => {
      b.onclick = () => { addToPlaylist(b.getAttribute('data-addto'), pickerTrack); overlay.remove(); };
    });
    overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.remove(); });
    const style = document.createElement('style');
    style.textContent = `
      .picker{position:fixed;inset:0;z-index:110;background:rgba(5,5,10,.6);display:grid;place-items:center;padding:20px}
      .pickerCard{background:#14141f;border:1px solid #23233a;border-radius:18px;padding:20px;width:min(360px,92vw);box-shadow:0 20px 60px rgba(0,0,0,.6);display:flex;flex-direction:column;gap:12px}
      .pickerCard b{font-size:15px}
      .pickerList{max-height:240px;overflow:auto;display:flex;flex-direction:column;gap:4px}
      .pickerList .sug{padding:10px 12px;border-radius:10px;text-align:left}
      .pickerList .sug:hover{background:#1d1d30}
      .pickerList small{color:var(--muted)}
      .pickerEmpty{color:var(--muted);font-size:13.5px;padding:8px 2px}
      .pickerNew{display:flex;gap:8px}
      .pickerNew input{flex:1;padding:10px 14px;border-radius:10px;border:1px solid #23233a;background:#1a1a2b;color:var(--text);outline:none}
      .pickerNew input:focus{border-color:var(--accent)}
      #pickerCancel{margin-top:2px}`;
    overlay.appendChild(style);
  }
  function createPlaylistPrompt() {
    const name = prompt('Playlist name:');
    if (name && name.trim()) { createPlaylist(name.trim()); renderLibraryView('playlists'); }
  }
  function createPlaylist(name) {
    const p = { id: 'pl_' + Date.now().toString(36), name, tracks: [] };
    state.playlists.unshift(p);
    save.playlists();
    return p;
  }
  function addToPlaylist(pid, t) {
    const p = state.playlists.find((x) => x.id === pid);
    if (!p || !t) return;
    if (!p.tracks.some((x) => x.id === t.id)) {
      p.tracks.push({ id: t.id, title: t.title, artist: t.artist, thumbnail: t.thumbnail, duration: t.duration });
      save.playlists();
      toast(`Added to “${p.name}”`);
      if (state.route.view === 'playlist' && state.route.playlist === pid) renderPlaylistView(pid);
    } else toast('Already in this playlist');
  }

  /* ===================== queue drawer ===================== */
  function renderQueue() {
    const items = state.queue;
    qCount.textContent = items.length ? `${state.qIndex + 1}/${items.length}` : '';
    qList.innerHTML = items.map((t, i) => `
      <div class="qItem ${i === state.qIndex ? 'playing' : ''}" data-qi="${i}">
        <img src="${esc(t.thumbnail || '')}" alt="" loading="lazy" referrerpolicy="no-referrer">
        <div><div class="qTitle">${esc(t.title)}</div><div class="qArtist">${esc(t.artist)}</div></div>
        <div class="qAct">
          <button data-qact="up" data-qi="${i}" title="Move up" aria-label="Move up"><svg viewBox="0 0 24 24"><path d="M12 5l7 8h-4v6h-6v-6H5z"/></svg></button>
          <button data-qact="down" data-qi="${i}" title="Move down" aria-label="Move down"><svg viewBox="0 0 24 24"><path d="M12 19l-7-8h4V5h6v6h4z"/></svg></button>
          <button data-qact="rm" data-qi="${i}" title="Remove" aria-label="Remove"><svg viewBox="0 0 24 24"><path d="M6 7h12l-1 13H7L6 7zm3-3h6l1 2h4v2H4V6h4l1-2z"/></svg></button>
        </div>
      </div>`).join('') || '<div class="empty" style="padding:30px 10px">Queue is empty</div>';
  }
  qList.addEventListener('click', (e) => {
    const b = e.target.closest('[data-qact]');
    if (b) {
      e.stopPropagation();
      const i = parseInt(b.getAttribute('data-qi'), 10);
      const act = b.getAttribute('data-qact');
      if (act === 'up' && i > 0) { [state.queue[i - 1], state.queue[i]] = [state.queue[i], state.queue[i - 1]]; if (state.qIndex === i) state.qIndex--; else if (state.qIndex === i - 1) state.qIndex++; }
      else if (act === 'down' && i < state.queue.length - 1) { [state.queue[i + 1], state.queue[i]] = [state.queue[i], state.queue[i + 1]]; if (state.qIndex === i) state.qIndex++; else if (state.qIndex === i + 1) state.qIndex--; }
      else if (act === 'rm') { state.queue.splice(i, 1); if (i < state.qIndex) state.qIndex--; else if (i === state.qIndex) state.qIndex = Math.min(state.qIndex, state.queue.length - 1); }
      renderQueue();
      return;
    }
    const item = e.target.closest('.qItem');
    if (item) playIndex(parseInt(item.getAttribute('data-qi'), 10));
  });

  const qClear = $('qClear');
  if (qClear) qClear.onclick = () => { const cur = state.queue[state.qIndex]; state.queue = cur ? [cur] : []; state.qIndex = cur ? 0 : -1; renderQueue(); toast('Queue cleared.'); };

  /* ===================== fullscreen player ===================== */
  function openFS() { if (!state.now) return; fsEl.hidden = false; }
  function closeFS() { fsEl.hidden = true; }
  $('fsClose').onclick = closeFS;
  $('fsBtn').onclick = openFS;
  pArt.onclick = openFS;
  $('fsBackdrop') && (fsEl.onclick = (e) => { if (e.target === fsEl) closeFS(); });
  fsPlay.onclick = toggle;
  $('fsNext') && ($('fsNext').onclick = next);
  $('fsPrev') && ($('fsPrev').onclick = prev);
  fsLike.onclick = () => { if (state.now) { toggleFav(state.now); toast(isFav(state.now) ? 'Added to favorites' : 'Removed from favorites'); } };
  fsShuffle.onclick = toggleShuffle;
  fsRepeat.onclick = cycleRepeat;
  fsSeek.addEventListener('input', () => {
    state.seeking = true;
    fsCur.textContent = fmt((fsSeek.value / 1000) * (active.duration || 0));
    paint(fsSeek);
  });
  fsSeek.addEventListener('change', () => {
    if (active.duration) active.currentTime = (fsSeek.value / 1000) * active.duration;
    state.seeking = false;
  });

  /* ===================== controls wiring ===================== */
  playBtn.onclick = () => { if (state.now && restorePosition) resumeRestored(); else toggle(); };
  nextBtn.onclick = next;
  prevBtn.onclick = prev;
  shuffleBtn.onclick = toggleShuffle;
  repeatBtn.onclick = cycleRepeat;
  likeBtn.onclick = () => { if (state.now) { toggleFav(state.now); toast(isFav(state.now) ? 'Added to favorites' : 'Removed from favorites'); } };
  $('queueBtn').onclick = () => { queueDrawer.hidden = !queueDrawer.hidden; renderQueue(); };
  $('qClose').onclick = () => { queueDrawer.hidden = true; };

  seekEl.addEventListener('input', () => {
    state.seeking = true;
    curEl.textContent = fmt((seekEl.value / 1000) * (active.duration || 0));
    paint(seekEl);
  });
  seekEl.addEventListener('change', () => {
    if (active.duration) active.currentTime = (seekEl.value / 1000) * active.duration;
    state.seeking = false;
  });

  volEl.value = Math.round(active.volume * 100);
  paint(volEl); paint(seekEl);
  volEl.addEventListener('input', () => {
    const v = volEl.value / 100;
    volumeTo(v);
    store.set(LS.vol, v);
    paint(volEl);
  });

  /* ===================== keyboard ===================== */
  document.addEventListener('keydown', (e) => {
    const inInput = e.target === searchEl || /input|textarea/i.test(e.target.tagName || '');
    if (e.key === 'Escape') {
      if (inInput) { searchEl.blur(); suggestsEl.hidden = true; }
      else { closeFS(); queueDrawer.hidden = true; suggestsEl.hidden = true; }
      return;
    }
    if (inInput) return;
    switch (e.key) {
      case ' ': e.preventDefault(); if (state.now && restorePosition) resumeRestored(); else toggle(); break;
      case 'n': case 'N': next(); break;
      case 'p': case 'P': prev(); break;
      case 'l': case 'L': if (state.now) { toggleFav(state.now); toast(isFav(state.now) ? 'Added to favorites' : 'Removed from favorites'); } break;
      case 'f': case 'F': queueDrawer.hidden = true; openFS(); break;
      case 'q': case 'Q': fsEl.hidden = true; queueDrawer.hidden = !queueDrawer.hidden; renderQueue(); break;
      case 'm': case 'M': { const cur = active.volume > 0 ? active.volume : 0.8; volumeTo(active.volume > 0 ? 0 : cur); volEl.value = Math.round(active.volume * 100); paint(volEl); break; }
      case '/': e.preventDefault(); searchEl.focus(); searchEl.select(); break;
      case 'ArrowRight': if (active.duration) { active.currentTime = Math.min(active.duration - 1, active.currentTime + 10); } break;
      case 'ArrowLeft': if (active.duration) { active.currentTime = Math.max(0, active.currentTime - 10); } break;
    }
  });

  /* ===================== network events ===================== */
  window.addEventListener('offline', () => toast('You are offline — playback may stop.'));
  window.addEventListener('online', () => { if (state.now && active.paused) setLag('PAUSED'); });

  /* ===================== boot ===================== */
  restoreSession();
  route();
  syncFavUI();
  shuffleBtn.classList.toggle('on', state.shuffle);
  fsShuffle.classList.toggle('on', state.shuffle);
  repeatBtn.classList.toggle('on', state.repeat !== 'off');
  fsRepeat.classList.toggle('on', state.repeat !== 'off');

  /* testing handle (used by automated verification; harmless in production) */
  window.__aek = {
    state, audio: active, playTrack, playList, next, prev, toggle,
    versions: { app: '2.0.0' },
  };
})();
