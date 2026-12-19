# Architecture

## The big idea

The app = Svelte 5 frontend + browser-native backend, joined by an IPC-style
command surface (~250 commands) and an event bus (`player:snapshot`, …).
The frontend was explicitly written to degrade gracefully when IPC returns
`null` — which makes a 1:1 browser port possible without touching the UI.

AELOKIA Web keeps the entire `src/` tree and swaps the backend:

```
┌──────────────────────────────────────────────────────────────┐
│  src/  — the complete desktop frontend (unchanged UI)        │
│    ui/ state/ features/ design_system/ core/l10n/            │
└───────────────┬──────────────────────────────────────────────┘
                │ invoke('player_play', …) / listen('player:snapshot')
┌───────────────▼──────────────────────────────────────────────┐
│  webshim/tauri/ — aliased @tauri-apps modules                 │
│    core → registry.webInvoke      event → eventBus            │
│    window → stub   app/opener → browser equivalents           │
├──────────────────────────────────────────────────────────────┤
│  webshim/backend/ — the browser backend                       │
│    player.ts    queue engine, crossfade, snapshots, MediaSession
│    audio.ts     Web Audio graph: 15-band EQ + AutoEq + clarity
│                 + loudness + master gain + analyser           │
│    audius.ts    Audius API → BackendYt* shapes               │
│    lrclib.ts    LRCLIB → karaoke lines                      │
│    library.ts   playlists/liked/downloads/history in IndexedDB│
│    stats.ts     play log → PlayLog + top lists              │
│    lyrics.ts    lyrics commands + offsets                    │
│    data.ts      discovery/search/artist/genre commands       │
│    prefs.ts     localStorage settings (desktop schema)        │
│    misc.ts      integrations (honest signed-out), plugins     │
└──────────────────────────────────────────────────────────────┘
```

### Aliasing in `vite.config.ts`

```ts
'@tauri-apps/api/core':  'webshim/tauri/core.ts'    // invoke → command registry
'@tauri-apps/api/event': 'webshim/tauri/event.ts'   // listen/emit → eventBus
'@tauri-apps/api/window':'webshim/tauri/window.ts'  // stubbed WebWindow
'@tauri-apps/api/app':   'webshim/tauri/app.ts'    // getVersion
'@tauri-apps/plugin-opener': 'webshim/tauri/opener.ts' // openUrl → window.open
```

`webshim/tauri/core.ts` also defines `window.__TAURI_INTERNALS__`, so the
frontend's `isTauriRuntime()` returns true and every store connects to the
web backend. Unknown commands resolve to `null` — the same contract the
desktop uses for absent capabilities — so nothing crashes.

### Player engine

- Two `HTMLAudioElement`s (A/B) for crossfade; both route through
  `createMediaElementSource` → per-element gain → shared graph
  (15 peaking biquads → AutoEq chain → clarity shelf → loudness compressor →
  master gain → analyser → destination).
- Sources are Audius stream endpoints (`/v1/tracks/{id}/stream`, CORS `*`),
  downloaded blobs (`idb://key`) or plain URLs.
- `player:snapshot` events tick at 4 Hz while playing, in the exact
  `BackendPlayerSnapshot` shape (queue, currentIndex, positionMs, quality…).
- Radio/automix: queue extension via Audius artist search + trending.

### Data mapping (Audius → desktop shapes)

| Audius | Desktop contract |
|---|---|
| `/v1/tracks/trending` | `BackendYtHomeShelf` (Trending Now, Underground…) |
| `/v1/tracks/search`, `/v1/users/search`, `/v1/playlists/search` | `yt_search_*` |
| `/v1/users/{id}/tracks` + `/playlists` | `yt_fetch_artist_page` (via Channel updates) |
| `/v1/playlists/{id}` | `yt_browse_album`, `yt_swr_playlist_detail` |
| track `id` | `Track.videoId` |
| `artwork['480x480']` | `artworkUrl` |

### Persistence

- localStorage: settings (`lw_*` schema + canonical map), lyric offsets, plugin records.
- IndexedDB (`aelokia-backend`): playlists+liked, play log, search history,
  download entries, audio blobs, player session.
