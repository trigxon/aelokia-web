# Deploying AELOKIA Web

The AELOKIA Web project is live at **https://aelokia.vercel.app**.

## Current deployment state

| Item | Value |
|---|---|
| Vercel project | `aelokia` (team ARK / `calis-preneur`) |
| Linked repository | `trigxon/aelokia-web` (production branch `main`) |
| Production URL | https://aelokia.vercel.app |
| Production deployment | `dpl_769BHMHtRn3zpE1wqs8H1mzUnRmi` (AELOKIA Web 1.0.0) |
| Latest build (EQ label polish) | `dpl_GYbGJ6FtQBEfHDwUnj1Mx3kgvFKe` — commit `58cd4e5` |

## Promoting the latest build to production (one click)

The Vercel integration available to the build agent can create deployments but
cannot promote them, and pushes do not yet auto-deploy (the Vercel GitHub App
is not installed for this repository). To make the newest build serve on
`aelokia.vercel.app`, either:

1. **Promote** — open
   [vercel.com/calis-preneur/aelokia/GYbGJ6FtQBEfHDwUnj1Mx3kgvFKe](https://vercel.com/calis-preneur/aelokia/GYbGJ6FtQBEfHDwUnj1Mx3kgvFKe)
   and click **Promote to Production**, or
2. **Enable auto-deploy** — install the Vercel GitHub App for
   `trigxon/aelokia-web` at
   [vercel.com/account/tokens](https://vercel.com/account) → Integrations, then
   push any commit to `main`; Vercel then builds production automatically.

## Manual deployment (alternative)

```bash
npm ci
npm run build      # outputs dist/
npx vercel --prod  # requires a Vercel CLI login with access to team ARK
```

The project is a Vite SPA — `vercel.json` already contains the SPA rewrite,
asset caching and service-worker headers, so no extra configuration is needed.
