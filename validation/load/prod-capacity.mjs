#!/usr/bin/env node
// PRODUCTION-LIKE LOAD TEST (dependency-free, no k6/AGPL). Runs INSIDE the network (shared netns of the
// apps-backend) and hits backend:3001 DIRECTLY — so it bypasses nginx and can set a different
// client IP per request (X-Forwarded-For from a pool) ⇒ real MULTI-CLIENT load instead of the per-client
// capped single client. Realistic hot-path MIX over 30k seeded records, SUSTAINED LOAD, SLA.
//
//   TOKEN=<jwt> APP_ID=<id> CONC=120 DUR_MS=60000 node prod-capacity.mjs
const BASE = process.env.TARGET ?? 'http://localhost:3001';
const TOKEN = process.env.TOKEN;
const APP = process.env.APP_ID;
const CONC = Number(process.env.CONC ?? 120);
const DUR = Number(process.env.DUR_MS ?? 60000);
const NIPS = 5000; // distributed virtual clients → every IP stays under its rate limit

const ipPool = Array.from({ length: NIPS }, () => `10.${(Math.random() * 255) | 0}.${(Math.random() * 255) | 0}.${1 + ((Math.random() * 254) | 0)}`);
const rnd = (a) => a[(Math.random() * a.length) | 0];
const pct = (s, p) => (s.length ? s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] : 0);
const f1 = (x) => x.toFixed(1);

// Weighted hot-path mix (read-dominated, with some write load — like real usage)
const SEARCH_TERMS = ['Berlin', 'Hamburg', 'aktiv', 'Kunde', 'interessent', 'München'];
const mix = [
  { name: 'resolve', w: 40, m: 'GET', u: () => `/api/apps/${APP}/pages/liste` },
  { name: 'search', w: 25, m: 'GET', u: () => `/api/apps/${APP}/search?q=${rnd(SEARCH_TERMS)}` },
  { name: 'nav', w: 15, m: 'GET', u: () => `/api/apps/${APP}/nav` },
  { name: 'bootstrap', w: 10, m: 'GET', u: () => `/api/bootstrap?appId=${APP}` },
  { name: 'write', w: 10, m: 'POST', u: () => `/api/apps/${APP}/records/kunden`, body: () => JSON.stringify({ data: { name: 'Last ' + Math.random().toString(36).slice(2), stadt: rnd(SEARCH_TERMS), umsatz: 1, status: 'aktiv' } }) },
];
const wsum = mix.reduce((a, b) => a + b.w, 0);
const pickPath = () => {
  let r = Math.random() * wsum;
  for (const p of mix) if ((r -= p.w) < 0) return p;
  return mix[0];
};

const stats = Object.fromEntries(mix.map((p) => [p.name, { lat: [], ok: 0, s5xx: 0, c4xx: 0, rl: 0, neterr: 0 }]));
let firstHalfErr = 0;
let lastHalfErr = 0;
const halfTime = Date.now() + DUR / 2;

async function worker(deadline) {
  while (Date.now() < deadline) {
    const p = pickPath();
    const st = stats[p.name];
    const headers = { Authorization: `Bearer ${TOKEN}`, 'X-Forwarded-For': rnd(ipPool) };
    const opts = { method: p.m, headers };
    if (p.body) { headers['Content-Type'] = 'application/json'; opts.body = p.body(); }
    const t = performance.now();
    try {
      const r = await fetch(`${BASE}${p.u()}`, opts);
      const dt = performance.now() - t;
      await r.text().catch(() => {});
      if (r.status === 429) st.rl++;
      else if (r.status >= 500) { st.s5xx++; (Date.now() < halfTime ? (firstHalfErr++) : (lastHalfErr++)); }
      else if (r.status >= 400) { st.c4xx++; st.lat.push(dt); }
      else { st.ok++; st.lat.push(dt); }
    } catch { st.neterr++; (Date.now() < halfTime ? (firstHalfErr++) : (lastHalfErr++)); }
  }
}

async function main() {
  if (!TOKEN || !APP) { console.error('TOKEN und APP_ID nötig'); process.exit(2); }
  console.log(`── Produktionsnaher Lasttest · ${CONC} Worker · ${DUR / 1000}s · Mix über 30k Records · ${NIPS} virtuelle Clients ──\n`);
  const t0 = Date.now();
  await Promise.all(Array.from({ length: CONC }, () => worker(t0 + DUR)));
  const secs = (Date.now() - t0) / 1000;

  let totReq = 0;
  let totOk = 0;
  let tot5xx = 0;
  let totNet = 0;
  let totRl = 0;
  console.log('Pfad        Anteil      RPS     p50      p95      p99      max     5xx  neterr   429');
  for (const p of mix) {
    const s = stats[p.name];
    s.lat.sort((a, b) => a - b);
    const n = s.ok + s.c4xx;
    const req = n + s.s5xx + s.neterr + s.rl;
    totReq += req; totOk += n; tot5xx += s.s5xx; totNet += s.neterr; totRl += s.rl;
    console.log(
      `${p.name.padEnd(10)} ${String(p.w + '%').padStart(5)} ${String(Math.round(n / secs)).padStart(8)} ${f1(pct(s.lat, 50)).padStart(7)}ms ${f1(pct(s.lat, 95)).padStart(6)}ms ${f1(pct(s.lat, 99)).padStart(6)}ms ${String(Math.round(s.lat.at(-1) ?? 0)).padStart(6)}ms ${String(s.s5xx).padStart(5)} ${String(s.neterr).padStart(6)} ${String(s.rl).padStart(6)}`
    );
  }
  const rps = Math.round(totOk / secs);
  const errRate = totReq ? (100 * (tot5xx + totNet)) / totReq : 0;
  console.log(`\nGesamt: ${rps} RPS (erfolgreich) · ${totReq} Requests · Fehlerrate ${f1(errRate)}% (5xx ${tot5xx}, neterr ${totNet}) · 429 ${totRl}`);
  console.log(`Stabilität: Fehler erste Hälfte ${firstHalfErr} · zweite Hälfte ${lastHalfErr} (Drift?)`);

  // SLA evaluation (fit for dev hardware, checks resilience + plausible latency)
  const resolveP99 = pct(stats.resolve.lat, 99);
  const searchP99 = pct(stats.search.lat, 99);
  console.log('\n── SLA-Bewertung ──');
  // Pass criteria = RESILIENCE + latency limits + stability. The ABSOLUTE throughput is not meaningful on a
  // shared single host (generator + backend + DB + nginx on the same cores)
  // and is checked only as a sanity check (system not blocked) + reported as context.
  const c1 = errRate < 0.5;
  const c2 = resolveP99 < 1500;
  const c3 = searchP99 < 2000;
  const c4 = rps >= 50; // Sanity: processes real load, not deadlocked/stalled
  const c5 = lastHalfErr <= firstHalfErr + 2; // no escalating degradation/leak
  console.log(`${c1 ? '✅' : '❌'} Fehlerrate < 0,5% (${f1(errRate)}%)`);
  console.log(`${c2 ? '✅' : '❌'} Resolve p99 < 1500 ms unter Last (${f1(resolveP99)} ms)`);
  console.log(`${c3 ? '✅' : '❌'} Search p99 < 2000 ms über 30k unter Last (${f1(searchP99)} ms)`);
  console.log(`${c4 ? '✅' : '❌'} Durchsatz-Sanity ≥ 50 RPS (${rps} — absolut hardware-/single-host-gebunden)`);
  console.log(`${c5 ? '✅' : '❌'} Stabil über die Zeit (keine eskalierende Fehler-Drift)`);
  const ok = c1 && c2 && c3 && c4 && c5;
  console.log(`\n── Produktions-Lasttest: ${ok ? 'BESTANDEN' : 'BEFUND'} ──`);
  process.exit(ok ? 0 : 1);
}
main().catch((e) => { console.error(e); process.exit(1); });
