# Limitations (honest scope)

AELOKIA Web is the complete desktop experience where the browser allows it,
and it does not pretend where the browser can't. These are the real limits:

## Streaming source

- Music streams from the **Audius** public API (MP3 320 kbps). The desktop's
  YouTube Music catalogue, video playback (4K), Canvas and Hi-Res FLAC addon
  do not apply — their settings still exist but the web app streams Audius.

## Audio pipeline

- Output goes through the browser's audio pipeline; the desktop's bit-perfect
  WASAPI exclusive mode, device selection and sample-rate switching have no
  browser counterpart. The Output Path sheet shows the browser signal path.
- Loudness normalization uses a DynamicsCompressor-based loudness stage
  (web implementation) rather than the desktop's ReplayGain/LUFS analysis.
- Tempo control changes playback rate with pitch preservation. Independent
  pitch shifting (desktop DSP) is not implemented.

## Accounts & integrations (signed-out states, not fake)

- **YouTube Music account** — sign-in, library sync, remote playlists: unavailable.
- **Spotify** — login, Canvas, playlists: unavailable.
- **Last.fm / ListenBrainz / Libre.fm** — scrobbling requires the desktop app.
- **Discord Rich Presence** — needs the native app.
- **Jam (listen together)** — rooms run on the desktop jam server; the web Jam
  page explains this instead of dead buttons that fail silently.
- **LAN companion** — the pairing server is a desktop feature.

## Content

- **Podcasts** — the catalog needs the desktop extractor; the page shows an
  empty state on the web.
- **Lyric translation & romanization** — no keyless, CORS-enabled translation
  service ships with the web build; the settings stay but return no results.
- **Lyrics provider choice** — lyrics always resolve via LRCLIB (line-synced,
  word-synced when the source has enhanced LRC timings).

## Browser storage

- Downloads are stored as blobs in IndexedDB (subject to browser quota and
  the cache-size setting). They are real offline copies within that quota.
- Local folder watching needs the desktop runtime; the picker honestly
  reports this on the web.
- Everything lives per-browser — no account sync between devices. Use
  Settings → Backup to export/restore your library as JSON.

## Updates

- The web app ships with each deployment; there is no in-app updater dialog
  (the About page reflects this and links the repository instead).
