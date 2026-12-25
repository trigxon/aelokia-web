#!/usr/bin/env node
/**
 * AELOKIA brand asset generator.
 *
 * The neon-purple emblem icon set is stored as base64 text sources under
 * `scripts/brand/` (binary PNGs don't play well with every git transport, so
 * the repo keeps only text). This script decodes them into the exact runtime
 * paths `vite` copies into the build — it runs automatically before every
 * `dev` and `build` (see package.json), so every deploy serves fresh icons.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(root, 'scripts', 'brand');

const ASSETS = [
  { b64: 'favicon-16.png.b64', out: 'public/favicon-16.png' },
  { b64: 'favicon-32.png.b64', out: 'public/favicon-32.png' },
  { b64: 'favicon.ico.b64', out: 'public/favicon.ico' },
  { b64: 'icon-192.png.b64', out: 'public/icon-192.png' },
  { b64: 'icon-512.png.b64', out: 'public/icon-512.png' },
  { b64: 'maskable-icon-512.png.b64', out: 'public/maskable-icon-512.png' },
  { b64: 'apple-touch-icon.png.b64', out: 'public/apple-touch-icon.png' },
  { b64: 'logo-mark.png.b64', out: 'public/logo-mark.png' },
];

let wrote = 0;
for (const { b64, out } of ASSETS) {
  const dest = join(root, out);
  const data = Buffer.from(readFileSync(join(SRC, b64), 'utf8').trim(), 'base64');
  if (data.length < 100) throw new Error(`brand source ${b64} decoded empty`);
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, data);
  wrote += 1;
}
console.log(`[brand] generated ${wrote} icon(s) into public/`);
