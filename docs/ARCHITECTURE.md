# AELOKIA Web — Architecture

## Overview

AELOKIA is a **single-page application with no backend**. Everything runs in the
browser; every network call goes directly to public, keyless, CORS-enabled APIs.

```
┌────────────────────────── Browser (SPA) ───────────────────────────┐
│                                                                    │
│  SvelteKit 2 (SPA mode, ssr = false)                               │
│  ├── routes/ — 12 pages, client-side routing                       │
│  ├── lib/state — player / library / settings (Svelte 5 runes)     │
│  ├── lib/api/audius.ts — discovery, search, stream URLs            │
│  ├── lib/api/lrclib.ts — synced lyrics + LRC parser                │
│  ├── lib/audio/engine.ts — Web Audio graph (see below)             │
│  └── lib/db/idb.ts — IndexedDB wrapper (degrades to no-ops)        │
│                                                                    │
│  Persistence                                                       │
│  ├── IndexedDB: likes, playlists, history, lyrics cache, follows   │
│  └── localStorage: settings (theme/accent/EQ/playback), session    │
└──────────────┬──────────────────────────────┬──────────────────────┘
               │ HTTPS (CORS *)               │ HTTPS (CORS *)
        ┌──────▼──────┐                ┌──────▼──────┐
        │ Audius API  │                │  LRCLIB API │
        │ api.audius.co│               │ lrclib.net  │
        │  + CDN nodes │                └─────────────┘
        └─────────────┘
```

## Audio engine

Two `HTMLAudioElement`s (A/B) enable gapless crossfades. Each element plays
natively until the `AudioContext` is running, then it is routed through:

```
elA → MediaElementSource → gainA ─┐
                                  ├→ mixBus → preamp → EQ(×15 peaking) →
elB → MediaElementSource → gainB ─┘
            …→ normalizer → analyser → master → destination
```

- **EQ**: 15 biquad `peaking` filters on ISO 2/3-octave centers
  (25 Hz … 16 kHz), Q ≈ 1.41, ±12 dB, plus a preamp gain node.
- **Normalization**: a `DynamicsCompressor` (−24 dB threshold, 4:1 when on;
  a true identity curve when off).
- **Skip silence**: RMS from `getByteTimeDomainData` polling at 220 ms; when
  silence holds for 500 ms the playback rate temporarily becomes 8× with
  pitch preserved, then returns.
- **Visualizer**: log-mapped frequency bars from `getByteFrequencyData`.
- **Robustness**: the graph connects **only after `ctx.state === 'running'`**
  (resume is gesture-triggered and race-guarded with a 300 ms timeout), so
  playback never freezes in autoplay-restricted environments; volume falls
  back to element-level control.

## Lyrics pipeline

1. IndexedDB cache (lyrics are immutable → cached forever, clearable in Settings).
2. `LRCLIB /api/get` with artist + cleaned title (+ album + duration).
3. `LRCLIB /api/search` by title and by title+artist, then fuzzy scoring:
   title match +50, artist match +30, synced +12, duration proximity +15/+8,
   >20 s difference −25; threshold 65. This keeps wrong songs that merely
   share a title out, while still matching covers.

## Data model

`Track`, `Artist`, `Playlist` are normalized, defensive projections of the raw
Audius payloads (see `src/lib/types.ts`). Local playlists embed full track
objects so they stay playable and exportable as JSON.

## Session restore

The player persists `{queue, index, shuffle, repeat, position}` (throttled) to
`localStorage`. On boot the queue is restored paused at the last position.
