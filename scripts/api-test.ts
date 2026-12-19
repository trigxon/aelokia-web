/** Local test of the AELOKIA admin API surface (runs on Node 24 web APIs). */
import handler from '../api/telemetry.ts';

let failures = 0;
function check(name: string, ok: boolean) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`);
  if (!ok) failures++;
}

// Login round-trip against a fixed hash: build a token via login endpoint logic
// is covered by the session endpoint; here we exercise telemetry + a token minted
// by the login handler itself with a stub password check (repo fetch fails offline).

// Mint a valid token through the login endpoint is not possible offline (repo
// fetch), so exercise verifyToken through the session endpoint with a token we
// create by calling login with ADMIN_PASSWORD unset → setup mode. Instead, test
// the session endpoint's rejection paths and telemetry with a token signed with
// the same constant secret.
const te = new TextEncoder();
async function hmacKey() {
  return crypto.subtle.importKey('raw', te.encode('aelokia-admin-session-v1-8f4d2c91b7e35a6d'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}
function b64url(buf: ArrayBuffer | Uint8Array) {
  const b = new Uint8Array(buf as ArrayBuffer);
  let s = '';
  for (const c of b) s += String.fromCharCode(c);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
const body = { role: 'admin', exp: Date.now() + 3600_000 };
const data = b64url(te.encode(JSON.stringify(body)));
const sig = b64url(await crypto.subtle.sign('HMAC', await hmacKey(), te.encode(data)));
const token = `${data}.${sig}`;

// 1. token verifies via session endpoint
const sess = new Request('http://x/api/admin/session', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ token }),
});
const sessHandler = (await import('../api/admin/session.ts')).default;
const resS = await sessHandler(sess);
check('session endpoint verifies minted token', resS.status === 200 && (await resS.json()).ok === true);

// 2. session rejects garbage
const resG = await sessHandler(new Request('http://x/api/admin/session', { method: 'POST', body: '{"token":"nope"}', headers: { 'Content-Type': 'application/json' } }));
check('session rejects garbage token', resG.status === 401);

// 3. telemetry beacon
const res1 = await handler(
  new Request('http://x/api/telemetry', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      v: 1,
      visitor: 'v1',
      events: [
        { type: 'app_open' },
        { type: 'pageview' },
        { type: 'play', track: 'Neon Skies', artist: 'Wave Runner' },
        { type: 'search', query: 'neon' },
        { type: 'bad-type' },
      ],
    }),
  })
);
const data1 = await res1.json();
check('telemetry accepts beacon', res1.status === 200 && data1.ok === true && data1.accepted === 5);

// 4. unauthorized snapshot
const res2 = await handler(new Request('http://x/api/telemetry'));
check('telemetry snapshot requires admin token', res2.status === 401);

// 5. authorized snapshot aggregates
const res3 = await handler(new Request('http://x/api/telemetry', { headers: { Authorization: `Bearer ${token}` } }));
const snap = await res3.json();
check(
  'snapshot aggregates counts',
  res3.status === 200 &&
    snap.counters.play === 1 &&
    snap.counters.search === 1 &&
    snap.counters.appOpen === 1 &&
    snap.counters.pageview === 1 &&
    snap.topTracks[0]?.track === 'Neon Skies' &&
    snap.topSearches[0]?.query === 'neon' &&
    snap.live === 1
);

// 6. login endpoint: bad body → 400; status probe works (network-dependent, accept both)
const loginHandler = (await import('../api/admin/login.ts')).default;
const resB = await loginHandler(new Request('http://x/api/admin/login', { method: 'POST', body: 'not-json', headers: { 'Content-Type': 'application/json' } }));
check('login rejects malformed body', resB.status === 400);

// 7. login with wrong password against real repo creds
const resW = await loginHandler(
  new Request('http://x/api/admin/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'definitely-wrong-xyz' }),
  })
);
const wj = await resW.json();
check('login rejects wrong password (401) or reports setup', resW.status === 401 && (wj.error === 'invalid-credentials' || wj.error === 'setup-required'));

console.log(failures === 0 ? '\nALL API TESTS PASSED' : `\n${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
