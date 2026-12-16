<div align="center">

# AELOKIA

**Music, unbounded — the LastWave Desktop experience as a fully independent browser web app.**

A premium, browser-native music client built on Svelte 5, Web Audio and the Audius public API: 15-band parametric equalizer, millisecond-synced karaoke lyrics, crossfades & smart automix, an offline library in IndexedDB and a complete Fluent/WinUI interface — no installation required.

</div>

---

## Live

**https://aelokia.vercel.app**

## What is this?

AELOKIA Web is a 1:1 browser port of the *LastWave Desktop* UI. The original desktop app pairs a Svelte 5 frontend with a Rust/Tauri backend over an IPC command surface. AELOKIA Web keeps the entire frontend — every screen, component, animation and interaction — and replaces the desktop backend with a browser-native engine (the `webshim/`) that implements the same commands with Web Audio, IndexedDB, localStorage, LRCLIB and the Audius public API.

### Fully working in the browser

| Area | How it works |
|---|---|
| **Playback** | Queue, shuffle, repeat, seek, speed (0.5–2×), sleep timer, volume, crossfade (dual audio elements), smart automix (queue extends itself from Audius artist radio), gapless-ish switching, playback failure recovery |
| **Streaming source** | [Audius](https://audius.org) public API — free, legal, artist-first, keyless and CORS-enabled. Trending, underground, mood playlists, genre radios, search, artists, albums, playlists |
| **Lyrics** | Real-time synchronized karaoke lyrics from [LRCLIB](https://lrclib.net) with fuzzy matching, per-track sync offsets, word-level timings when available (enhanced LRC), instrumental detection, share cards |
| **15-band EQ** | 25 Hz – 16 kHz peaking biquad chain with preamp, clarity presence lift, loudness normalization, AutoEq headphone correction profiles downloaded live from the AutoEq database, user presets |
| **Spectrum** | Real-time analyser feeding the visualizers and plugin API |
| **Library** | Liked songs, playlists (create/rename/pin/cover/reorder), listening history, search history, exclusions — all in IndexedDB |
| **Downloads** | Real offline copies: the stream is fetched into a Blob, stored in IndexedDB and played back offline |
| **Stats** | Full on-device listening analytics: streaks, heatmaps, top tracks/artists/albums, listening sessions, personas |
| **Plugins** | Browser-safe plugin host: CSS themes, palettes, snippets and sandboxed widgets persist in browser storage; install from file or URL |
| **Settings** | Every desktop setting persists in localStorage — themes (Midnight/Pearl/Artwork/Custom/AMOLED/Aelokia Volt), accent colors, glassmorphism, UI scale, language, reduced motion |
| **Browser niceties** | Media Session (OS media keys + lock screen art), keyboard shortcuts, command palette, mini player overlay, PWA install + offline shell |

### Honestly scoped to the browser (see `docs/LIMITATIONS.md`)

- YouTube Music account sync, Spotify integration, Last.fm scrobbling, Discord Rich Presence, Jam (listen-together) and the LAN companion require the native desktop runtime; the web app keeps their settings pages in truthful signed-out states.
- Podcasts and lyric translation/romanization are desktop-only features.
- Audio output is the browser audio pipeline (MP3 320 kbps from Audius), not the desktop's bit-perfect WASAPI/FLAC path.

## Project layout

```
Aelokia-Web/
├── src/               The complete LastWave Desktop frontend (Svelte 5 + TS)
│   ├── ui/            Screens: home, search, library, collections, now playing, queue,
│   │                  stats, equalizer, store, jam, podcasts, settings, mini player…
│   ├── state/         Reactive stores (player, library, settings, features)
│   ├── design_system/ Fluent design tokens & materials
│   └── core/l10n/     Localizations
├── webshim/           THE BROWSER BACKEND (replaces Rust/Tauri)
│   ├── tauri/         Aliased @tauri-apps modules: core (invoke), event, window, app,
│   │                  opener, Channel
│   └── backend/       Command registry + engines: player, audio graph (EQ/spectrum),
│                       Audius client, LRCLIB client, library (IndexedDB), stats,
│                       lyrics, discovery data, integrations, plugins
├── public/            PWA manifest, service worker, icons
├── docs/              Architecture, limitations, providers
├── plugins/           The AELOKIA plugin registry (community plugins)
├── index.html         SPA entry
├── vercel.json        Deployment configuration
└── vite.config.ts     Build with the Tauri→webshim aliases
```

## Develop

```bash
bun install        # or npm install
bun run dev        # http://localhost:5173
bun run build      # production build in dist/
bun run check      # svelte-check
```

No environment variables are required — the app is fully client-side. See `.env.example` for the optional overrides.

## Credits

- UI and desktop foundation: the [LastWave Desktop](https://github.com/Clash-Projects/LastWave-Desktop) project (upstream used read-only, never modified).
- Music by the artists of [Audius](https://audius.org) via its public API.
- Lyrics by [LRCLIB](https://lrclib.net) and headphone corrections by [AutoEq](https://github.com/jaakkopasanen/AutoEq).

Made by Developer Pathan.

## Support

- Buy Me a Coffee: https://buymeacoffee.com/5073340abdw
- JEE ADV OSINT: https://jee-adv-osint.vercel.app/
- USDT (TRC-20): `0x0594c6816E35E71E51bFc4322565e8D94A2ae406`

The AELOKIA desktop application is currently under development. Stay tuned for future updates.
