# Aelokia — Lagless Music · Originals First

A globally-searchable music streaming web app. Search any song on Earth (any language, with typo tolerance), get the song you actually meant as result #1, and play it with a lagless preload engine that keeps the next track warm.

## Architecture

| Path | Role |
| --- | --- |
| `index.html` / `style.css` / `app.js` | Static SPA: hash router, persistent bottom player, fullscreen player, queue drawer, library (favorites / recent / playlists), settings, dynamic tab titles, keyboard shortcuts, Media Session API |
| `api/search.js` | Global search. Races YouTube innertube (WEB + WEB_REMIX/Music) **in parallel**, falls back to Piped/Invidious mirrors if innertube refuses. Merges + relevance-ranks (similarity w/ fuzzy typo tolerance, officialness, popularity, cover/live penalties), dedupes, supports `nextpage` for infinite scroll |
| `api/suggest.js` | Autocomplete: YouTube Music suggestions endpoint (~0.1 s) with a Piped fallback |
| `api/streams.js` | Playback resolver. Five legs raced in parallel: innertube player (ANDROID + IOS), Piped, **JioSaavn catalog match** (320 kbps AAC), Invidious. Returns an ordered source chain |
| `api/audio-proxy.js` | Range-forwarding audio proxy (whitelisted hosts) — the final fallback leg when a direct URL is blocked in the user's browser |
| `build.js` | Copies the static app into `dist/` (the Vercel project uses the Vite output preset; `/api` functions are auto-detected at the repo root) |

## Search relevance ("the song you actually meant")

Every result is scored on:
- **Similarity** — token overlap between query and title/artist, with fuzzy (Levenshtein) typo tolerance, so `beliver` still finds *Believer*.
- **Officialness** — YouTube Music "Song" cards, `- Topic`, VEVO, verified channels, *Official Music Video/Audio* boost; covers/karaoke/live/remix/slowed/nightcore/reactions are demoted **unless your query asks for them**.
- **Popularity** — log-scaled view/play counts break ties toward the original upload.

The top result carries a `BEST MATCH` badge when the match is exact.

## Playback chain

`direct CDN URL → same URL via /api/audio-proxy → next source → cache-busted re-resolve → skip`. While a track plays, the next queue track's streams are resolved **and pre-buffered on a warm audio element**, so Next/Prev are gapless (crossfade toggleable in Settings). One audio-element pair is reused forever — no duplicate playback, no leaks.

## Run locally

```bash
npm install        # only crypto-js (for the JioSaavn DES decrypt)
npm run dev        # http://localhost:3000
```

Note: from residential IPs everything above works; from some datacenter IPs YouTube may throttle `/player` — the app degrades gracefully through the source chain.

## Deploy

```bash
npm run build      # fills dist/
npx vercel deploy --prod   # or just push to main — Vercel auto-deploys
```

No environment variables required — all upstreams are keyless public APIs. No secrets exist in the client code.

## Keyboard shortcuts

`/` search · `Space` play/pause · `N`/`P` next/previous · `L` favorite · `F` fullscreen player · `Q` queue · `M` mute · `←/→` seek ±10 s · `Esc` close overlays

## Data storage

Favorites, playlists, recents, volume and the session snapshot (restores the playing track + position after a refresh) live in the browser's localStorage/sessionStorage only.
