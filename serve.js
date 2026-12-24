#!/usr/bin/env node
/* ============================================================
   Aelokia — local dev server. Zero-dependency dev experience.
   Usage:  node serve.js   ->  http://localhost:3000
   Serves the static app and mounts the exact same api/*.js
   handlers Vercel runs (with res.status().json() shims).
   ============================================================ */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const ROOT = __dirname;
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

const handlers = {
  'search': require('./api/search.js'),
  'suggest': require('./api/suggest.js'),
  'streams': require('./api/streams.js'),
  'audio-proxy': require('./api/audio-proxy.js'),
};

function decorate(res) {
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (obj) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(obj));
    return res;
  };
  return res;
}

http.createServer(async (req, res) => {
  decorate(res);
  const u = new URL(req.url, 'http://localhost');
  const p = decodeURIComponent(u.pathname);

  if (p.startsWith('/api/')) {
    const name = p.slice(5).replace(/\.js$/, '');
    const handler = handlers[name];
    if (!handler) { res.status(404).json({ error: 'no such route' }); return; }
    req.query = Object.fromEntries(u.searchParams);
    try {
      await handler(req, res);
    } catch (e) {
      res.status(500).json({ error: 'internal', detail: String((e && e.message) || e) });
    }
    return;
  }

  const file = path.join(ROOT, p === '/' ? 'index.html' : p);
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.statusCode = 404;
    res.end('not found');
    return;
  }
  res.setHeader('Content-Type', MIME[path.extname(file)] || 'application/octet-stream');
  fs.createReadStream(file).pipe(res);
}).listen(process.env.PORT || 3000, () => console.log('Aelokia dev -> http://localhost:' + (process.env.PORT || 3000)));
