# AELOKIA Web — Feature Reference

## Player

- Stream full tracks from Audius (up to 320 kbps MP3)
- Play / pause / next / previous, seek with buffered indicator
- Queue panel: drag to reorder (desktop), move up/down menu (works on touch), remove, clear-keeping-current
- Shuffle (non-destructive — original order restored when turned off)
- Repeat: off → all → one
- Crossfade 0–12 s between consecutive tracks (dual-element Web Audio fade)
- Sleep timer: 15 / 30 / 45 / 60 minutes or end of current track, with a gentle fade-out
- Skip silence (RMS-gated 8× fast-forward through quiet passages, pitch preserved)
- Tempo 0.5×–2× with optional pitch preservation
- Session restore: the queue, position, shuffle and repeat survive reloads
- Media Session API integration (lock screen artwork, hardware media keys, seek)
- Keyboard shortcuts (see README)

## Sound engine (Web Audio)

- 15-band parametric EQ: ISO 2/3-octave centers 25 Hz → 16 kHz, Q ≈ 1.41, ±12 dB
- Preamp −12 … +12 dB
- 14 presets: Flat, Bass Boost, Deep Bass, Treble Boost, Vocal, Rock, Pop, Jazz,
  Classical, Electronic, Hip-Hop, Acoustic, Late Night, Loudness — plus Custom
  (auto-detected when the curve matches a preset)
- Loudness balancing (DynamicsCompressor, honest identity curve when off)
- Live spectrum visualizer in Now Playing

## Lyrics

- LRCLIB integration (same provider philosophy as the desktop app)
- Millisecond-synced karaoke highlighting, tap any line to seek
- Auto-scroll that politely pauses when you scroll manually
- Plain (unsynced) lyrics fallback
- Fuzzy matching (title/artist/duration scoring) so covers find their lyrics
- Honest "No lyrics found" empty state for tracks absent from the database
- IndexedDB lyric cache, clearable from Settings

## Discovery

- Home: greeting, Jump back in (from history), Trending this week, Fresh
  underground, genre rows (Electronic, Hip-Hop/Rap, Rock, Pop, Ambient)
- Explore: all 27 genres with colored tiles + underground picks
- Genre pages with time filters (week / month / year / all-time) + underground
- Search: debounced, tabbed (All / Tracks / Artists / Playlists), recent
  searches, deep-linkable via `?q=`
- Artist pages: hero, verified badge, stats, top tracks, follow, bio, social links
- Track pages: stats, genre/mood, remix info, BPM, related tracks
- Audius playlist pages with full track lists

## Library (all local, exportable)

- Liked songs with like buttons everywhere (rows, tiles, now playing, dock)
- Local playlists: create from any track menu, rename, delete, add via in-app
  search, drag to reorder, remove, export/import JSON
- Play history (recently played, time labels, clearable)
- Followed artists
- Full library export / import (JSON backup)

## Interface

- Themes: Dark (default), Pure Black (AMOLED), Light
- Six accent presets + custom color picker, applied live
- Reduce-motion toggle (plus OS preference respected)
- Responsive: sidebar layout ≥768 px, bottom tab bar + mini player on mobile
- Full-screen Now Playing: artwork, transport, volume, tempo, sleep timer,
  tabs for Lyrics / Up next / Visualizer
- Floating queue panel from the dock
- Toasts for actions and errors
- PWA: installable, offline app shell, cached artwork (LRU-capped),
  immutable asset caching

## Deliberate scope decisions (honest limitations)

- **No accounts / cloud sync** — privacy by architecture; the library lives on
  the device and moves via export/import.
- **No YouTube Music streaming** — the desktop app's stream extraction
  (signature deciphering, PO tokens) is a native-process technique that is
  neither feasible nor appropriate in a browser. AELOKIA Web streams from
  Audius, a fully legal, artist-published catalog with an open API.
- **Lyrics coverage** follows the LRCLIB database; unknown tracks show a clear
  empty state instead of wrong lyrics.
- **EQ/visualizer/skip-silence** require a running AudioContext; in
  environments that permanently block it they degrade while playback continues.
