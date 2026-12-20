#!/usr/bin/env node
// LOAD / DoS: do the protection mechanisms (rate limiter, body limit) kick in, and does the platform stay
// stable under parallel load? A ❌ = missing protection or instability.
//
//   L1 Parallel load smoke : many concurrent reads → no server errors, server stays awake.
//   L2 Body limit          : >1mb body → 413 (cleanly rejected, no 500/OOM/crash).
//   L3 Hook flood          : >60 webhooks/min → 429 (flood protection kicks in).
//   L4 Login brute force   : >10 logins/min → 429 (brute-force protection kicks in) — as the LAST one (locks login).
//
//   node load.mjs
const APPS = process.env.APPS_URL ?? 'http://localhost:8081';

let pass = 0;
let fail = 0;
function check(name, ok, detail) {
  console.log(`${ok ? '✅' : '❌'} ${name}${detail ? ` (${detail})` : ''}`);
  ok ? pass++ : fail++;
}
const code = (p, opts) => fetch(`${APPS}${p}`, opts).then((r) => r.status).catch(() => 0);

async function main() {
  const admin = (await (await fetch(`${APPS}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: process.env.DEV_LOGIN_PASSWORD, provider: 'local' }) })).json()).token;
  const H = { Authorization: `Bearer ${admin}`, 'Content-Type': 'application/json' };

  console.log('── Last / DoS · Schutzmechanismen + Stabilität ──\n');

  // L1 — Parallel load smoke (under the resolve limit of 120/min)
  const N = 60;
  const t0 = Date.now();
  const codes = await Promise.all(Array.from({ length: N }, () => code('/api/apps', { headers: H })));
  const ms = Date.now() - t0;
  const s5xx = codes.filter((c) => c >= 500).length;
  const ok200 = codes.filter((c) => c === 200).length;
  const alive = (await code('/api/health')) === 200;
  check(`L1 ${N} parallele Reads: keine Server-Fehler (5xx)`, s5xx === 0, `5xx ${s5xx}, 200er ${ok200}, ${ms} ms`);
  check('L1 Server nach Last weiter erreichbar', alive);

  // L2 — Body limit: >1mb body cleanly rejected
  const huge = JSON.stringify({ blob: 'x'.repeat(2_000_000) });
  const big = await fetch(`${APPS}/api/apps/1/records/x`, { method: 'POST', headers: H, body: huge });
  check('L2 >1mb-Body → 413 (kein 500/OOM)', big.status === 413, `status ${big.status}`);

  // L3 — Hook flood: >60/min → 429
  const hookCodes = [];
  for (let i = 0; i < 70; i++) hookCodes.push(await code(`/api/hooks/flood_${i}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }));
  const h429 = hookCodes.filter((c) => c === 429).length;
  check('L3 Hook-Flood (>60/min) → 429 greift', h429 > 0, `429: ${h429}/70`);

  // L4 — Login brute force: >10/min → 429 (last — locks login for the current minute)
  const authCodes = [];
  for (let i = 0; i < 18; i++) authCodes.push(await code('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'angreifer', password: 'falsch' }) }));
  const a429 = authCodes.filter((c) => c === 429).length;
  check('L4 Login-Bruteforce (>10/min) → 429 greift', a429 > 0, `429: ${a429}/18`);

  console.log(`\n── Last/DoS: ${pass} bestanden, ${fail} fehlgeschlagen ──`);
  process.exit(fail === 0 ? 0 : 1);
}
main().catch((e) => { console.error(e); process.exit(1); });
