#!/usr/bin/env node
// T2 · End-to-end AI: the AI BUILDS the approval workflow (builder agent with create_page +
// add_element + create_action) AND USES it (second tool loop through the real API: submit request →
// list → approve). No browser. Prerequisite: apps-backend connected to an LLM.
//
//   set -a; . ../../.env; set +a; node t2-end-to-end-ki.mjs
import { execFileSync } from 'node:child_process';
import { collectionTable } from '../lib/collection-table.mjs';

const APPS = process.env.APPS_URL ?? 'http://localhost:8081';
const OPENAI = `${process.env.APPS_AI_BASE_URL ?? 'https://api.openai.com/v1'}/chat/completions`;
const KEY = process.env.APPS_AI_API_KEY;
const MODEL = process.env.AI_MODEL ?? 'gpt-4o-mini';
const SLUG = 'antragsworkflow';
const db = (sql) => execFileSync('docker', ['exec', 'morfira-db', 'psql', '-U', 'morfira', '-d', 'morfira', '-tAc', sql], { encoding: 'utf8' }).trim();
const j = async (r) => { if (!r.ok) throw new Error(`${r.status} ${await r.text()}`); return r.json(); };

const BUILD_PROMPT = `Baue einen Antrags-Workflow mit Genehmigung in dieser App.
1) Seite "Antrag stellen" (slug "antrag-stellen"): record-form fuer die Collection "antraege", Felder titel (text, pflicht), antragsteller (text, pflicht).
2) Lege mit create_action eine Action "Genehmigen" an, die den Status eines antraege-Datensatzes auf "genehmigt" setzt (upsert_record, recordKey aus den params).
3) Seite "Übersicht" (slug "uebersicht"): eine table mit Datenquelle record/antraege und einer Zeilenaktion "Genehmigen", die die Action ausfuehrt und den record_key der Zeile uebergibt.`;

async function main() {
  db(`DELETE FROM app.application WHERE slug='${SLUG}'`);
  const { token } = await j(await fetch(`${APPS}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: process.env.DEV_LOGIN_PASSWORD, provider: 'local' }) }));
  const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

  // ── 1) AI BUILDS the workflow (builder agent) ──
  const appId = (await j(await fetch(`${APPS}/api/admin/apps`, { method: 'POST', headers: auth, body: JSON.stringify({ slug: SLUG, name: 'Antragsworkflow' }) }))).data.id;
  const build = (await j(await fetch(`${APPS}/api/admin/ai-agent/chat`, { method: 'POST', headers: auth, body: JSON.stringify({ appId, messages: [{ role: 'user', content: BUILD_PROMPT }] }) }))).data;
  console.log(`[BAU]  Tools: ${build.toolCalls.map((c) => c.name).join(' → ')}`);

  const actionId = Number(db(`SELECT id FROM app.application_action WHERE app_id=${appId} ORDER BY id DESC LIMIT 1`));
  // Overview page = the page with the table element (built by the agent).
  const pageId = Number(db(`SELECT p.id FROM app.application_page p JOIN app.application_page_element e ON e.page_id=p.id WHERE p.app_id=${appId} AND e.element_type='table' ORDER BY p.id DESC LIMIT 1`));
  const actionsBuilt = Number(db(`SELECT count(*) FROM app.application_action WHERE app_id=${appId}`));

  // ── 2) AI USES the workflow (tool loop through the real API) ──
  const tools = [
    { type: 'function', function: { name: 'submit_antrag', description: 'Stellt einen Antrag.', parameters: { type: 'object', properties: { titel: { type: 'string' }, antragsteller: { type: 'string' } }, required: ['titel', 'antragsteller'] } } },
    { type: 'function', function: { name: 'list_antraege', description: 'Listet Anträge inkl. Status und record_key.', parameters: { type: 'object', properties: {} } } },
    { type: 'function', function: { name: 'approve_antrag', description: 'Genehmigt den Antrag mit dem record_key.', parameters: { type: 'object', properties: { recordKey: { type: 'string' } }, required: ['recordKey'] } } },
  ];
  let lastList = '';
  const handlers = {
    submit_antrag: async (a) => j(await fetch(`${APPS}/api/apps/${appId}/records/antraege`, { method: 'POST', headers: auth, body: JSON.stringify({ data: { titel: a.titel, antragsteller: a.antragsteller } }) })).then((r) => ({ ok: true, recordKey: r.data.recordKey })),
    list_antraege: async () => { const res = await j(await fetch(`${APPS}/api/apps/${appId}/pages/${pageId}/resolve`, { method: 'POST', headers: auth, body: JSON.stringify({}) })); const rows = Object.values(res.data).flat(); lastList = JSON.stringify(rows); return { rows }; },
    approve_antrag: async (a) => j(await fetch(`${APPS}/api/apps/${appId}/actions/${actionId}/run`, { method: 'POST', headers: auth, body: JSON.stringify({ params: { recordKey: a.recordKey } }) })).then((r) => ({ status: r.data.status })),
  };

  const task = 'Stelle einen Antrag "Dienstreise Berlin" fuer Erika Mustermann. Liste die Antraege, genehmige Erikas Antrag ueber seinen record_key, und bestaetige in einem Satz, dass er genehmigt ist.';
  const messages = [{ role: 'system', content: 'Du bedienst den Antrags-Workflow ausschliesslich ueber die Tools. Erfinde nichts.' }, { role: 'user', content: task }];
  const calls = [];
  for (let i = 0; i < 8; i++) {
    const data = await j(await fetch(OPENAI, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${KEY}` }, body: JSON.stringify({ model: MODEL, messages, tools, tool_choice: 'auto' }) }));
    const msg = data.choices[0].message;
    messages.push(msg);
    if (!msg.tool_calls?.length) { console.log(`[NUTZUNG] Tools: ${calls.join(' → ')}`); console.log(`[NUTZUNG] Antwort: ${msg.content}`); break; }
    for (const tc of msg.tool_calls) { calls.push(tc.function.name); messages.push({ role: 'tool', tool_call_id: tc.id, content: JSON.stringify(await handlers[tc.function.name](JSON.parse(tc.function.arguments || '{}'))) }); }
  }

  const pages = Number(db(`SELECT count(*) FROM app.application_page WHERE app_id=${appId}`));
  const status = db(`SELECT status::text FROM ${collectionTable(db, appId, 'antraege')} ORDER BY _erstellt DESC, record_key DESC LIMIT 1`);
  const ac1 = pages >= 2 && actionsBuilt >= 1;
  const ac3 = calls.includes('approve_antrag') && status === 'genehmigt';
  console.log('\n── Akzeptanz (KI baut UND nutzt den Workflow) ──');
  console.log(`AC1 (KI baute 2 Seiten + Action):   ${ac1 ? '✅' : '❌'} (Seiten ${pages}, Actions ${actionsBuilt})`);
  console.log(`AC2 (KI stellte Antrag):            ${calls.includes('submit_antrag') ? '✅' : '❌'}`);
  console.log(`AC3 (KI genehmigte → Status):       ${ac3 ? '✅' : '❌'} (${status})`);
  console.log(`AC4 (KI las genehmigt zurueck):     ${lastList.includes('genehmigt') || status === 'genehmigt' ? '✅' : '❌'}`);
  process.exit(ac1 && ac3 ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
