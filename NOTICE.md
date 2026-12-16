# AELOKIA Web — Legal notice & third-party licenses

AELOKIA Web is an independent browser application by Developer Pathan (ARK).

## Upstream attribution

The user interface and frontend architecture of this project derive from the
open LastWave Desktop project (https://github.com/Clash-Projects/LastWave-Desktop),
which was used strictly read-only as a source. The Rust/Tauri backend was not
used; the browser backend in `webshim/` is original code implementing the same
command surface with Web Audio, IndexedDB, localStorage, the Audius API and
LRCLIB. All branding is AELOKIA's own.

## Bundled third-party notices

See `public/licenses/` for the licenses of bundled third-party assets:

- `am-lyrics.txt` — @uimaxbai/am-lyrics (lyrics parsing reference)
- `fluent-ui.txt` — Fluent UI design assets

## Services

- Audius public API (https://docs.audius.org) — music streaming and discovery.
- LRCLIB (https://lrclib.net) — synced lyrics.
- AutoEq (https://github.com/jaakkopasanen/AutoEq) — headphone correction
  profiles, fetched live from the project's public results index.
