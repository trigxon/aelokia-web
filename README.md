<div align="center">

<img src="static/icons/icon-512.png" alt="AELOKIA" width="96" height="96" style="border-radius: 22px;" />

# AELOKIA

**Music, unbounded — premium browser-native music streaming.**

Stream, discover and feel music right in your browser: a real 15-band equalizer,
millisecond-synced lyrics, gapless crossfades, a living library and a design
that adapts to you. No install. No account. No limits.

**AELOKIA Web** · [aelokia.vercel.app](https://aelokia.vercel.app)

</div>

---

## Features

| | |
|---|---|
| **Playback** | Full-length streaming, queue with drag-reorder, shuffle, repeat one/all, crossfade (0–12 s), sleep timer (minutes or end-of-track), skip silence, tempo & pitch control |
| **Sound engine** | Real 15-band parametric equalizer (Web Audio biquad chain) with 14 presets + preamp, loudness balancing (DynamicsCompressor), live spectrum visualizer |
| **Lyrics** | Millisecond-synced lyrics from LRCLIB with karaoke highlighting and tap-to-seek; automatic fuzzy matching; honest empty state when a track isn't in the database |
| **Discovery** | Trending (week/month/year/all-time), underground picks, all 27 genres, full search across tracks, artists and playlists, artist profiles, track pages, shared playlists |
| **Library** | Liked songs, local playlists (create/rename/reorder/import/export), play history, followed artists — all stored on your device in IndexedDB, exportable as JSON |
| **Interface** | Dark / Pure Black / Light themes, six accent presets + custom color, responsive desktop & mobile layouts, full-screen Now Playing, floating queue panel, keyboard shortcuts, PWA install + offline shell |
| **Integrations** | OS media controls via Media Session API (lock screen / media keys), shareable deep links (`/track/…`, `/artist/…`) |

## Tech stack

- **SvelteKit 2** (SPA mode) + **Svelte 5** runes + **TypeScript**
- **Vite 6** build with `@sveltejs/adapter-vercel`
- **Tailwind CSS 4** (CSS-first `@theme` tokens, runtime-switchable themes)
- **Web Audio API** — the entire sound engine (EQ, crossfades, normalization, analysis)
- **IndexedDB** for the library, `localStorage` for settings & session restore
- **Audius public API** (streaming & discovery) and **LRCLIB** (lyrics) — both keyless and CORS-enabled, called directly from the browser
- Zero runtime dependencies except `lucide-svelte` icons

## Architecture

AELOKIA is **fully client-side** — there is no backend, no database and no secrets:

```
Browser
 ├── Audius public API   → trending / search / tracks / artists / playlists
 │   └── stream URLs (302 → CDN, CORS *, Range requests, up to 320 kbps MP3)
 ├── LRCLIB API          → synced lyrics (LRC), cached in IndexedDB
 ├── Web Audio graph     → 2 audio elements → preamp → EQ×15 → normalizer → analyser → master
 └── IndexedDB/localStorage → likes, playlists, history, settings, lyrics cache
```

The audio engine is deliberately resilient: the Web Audio graph only connects
once the `AudioContext` is actually running, so playback never breaks in
environments with strict autoplay rules — EQ and visualizer degrade gracefully
instead.

## Quick start

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # production build (adapter-vercel → .vercel/output)
npm run preview    # serve the production build locally
npm run check      # svelte-check (types + a11y)
```

No environment variables are required. Optional overrides are documented in
[`.env.example`](.env.example).

## Deployment (Vercel)

1. Push this repository to GitHub.
2. In Vercel: **Add New → Project → Import** the repo (framework auto-detects SvelteKit).
3. Name the project `aelokia` → production URL `https://aelokia.vercel.app`.
4. Deploy — `vite build` + `@sveltejs/adapter-vercel` handle the rest.

CLI alternative:

```bash
npm i -g vercel
vercel        # preview
vercel --prod # production
```

See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for details.

## Project structure

```
src/
├── app.html / app.css          # shell, fonts, design tokens (3 themes + accent)
├── lib/
│   ├── api/                    # audius.ts (discovery/streaming), lrclib.ts (lyrics)
│   ├── audio/                  # engine.ts (Web Audio), eq.ts (bands & presets)
│   ├── state/                  # player, library, settings, ui, toasts (Svelte 5 stores)
│   ├── db/idb.ts               # IndexedDB wrapper (graceful no-ops if unavailable)
│   └── components/
│       ├── player/             # dock, now playing, queue, lyrics, visualizer
│       ├── ui/                 # modal, popover, toggles, sliders, toasts…
│       └── layout/             # sidebar, mobile nav
└── routes/                     # SPA pages: home, explore, genre, search, artist,
                                # track, playlist, library, equalizer, settings, about
static/                         # favicon, PWA manifest + icons, service worker, og image
```

## Keyboard shortcuts

`Space` play/pause · `←/→` seek 5 s · `↑/↓` volume · `N/P` next/previous ·
`L` like · `Q` queue · `F` now playing · `E` equalizer · `/` search

## Attribution & licensing

- AELOKIA is an **independent, original application** — 100% original code, MIT licensed (see [LICENSE](LICENSE)).
- Music streams from **[Audius](https://audius.org)**, a platform where artists publish and own their work. All tracks belong to their respective creators.
- Lyrics from **[LRCLIB](https://lrclib.net)**, an open lyrics database.
- Icons: [Lucide](https://lucide.dev) (ISC). Fonts: Space Grotesk & Inter via Google Fonts (OFL).
- AELOKIA is not affiliated with or endorsed by Audius, LRCLIB or any other service.

## Support

If AELOKIA brings you joy, [buy the developer a coffee](https://buymeacoffee.com/5073340abdw) ☕

USDT (ERC-20): `0x0594c6816E35E71E51bFc4322565e8D94A2ae406`

---

<div align="center"><sub>Made by Developer Pathan</sub></div>
