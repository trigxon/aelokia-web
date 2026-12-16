# Providers

## Audius — music streaming & discovery (free, keyless, CORS-enabled)

- Docs: https://docs.audius.org/api
- Hosts used (with automatic failover):
  - https://discoveryprovider.audius.co
  - https://audius-discovery-1.altego.net
- Endpoints:
  - `GET /v1/tracks/trending`, `/v1/tracks/trending/underground` — home shelves
  - `GET /v1/tracks/search`, `/v1/users/search`, `/v1/playlists/search` — search
  - `GET /v1/users/{id}/tracks`, `/v1/users/{id}/playlists` — artist pages
  - `GET /v1/playlists/{id}` — albums & playlist detail
  - `GET /v1/tracks/{id}/stream` — playback (302 → CDN, CORS `*`)
- Rate expectations: public and generous; the client caches responses for
  4 minutes and dedupes in-flight requests.

## LRCLIB — synced lyrics (free, CORS-enabled)

- Docs: https://lrclib.net/docs
- Endpoints:
  - `GET /api/get?track_name=&artist_name=&album_name=&duration=` — exact match
  - `GET /api/search?q=` — fuzzy fallback with local scoring
- Enhanced LRC word timings (`<mm:ss.xx>` groups) map to karaoke syllables.

## AutoEq — headphone correction (public dataset)

- Source: https://github.com/jaakkopasanen/AutoEq
- `results/INDEX.md` is parsed live for search; `ParametricEQ.txt` files are
  downloaded per selection. Only index paths are fetched (desktop parity).
