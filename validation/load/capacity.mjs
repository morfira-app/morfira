#!/usr/bin/env node
// DEDICATED LOAD TEST (capacity, not just protection): dependency-free (no k6/AGPL), closed-loop.
//
//   Part A — throughput/saturation: rising concurrency against /api/health (uncapped; real
//            pg pool roundtrip SELECT 1) → RPS, p50/p95/p99/max, error rate. Shows where the stack
//            saturates (pool max:20) — and whether it degrades GRADUALLY (latency↑) instead of crashing.
//   Part B — realistic path latency: a concurrent burst of authenticated reads (/api/apps,
//            under the 120/min limit) → latency percentiles of the real read path (auth + query).
//
// PASS criterion = RESILIENCE (no 5xx under load, server stays awake) + sensible throughput.
// The absolute numbers depend on hardware and are REPORTED, not strictly checked.
//
//   node capacity.mjs
const APPS = process.env.APPS_URL ?? 'http://localhost:8081';

const pct = (sorted, p) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] : 0);
const f1 = (x) => x.toFixed(1);

let hardFail = 0;

async function phase(label, url, headers, concurrency, durationMs) {
  const lat = [];
  let ok = 0;
  let s5xx = 0;
  let rl = 0;
  let neterr = 0;
  const deadline = Date.now() + durationMs;
  async function worker() {
    while (Date.now() < deadline) {
      const t = performance.now();
      try {
        const r = await fetch(url, { headers });
        const dt = performance.now() - t;
        await r.text().catch(() => {});
        if (r.status === 200) { ok++; lat.push(dt); }
        else if (r.status === 429) rl++;
        else if (r.status >= 500) s5xx++;
        else lat.push(dt); // 4xx (e.g. 404) counts for latency, not as an error
      } catch { neterr++; }
    }
  }
  const t0 = Date.now();
  await Promise.all(Array.from({ length: concurrency }, worker));
  const secs = (Date.now() - t0) / 1000;
  lat.sort((a, b) => a - b);
  const rps = Math.round((ok + lat.length) / secs);
  console.log(
    `  c=${String(concurrency).padStart(3)} → ${String(rps).padStart(5)} RPS · p50 ${f1(pct(lat, 50)).padStart(6)}ms · p95 ${f1(pct(lat, 95)).padStart(6)}ms · p99 ${f1(pct(lat, 99)).padStart(7)}ms · max ${String(Math.round(lat.at(-1) ?? 0)).padStart(5)}ms · 5xx ${s5xx} · neterr ${neterr} · 429 ${rl}`
  );
  if (s5xx > 0 || neterr > 0) hardFail++;
  return { concurrency, rps, p99: pct(lat, 99), s5xx, neterr };
}

async function main() {
  const admin = (await (await fetch(`${APPS}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: process.env.DEV_LOGIN_PASSWORD, provider: 'local' }) })).json()).token;
  const H = { Authorization: `Bearer ${admin}` };

  console.log('── Dedizierter Lasttest · Kapazität ──\n');
  console.log('Teil A · Durchsatz/Sättigung gegen /api/health (ungedeckelt, pg-Pool SELECT 1):');
  const curve = [];
  for (const c of [25, 50, 100, 200]) curve.push(await phase('health', `${APPS}/api/health`, {}, c, 4000));

  console.log('\nTeil B · realistische Pfad-Latenz (/api/apps, authentifiziert, EIN Burst unter dem 120/min-Limit):');
  const N = 60;
  const bl = [];
  let bRl = 0;
  let bErr = 0;
  await Promise.all(
    Array.from({ length: N }, async () => {
      const t = performance.now();
      try {
        const r = await fetch(`${APPS}/api/apps`, { headers: H });
        await r.text().catch(() => {});
        if (r.status === 200) bl.push(performance.now() - t);
        else if (r.status === 429) bRl++;
        else bErr++;
      } catch { bErr++; }
    })
  );
  bl.sort((a, b) => a - b);
  console.log(`  ${N} parallel → p50 ${f1(pct(bl, 50))}ms · p95 ${f1(pct(bl, 95))}ms · p99 ${f1(pct(bl, 99))}ms · max ${Math.round(bl.at(-1) ?? 0)}ms · ok ${bl.length}/${N} · 429 ${bRl} · err ${bErr}`);
  if (bErr > 0) hardFail++;

  // Evaluation
  const peak = curve.reduce((a, b) => (b.rps > a.rps ? b : a), curve[0]);
  const cleanUnderLoad = curve.every((p) => p.s5xx === 0 && p.neterr === 0);
  console.log('\n── Bewertung ──');
  console.log(`Spitzendurchsatz (health): ~${peak.rps} RPS bei c=${peak.concurrency} (p99 ${f1(peak.p99)}ms)`);
  console.log(`${cleanUnderLoad ? '✅' : '❌'} Resilienz: keine 5xx/Netzfehler über alle Laststufen (graduelle Degradation, kein Crash)`);
  console.log(`${peak.rps >= 100 ? '✅' : '❌'} Durchsatz plausibel (>100 RPS Spitze)`);
  const ok = cleanUnderLoad && peak.rps >= 100 && hardFail === 0;
  console.log(`\n── Lasttest: ${ok ? 'BESTANDEN' : 'BEFUND'} ──`);
  process.exit(ok ? 0 : 1);
}
main().catch((e) => { console.error(e); process.exit(1); });
