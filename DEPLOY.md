# Operating AELOKIA Web

The AELOKIA Web app is live at **https://aelokia.vercel.app**.

| Item | Value |
|---|---|
| Vercel project | `aelokia` (team ARK / `calis-preneur`) |
| Linked repository | `trigxon/aelokia-web` (production branch `main`) |
| Production URL | https://aelokia.vercel.app |
| Deployments | automatic on every push to `main` |

## Admin console

**https://aelokia.vercel.app/admin** — supervise announcements, maintenance
mode, feature flags, telemetry and the published remote configuration.

- Sign in with the administrator password. The password's PBKDF2 hash lives in
  `admin/credentials.json` (created via first-run setup or the bootstrap
  script); it is never stored in plaintext anywhere.
- Change the password: set `ADMIN_PASSWORD` in the Vercel project
  (Settings → Environment Variables) — it overrides the repo hash — or delete
  `admin/credentials.json` and run first-run setup again in the console.
- **Cloud Sync** connects a GitHub token (fine-grained, Contents: read &
  write, this repo only). The token stays in the admin's browser and is used
  to publish `admin/config.json` and `admin/audit-log.json` directly from the
  console.
- Telemetry is anonymous (random visitor id + event type only), honors
  Do-Not-Track, is rate-limited and can be opted out of locally.

### Remote configuration flow

`admin/config.json` (repo) → `GET /api/config` (serverless, GitHub Contents
API with a 60 s cache; CDN fallbacks) → clients poll every 60 s. Publishing
from the console reaches visitors within a minute or two.

## Local development

```bash
npm ci
npm run dev      # vite dev server
npm run build    # outputs dist/
npx tsx scripts/api-test.ts   # unit-test the serverless functions
```

The `api/` directory contains the serverless functions (admin login/session,
telemetry, config) deployed automatically with the project.

## Legal

GPL-3.0 (see `LICENSE` and `NOTICE.md`). All user-facing branding is AELOKIA.
