#!/usr/bin/env node
// SSE STREAMING OF THE AI BUILDER: proves that /api/admin/ai-agent/chat/stream streams the tool progress
// LIVE (frames arrive incrementally, BEFORE the build is finished) — the robust answer to H2
// (instead of a blocking single request). Reads the SSE body frame by frame with timestamps.
//
//   node builder-sse.mjs
import { execFileSync } from 'node:child_process';
const APPS = process.env.APPS_URL ?? 'http://localhost:8081';
const db = (sql) => execFileSync('docker', ['exec', 'morfira-db', 'psql', '-U', 'morfira', '-d', 'morfira', '-tAc', sql], { encoding: 'utf8' }).trim();
const j = async (r) => { if (!r.ok) throw new Error(`${r.status} ${await r.text()}`); return r.json(); };

const PROMPT = `In dieser App, baue zwei Seiten:
1) "Erfassen" (slug "erfassen"): ein record-form fuer die Collection "kontakte" mit Feldern name (text, pflicht), email (text).
2) "Liste" (slug "liste"): eine table mit Datenquelle { type: "record", collection: "kontakte", limit: 50 }.
Lege die Seiten an und fuege die Elemente mit add_element hinzu.`;

async function main() {
  const { token } = await j(await fetch(`${APPS}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: process.env.DEV_LOGIN_PASSWORD, provider: 'local' }) }));
  const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  db("DELETE FROM app.application WHERE slug='sse-test'");
  const appId = (await j(await fetch(`${APPS}/api/admin/apps`, { method: 'POST', headers: auth, body: JSON.stringify({ slug: 'sse-test', name: 'SSE Test' }) }))).data.id;

  const t0 = Date.now();
  const res = await fetch(`${APPS}/api/admin/ai-agent/chat/stream`, { method: 'POST', headers: auth, body: JSON.stringify({ appId, messages: [{ role: 'user', content: PROMPT }] }) });
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
  if (!(res.headers.get('content-type') || '').includes('text/event-stream')) throw new Error('kein text/event-stream');

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  const events = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf('\n\n')) >= 0) {
      const line = buf.slice(0, idx).split('\n').find((l) => l.startsWith('data: '));
      buf = buf.slice(idx + 2);
      if (!line) continue;
      const ev = JSON.parse(line.slice(6));
      const dt = Date.now() - t0;
      events.push({ ev, dt });
      const tag = ev.done ? 'done' : ev.error ? 'error' : `${ev.type}:${ev.name ?? ''}`;
      console.log(`  +${String(dt).padStart(6)}ms  ${tag}`);
    }
  }

  const toolEvents = events.filter((e) => e.ev.type === 'tool');
  const doneE = events.find((e) => e.ev.done);
  const firstTool = toolEvents[0];
  // Streaming proof: the first tool frame arrived NOTICEABLY before the done frame (incremental, not buffered).
  const gapMs = doneE && firstTool ? doneE.dt - firstTool.dt : 0;

  let pass = 0;
  let fail = 0;
  const ck = (n, ok, d) => { console.log(`${ok ? '✅' : '❌'} ${n}${d ? ` (${d})` : ''}`); ok ? pass++ : fail++; };
  console.log('\n── SSE-Streaming des KI-Builders ──');
  ck('AC1 Live-Tool-Events empfangen (≥2)', toolEvents.length >= 2, `${toolEvents.length} tool-Events`);
  ck('AC2 erstes Tool-Frame VOR dem done-Frame (inkrementell)', !!firstTool && !!doneE && firstTool.dt < doneE.dt, `Lücke ${gapMs}ms`);
  ck('AC3 done-Frame trägt reply + toolCalls', !!doneE?.ev.reply && Array.isArray(doneE?.ev.toolCalls), `${doneE?.ev.toolCalls?.length} toolCalls`);
  ck('AC4 App wurde tatsächlich gebaut', Number(db(`SELECT count(*) FROM app.application_page WHERE app_id=${appId}`)) >= 2);
  console.log(`\n── SSE-Streaming: ${fail === 0 ? 'BESTANDEN' : 'BEFUND'} (${pass}/${pass + fail}) ──`);
  process.exit(fail === 0 ? 0 : 1);
}
main().catch((e) => { console.error(e); process.exit(1); });
