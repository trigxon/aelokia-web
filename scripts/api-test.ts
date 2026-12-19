/** Local test of the AELOKIA admin API surface (runs on Node 24 web APIs). */
import { signToken, verifyToken, pbkdf2Hash, verifyPassword, rateLimit } from '../api/_lib.ts';
import handler from '../api/telemetry.ts';

let failures = 0;
function check(name: string, ok: boolean) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`);
  if (!ok) failures++;
}

// 1. token round-trip
const token = await signToken({ role: 'admin' });
const payload = await verifyToken(token);
check('sign/verify token round-trip', payload?.role === 'admin' && typeof payload.exp === 'number');
check('verify rejects tampered token', (await verifyToken(token.slice(0, -3) + 'aaa')) === null);
check('verify rejects garbage', (await verifyToken('nope')) === null);

// 2. password hash round-trip (client must equal server format)
const hash = await pbkdf2Hash('correct horse battery');
const cred = { hash, createdAt: new Date().toISOString() };
check('pbkdf2 hash verifies correct password', await verifyPassword('correct horse battery', cred));
check('pbkdf2 hash rejects wrong password', !(await verifyPassword('wrong password', cred)));

// 3. rate limiter
let allowed = 0;
for (let i = 0; i < 12; i++) if (rateLimit('t', 10, 60_000)) allowed++;
check('rate limiter caps at limit', allowed === 10);

// 4. telemetry handler: beacon + snapshot
const beacon = new Request('http://x/api/telemetry', {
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
});
const res1 = await handler(beacon);
const data1 = await res1.json();
check('telemetry accepts beacon', res1.status === 200 && data1.ok === true && data1.accepted === 5);

// unauthorized snapshot
const res2 = await handler(new Request('http://x/api/telemetry'));
check('telemetry snapshot requires admin token', res2.status === 401);

// authorized snapshot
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

// CORS preflight
const res4 = await handler(new Request('http://x/api/telemetry', { method: 'OPTIONS' }));
check('CORS preflight 204', res4.status === 204);

console.log(failures === 0 ? '\nALL API TESTS PASSED' : `\n${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
