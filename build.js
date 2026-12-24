#!/usr/bin/env node
/* Aelokia — build step.
 * The Vercel project is configured with the Vite preset (output: dist/),
 * so the build copies the static app into dist/. Serverless functions
 * live in /api at the repo root (auto-detected by Vercel).
 */
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const DIST = path.join(ROOT, 'dist');
const FILES = ['index.html', 'style.css', 'app.js', 'manifest.webmanifest'];
const DIRS = ['assets'];

fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(DIST, { recursive: true });

for (const f of FILES) {
  fs.copyFileSync(path.join(ROOT, f), path.join(DIST, f));
}
for (const d of DIRS) {
  fs.cpSync(path.join(ROOT, d), path.join(DIST, d), { recursive: true });
}

const entries = fs.readdirSync(DIST);
console.log('Aelokia build -> dist/', entries.join(', '));
