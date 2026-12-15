# AELOKIA Web — Deployment

## Vercel (recommended, zero-config)

The project uses `@sveltejs/adapter-vercel`, so Vercel auto-detects everything.

### Option A — Dashboard (2 minutes)

1. Push this repository to GitHub.
2. In Vercel: **Add New → Project → Import** the repository.
3. Name the project **`aelokia`** → production URL **https://aelokia.vercel.app**
4. Leave all build settings at their defaults — the SvelteKit preset runs
   `npm install` + `npm run build` and reads `.vercel/output` (Build Output API v3).
5. Click Deploy.

The generated `.vercel/output/config.json` includes:

- immutable caching for `/_app/immutable/*`
- explicit route mappings for every page (deep links like `/artist/<handle>`
  and `/track/<id>` resolve correctly)
- a catch-all fallback

### Option B — CLI

```bash
npm i -g vercel
vercel          # preview deployment
vercel --prod   # production deployment
```

### Environment variables

None are required. Optional overrides (`PUBLIC_APP_NAME`,
`PUBLIC_AUDIUS_HOST`, `PUBLIC_LYRICS_PROVIDER`) are documented in
[`.env.example`](../.env.example).

## Other hosts

Any static host can serve the app by swapping the adapter:

```js
// svelte.config.js
import adapter from '@sveltejs/adapter-static';

const config = {
  kit: {
    adapter: adapter({ fallback: 'index.html' }),
    // SPA mode: ssr = false is already set in src/routes/+layout.ts
  }
};
```

Then `npm run build` and serve `build/` with an SPA fallback rewrite, e.g.
Netlify `_redirects`: `/* /index.html 200`.

## Verification checklist after deploying

1. `https://<url>/` loads Home with trending tracks.
2. Playing a track advances the seek bar; lock-screen/mmedia-key controls work.
3. A well-known track shows synced lyrics in Now Playing (e.g. *Faded*).
4. Refreshing a deep link (e.g. `/genre/Electronic`) serves the app (no 404).
5. Installing the PWA works (manifest icons, offline shell).
