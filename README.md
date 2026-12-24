<div align="center">

# AELOKIA

**Music, unbounded.** A premium, fully independent, browser-native music app by Developer Pathan.

A premium, browser-native music client built on Svelte 5, Web Audio and a multi-catalog streaming engine (YouTube/InnerTube + JioSaavn + Audius): 15-band parametric equalizer, millisecond-synced karaoke lyrics, crossfades & smart automix, an offline library in IndexedDB and a complete Fluent/WinUI interface — no installation required.

</div>

---

## Live

**https://aelokia.vercel.app**

## What is this?

AELOKIA is a complete, self-contained Svelte 5 + TypeScript browser application. A browser-native engine (the `webshim/`) implements the full command surface with Web Audio, IndexedDB, localStorage, LRCLIB and the Audius public API — the entire experience runs client-side, no installation required.

### Fully working in the browser

| Area | How it works |
|---|---|
| **Playback** | Queue, shuffle, repeat, seek, speed (0.5–2×), sleep timer, volume, crossfade (dual audio elements), smart automix (queue extends itself from artist radios), **lagless switching** (next-track preload starts 400 ms into every track, buffer re-warms near the end, true gapless handoff fires before the current track fully ends, deterministic shuffle picks keep shuffle transitions gapless too, and a stall watchdog re-buffers frozen streams automatically), playback failure recovery with a multi-step ladder (candidate demotion → fresh re-resolve → cross-catalog re-release → skip) |
| **Streaming source** | Three catalogs merged: **YouTube/InnerTube** (the global catalog — every song in the world, any language, via the `api/yt.ts` engine: WEB_REMIX search, client-raced stream resolution with a BotGuard po_token mint, per-URL Range probing, candidate ladders, and a range-chunked media proxy `api/yt-audio.ts`), [JioSaavn](https://saavn.dev) (320 kbps AAC masters) and [Audius](https://audius.org) (independent music) |
| **Smart search** | Instant best-guess top result appears while you type (the strongest library/known match becomes the top card before the network even answers), typo-tolerant queries (one or two fat-fingered letters still find the song — Google's own autocomplete fixes the rest), popularity-aware ranking (the original hit outranks obscure covers), canonical-version preference (karaoke/instrumental/remix versions sink unless you ask for them) and near-duplicate folding (one row per recording), across all three catalogs |
| **Lyrics** | Real-time synchronized karaoke lyrics from [LRCLIB](https://lrclib.net) with fuzzy matching, per-track sync offsets, word-level timings when available (enhanced LRC), instrumental detection, share cards |
| **15-band EQ** | 25 Hz – 16 kHz peaking biquad chain with preamp, clarity presence lift, loudness normalization, AutoEq headphone correction profiles downloaded live from the AutoEq database, user presets |
| **Spectrum** | Real-time analyser feeding the visualizers and plugin API |
| **Library** | Liked songs, playlists (create/rename/pin/cover/reorder), listening history, search history, exclusions — all in IndexedDB |
| **Downloads** | Real offline copies: the stream is fetched into a Blob, stored in IndexedDB and played back offline |
| **Stats** | Full on-device listening analytics: streaks, heatmaps, top tracks/artists/albums, listening sessions, personas |
| **Plugins** | Browser-safe plugin host: CSS themes, palettes, snippets and sandboxed widgets persist in browser storage; install from file or URL |
| **Settings** | Every desktop setting persists in localStorage — themes (Midnight/Pearl/Artwork/Custom/AMOLED/Aelokia Volt), accent colors, glassmorphism, UI scale, language, reduced motion |
| **Browser niceties** | Media Session (OS media keys + lock screen art), keyboard shortcuts, command palette, mini player overlay, horizontal trackpad/mouse-wheel swipe navigation (ported from the desktop client), PWA install + offline shell |

### Honestly scoped to the browser (see `docs/LIMITATIONS.md`)

- YouTube Music account sync, Spotify integration, Last.fm scrobbling, Discord Rich Presence, Jam (listen-together) and the LAN companion require the native desktop runtime; the web app keeps their settings pages in truthful signed-out states.
- Podcasts and lyric translation/romanization are desktop-only features.
- Audio output is the browser audio pipeline (MP3 320 kbps from Audius), not the desktop's bit-perfect WASAPI/FLAC path.

## Project layout

```
Aelokia-Web/
├── src/               The complete AELOKIA frontend (Svelte 5 + TS)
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

- Design inspiration: the open-source desktop client ecosystem (see NOTICE.md for full third-party license details).
- Music by the artists of [Audius](https://audius.org) via its public API.
- Lyrics by [LRCLIB](https://lrclib.net) and headphone corrections by [AutoEq](https://github.com/jaakkopasanen/AutoEq).

Made by Developer Pathan.

## Support

- Buy Me a Coffee: https://buymeacoffee.com/5073340abdw
- JEE ADV OSINT: https://jee-adv-osint.vercel.app/
- USDT (TRC-20): `0x0594c6816E35E71E51bFc4322565e8D94A2ae406`

The AELOKIA desktop application is currently under development. Stay tuned for future updates.
