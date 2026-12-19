/** Local test of the AELOKIA admin API surface (classic req/res signature). */
import telemetry from '../api/telemetry.ts';
import session from '../api/admin/session.ts';
import login from '../api/admin/login.ts';
import { signToken } from '../api/admin/login.ts';

let failures = 0;
function check(name: string, ok: boolean) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`);
  if (!ok) failures++;
}

// Minimal fake response object
function fakeRes(capture: { status: number; body: any }) {
  return {
    status(code: number) {
      capture.status = code;
      return this;
    },
    setHeader() {
      return this;
    },
    json(data: unknown) {
      capture.body = data;
    },
  };
}

// 1. telemetry beacon
let cap: { status: number; body: any } = { status: 0, body: null };
await telemetry(
  {
    method: 'POST',
    headers: { 'x-forwarded-for': '1.2.3.4' },
    body: {
      v: 1,
      visitor: 'v1',
      events: [
        { type: 'app_open' },
        { type: 'pageview' },
        { type: 'play', track: 'Neon Skies', artist: 'Wave Runner' },
        { type: 'search', query: 'neon' },
        { type: 'bad-type' },
      ],
    },
  } as any,
  fakeRes(cap) as any
);
check('telemetry accepts beacon', cap.status === 200 && cap.body.ok === true && cap.body.accepted === 5);

// 2. unauthorized snapshot
cap = { status: 0, body: null };
await telemetry({ method: 'GET', headers: {} } as any, fakeRes(cap) as any);
check('telemetry snapshot requires admin token', cap.status === 401);

// 3. authorized snapshot aggregates
const token = await signToken({ role: 'admin' });
cap = { status: 0, body: null };
await telemetry({ method: 'GET', headers: { authorization: `Bearer ${token}` } } as any, fakeRes(cap) as any);
check(
  'snapshot aggregates counts',
  cap.status === 200 &&
    cap.body.counters.play === 1 &&
    cap.body.counters.search === 1 &&
    cap.body.counters.appOpen === 1 &&
    cap.body.counters.pageview === 1 &&
    cap.body.topTracks[0]?.track === 'Neon Skies' &&
    cap.body.topSearches[0]?.query === 'neon' &&
    cap.body.live === 1
);

// 4. session endpoint verifies minted token
cap = { status: 0, body: null };
await session({ method: 'POST', headers: {}, body: { token } } as any, fakeRes(cap) as any);
check('session endpoint verifies minted token', cap.status === 200 && cap.body.ok === true);

// 5. session rejects garbage
cap = { status: 0, body: null };
await session({ method: 'POST', headers: {}, body: { token: 'nope' } } as any, fakeRes(cap) as any);
check('session rejects garbage token', cap.status === 401);

// 6. login rejects malformed body (string body)
cap = { status: 0, body: null };
await login({ method: 'POST', headers: {}, body: 'not-an-object' } as any, fakeRes(cap) as any);
check('login rejects malformed body', cap.status === 400);

// 7. login with wrong password (against real repo credentials)
cap = { status: 0, body: null };
await login(
  { method: 'POST', headers: { 'x-forwarded-for': '5.6.7.8' }, body: { password: 'definitely-wrong-xyz' } } as any,
  fakeRes(cap) as any
);
check(
  'login rejects wrong password or reports setup',
  cap.status === 401 && (cap.body.error === 'invalid-credentials' || cap.body.error === 'setup-required')
);

// 8. login status probe
cap = { status: 0, body: null };
await login({ method: 'POST', headers: {}, body: { mode: 'status' } } as any, fakeRes(cap) as any);
check('status probe returns a mode', cap.status === 200 && ['setup', 'login', 'env'].includes(cap.body.mode));

console.log(failures === 0 ? '\nALL API TESTS PASSED' : `\n${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
