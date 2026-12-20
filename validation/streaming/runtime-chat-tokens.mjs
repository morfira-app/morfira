#!/usr/bin/env node
// TOKEN STREAMING (text path): proves that /ai/chat/stream now streams the answer text TOKEN BY TOKEN
// (many `delta` frames) instead of the previous single-delta fallback (openai-compatible had no
// createChatStream → the facade delivered the whole text in ONE delta). Reads the SSE body live.
//
//   node runtime-chat-tokens.mjs
import { execFileSync } from 'node:child_process';
const APPS = process.env.APPS_URL ?? 'http://localhost:8081';
const db = (sql) => execFileSync('docker', ['exec', 'morfira-db', 'psql', '-U', 'morfira', '-d', 'morfira', '-tAc', sql], { encoding: 'utf8' }).trim();
const j = async (r) => { if (!r.ok) throw new Error(`${r.status} ${await r.text()}`); return r.json(); };

async function main() {
  const { token } = await j(await fetch(`${APPS}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: process.env.DEV_LOGIN_PASSWORD, provider: 'local' }) }));
  const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  db("DELETE FROM app.application WHERE slug='chat-stream-test'");
  const appId = (await j(await fetch(`${APPS}/api/admin/apps`, { method: 'POST', headers: auth, body: JSON.stringify({ slug: 'chat-stream-test', name: 'Chat Stream Test' }) }))).data.id;

  const t0 = Date.now();
  const res = await fetch(`${APPS}/api/apps/${appId}/ai/chat/stream`, { method: 'POST', headers: auth, body: JSON.stringify({ messages: [{ role: 'user', content: 'Zaehle von 1 bis 10, jede Zahl in einer neuen Zeile.' }] }) });
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  let deltaFrames = 0;
  const deltaTimes = [];
  let reply = '';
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
      if (typeof ev.delta === 'string') { deltaFrames++; deltaTimes.push(Date.now() - t0); reply += ev.delta; }
    }
  }

  // Streaming proof: many deltas, distributed over time (not one block at the end).
  const span = deltaTimes.length > 1 ? deltaTimes.at(-1) - deltaTimes[0] : 0;
  let pass = 0; let fail = 0;
  const ck = (n, ok, d) => { console.log(`${ok ? '✅' : '❌'} ${n}${d ? ` (${d})` : ''}`); ok ? pass++ : fail++; };
  console.log(`Empfangen: ${deltaFrames} delta-Frames über ${span} ms; Antwort-Länge ${reply.length}`);
  console.log('── Token-Streaming (Text-Pfad, /ai/chat/stream) ──');
  ck('AC1 mehrere Token-Deltas (kein Ein-Delta-Fallback)', deltaFrames >= 3, `${deltaFrames} Frames`);
  ck('AC2 Deltas zeitlich verteilt (inkrementell)', span > 50, `Spanne ${span} ms`);
  ck('AC3 vollständige Antwort zusammengesetzt', reply.length > 5);
  console.log(`\n── Token-Streaming: ${fail === 0 ? 'BESTANDEN' : 'BEFUND'} (${pass}/${pass + fail}) ──`);
  process.exit(fail === 0 ? 0 : 1);
}
main().catch((e) => { console.error(e); process.exit(1); });
