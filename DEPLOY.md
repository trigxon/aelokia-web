# Deploying AELOKIA Web to aelokia.vercel.app

The app is a static Vite build — it deploys to Vercel in one step. Two ways:

## Option A — Claim the live temporary deployment (fastest, ~1 minute)

1. Open this URL in a browser where you are logged in to Vercel:

   https://vercel.com/claim-deployment?code=91d00802-a10f-4a22-a8ba-d23e91fdf2a4

2. Vercel asks for a project name — enter **aelokia**.
3. Done. The app now permanently serves at **https://aelokia.vercel.app**.

> Temporary deployments expire ~60 minutes after creation, so claim it soon.
> If the code expired, use Option B (it takes only a minute longer).

## Option B — Import the GitHub repo (permanent + auto-deploys)

1. Go to https://vercel.com/new
2. Import **trigxon/aelokia-web** (https://github.com/trigxon/aelokia-web).
3. Vercel auto-detects **Vite** — keep the defaults:
   - Build Command: `vite build`
   - Output Directory: `dist`
4. Set the **Project Name** to **aelokia** (this is what makes the URL
   `aelokia.vercel.app`).
5. Click **Deploy**.
6. Every future `git push` to `main` now redeploys automatically.

## Option C — Vercel CLI (if you prefer the terminal)

```bash
npm i -g vercel
cd Aelokia-Web
vercel login
vercel --prod          # name the project "aelokia" when asked
```

## Local development

```bash
cd Aelokia-Web
npm install
npm run dev             # http://localhost:5173
npm run build           # production build → dist/
```

No environment variables are required — the app is fully client-side and uses
only public APIs (Audius, LRCLIB, AutoEq).
