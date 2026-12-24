# AELOKIA Web — Legal notice & third-party licenses

AELOKIA Web is an independent browser application by Developer Pathan (ARK).

## Open-source license

This project is licensed under the **GNU General Public License v3.0** — see
`LICENSE`. The UI/frontend architecture derives from an open GPL-3.0 desktop
music client project (https://github.com/Clash-Projects/LastWave-Desktop); that
upstream was used strictly read-only and never modified. The browser backend in `webshim/` is original code implementing the
same command surface with Web Audio, IndexedDB, localStorage, the Audius API
and LRCLIB. All branding is AELOKIA's own.

**Modification notice (GPL §5a):** 2026-12-21 — synced the frontend to the
upstream desktop client's current release, ported its swipe-navigation module
(`src/ui/app_shell/swipeNavigation.ts`, ported verbatim), and reworked the
player engine (gapless handoff, stall recovery, deterministic shuffle
preloads) and the search ranking (typo-tolerant top result, popularity- and
canonical-version-aware scoring). This fork remains GPL-3.0 with the upstream
notice preserved here.

## Bundled third-party notices

See `public/licenses/` for the licenses of bundled third-party assets:

- `am-lyrics.txt` — @uimaxbai/am-lyrics (lyrics parsing reference)
- `fluent-ui.txt` — Fluent UI design assets

## Services

- Audius public API (https://docs.audius.org) — music streaming and discovery.
- LRCLIB (https://lrclib.net) — synced lyrics.
- AutoEq (https://github.com/jaakkopasanen/AutoEq) — headphone correction
  profiles, fetched live from the project's public results index.

**Modification notice (GPL §5a):** 2026-12-24 — ported the YouTube/InnerTube
music engine (search, autocomplete, browse) and the lagless playback method
(client-raced stream resolution with a BotGuard po_token mint, per-URL range
probing, candidate ladders, range-chunked media proxy, mid-song recovery with
cross-catalog re-release) from the open-source Android client
https://github.com/Clash-Projects/LastWave-Native (read-only reference, never
modified) into the original serverless functions `api/yt.ts`,
`api/yt-audio.ts` and the `webshim/` browser backend. bgutils-js (MIT,
https://github.com/LuanRT/BgUtils) powers the BotGuard attestation. This fork
remains GPL-3.0 with the upstream notices preserved.
