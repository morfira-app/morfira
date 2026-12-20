#!/usr/bin/env node
// K3 — end-to-end AI for T1: the AI BUILDS the app (builder agent) AND USES it (a second
// AI agent as tool loop, whose tools call the REAL Morfira runtime API: record
// visitors + read overview). No browser. Validates "can an AI operate the app end to end?".
//
//   set -a; . ../../.env; set +a; node end-to-end-ki.mjs
import { execSync } from 'node:child_process';
import { collectionTable } from '../lib/collection-table.mjs';

const APPS = process.env.APPS_URL ?? 'http://localhost:8081';
const OPENAI = `${process.env.APPS_AI_BASE_URL ?? 'https://api.openai.com/v1'}/chat/completions`;
const KEY = process.env.APPS_AI_API_KEY;
const MODEL = process.env.AI_MODEL ?? 'gpt-4o-mini';
const SLUG = 'besucherregistrierung';

const db = (sql) => execSync(`docker exec morfira-db psql -U morfira -d morfira -tAc ${JSON.stringify(sql)}`, { encoding: 'utf8' }).trim();
const j = async (r) => { if (!r.ok) throw new Error(`${r.status} ${await r.text()}`); return r.json(); };

async function main() {
  // ── Reset + login ──
  db(`DELETE FROM app.application WHERE slug='${SLUG}'`);
  const { token } = await j(await fetch(`${APPS}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: process.env.DEV_LOGIN_PASSWORD, provider: 'local' }) }));
  const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

  // ── 1) AI BUILDS the app (builder agent) ──
  const appId = (await j(await fetch(`${APPS}/api/admin/apps`, { method: 'POST', headers: auth, body: JSON.stringify({ slug: SLUG, name: 'Besucherregistrierung' }) }))).data.id;
  const buildPrompt = `In dieser App, baue zwei Seiten: (1) "Besucher erfassen" (slug "besucher-erfassen") mit einem record-form für die Collection "besucher", Felder name (text, pflicht), firma (text), grund (text). (2) "Übersicht" (slug "uebersicht") mit einer table, Datenquelle { type: "record", collection: "besucher" }. Nutze create_page und add_element.`;
  const build = (await j(await fetch(`${APPS}/api/admin/ai-agent/chat`, { method: 'POST', headers: auth, body: JSON.stringify({ appId, messages: [{ role: 'user', content: buildPrompt }] }) }))).data;
  console.log(`[BAU]  Tools: ${build.toolCalls.map((c) => c.name).join(', ')}`);

  const overviewPageId = Number(db(`SELECT id FROM app.application_page WHERE app_id=${appId} AND slug='uebersicht'`));

  // ── 2) AI USES the app (tool loop; tools = real runtime API) ──
  const tools = [
    { type: 'function', function: { name: 'submit_visitor', description: 'Erfasst einen Besucher in der App (schreibt einen Datensatz).', parameters: { type: 'object', properties: { name: { type: 'string' }, firma: { type: 'string' }, grund: { type: 'string' } }, required: ['name'] } } },
    { type: 'function', function: { name: 'list_visitors', description: 'Liest die in der Übersicht erfassten Besucher.', parameters: { type: 'object', properties: {} } } },
  ];
  let lastList = '';
  const handlers = {
    submit_visitor: async (a) => {
      const res = await j(await fetch(`${APPS}/api/apps/${appId}/records/besucher`, { method: 'POST', headers: auth, body: JSON.stringify({ data: { name: a.name, firma: a.firma ?? '', grund: a.grund ?? '' } }) }));
      return { ok: true, recordKey: res.data.recordKey };
    },
    list_visitors: async () => {
      const res = await j(await fetch(`${APPS}/api/apps/${appId}/pages/${overviewPageId}/resolve`, { method: 'POST', headers: auth, body: JSON.stringify({}) }));
      const rows = Object.values(res.data).flat();
      lastList = JSON.stringify(rows);
      return { rows };
    },
  };

  const task = 'Erfasse einen Besucher namens Erika Mustermann von der Firma Beispiel GmbH mit Grund Wartung. Liste danach die erfassten Besucher auf und bestätige in einem Satz, dass Erika Mustermann erscheint.';
  const messages = [
    { role: 'system', content: 'Du bedienst die Besucherregistrierungs-App ausschließlich über die bereitgestellten Tools. Erfinde keine Ergebnisse.' },
    { role: 'user', content: task },
  ];
  const calls = [];
  for (let i = 0; i < 6; i++) {
    const data = await j(await fetch(OPENAI, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${KEY}` }, body: JSON.stringify({ model: MODEL, messages, tools, tool_choice: 'auto' }) }));
    const msg = data.choices[0].message;
    messages.push(msg);
    if (!msg.tool_calls?.length) { console.log(`[NUTZUNG] Tools: ${calls.join(', ')}`); console.log(`[NUTZUNG] Antwort: ${msg.content}`); break; }
    for (const tc of msg.tool_calls) {
      calls.push(tc.function.name);
      const out = await handlers[tc.function.name](JSON.parse(tc.function.arguments || '{}'));
      messages.push({ role: 'tool', tool_call_id: tc.id, content: JSON.stringify(out) });
    }
  }

  // ── Acceptance ──
  const pages = Number(db(`SELECT count(*) FROM app.application_page WHERE app_id=${appId}`));
  const savedName = db(`SELECT name::text FROM ${collectionTable(db, appId, 'besucher')} ORDER BY _erstellt DESC, record_key DESC LIMIT 1`);
  const ac1 = pages >= 2;
  const ac23 = savedName === 'Erika Mustermann';
  const ac4 = lastList.includes('Erika Mustermann');
  console.log('\n── Akzeptanz ──');
  console.log(`AC1 (KI baute ≥2 Seiten):           ${ac1 ? '✅' : '❌'} (${pages})`);
  console.log(`AC2/AC3 (KI erfasste Datensatz):    ${ac23 ? '✅' : '❌'} (${savedName})`);
  console.log(`AC4 (KI las Erika aus der Übersicht):${ac4 ? '✅' : '❌'}`);
  process.exit(ac1 && ac23 && ac4 ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
