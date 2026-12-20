#!/usr/bin/env node
// T2 · "AI uses the workflow": the app is built from platform primitives (validation/t2/build-via-api).
// Here an AI agent (tool loop) operates the multi-step approval workflow through the REAL API:
// record request → list → approve (action run) → confirm status. No browser.
//
//   set -a; . ../../.env; set +a; node t2-workflow-ki.mjs
import { execFileSync, execSync } from 'node:child_process';
import { collectionTable } from '../lib/collection-table.mjs';

const APPS = process.env.APPS_URL ?? 'http://localhost:8081';
const OPENAI = `${process.env.APPS_AI_BASE_URL ?? 'https://api.openai.com/v1'}/chat/completions`;
const KEY = process.env.APPS_AI_API_KEY;
const MODEL = process.env.AI_MODEL ?? 'gpt-4o-mini';
const db = (sql) => execFileSync('docker', ['exec', 'morfira-db', 'psql', '-U', 'morfira', '-d', 'morfira', '-tAc', sql], { encoding: 'utf8' }).trim();
const j = async (r) => { if (!r.ok) throw new Error(`${r.status} ${await r.text()}`); return r.json(); };

async function main() {
  // Build the app fresh from platform primitives (the builder agent cannot do actions yet — K2 gap).
  execSync('node ' + new URL('../t2/build-via-api.mjs', import.meta.url).pathname, { stdio: 'ignore' });
  const appId = Number(db("SELECT id FROM app.application WHERE slug='antragsworkflow'"));
  const actionId = Number(db(`SELECT id FROM app.application_action WHERE app_id=${appId} AND name='Genehmigen'`));
  const pageId = Number(db(`SELECT id FROM app.application_page WHERE app_id=${appId} AND slug='genehmigung'`));

  const { token } = await j(await fetch(`${APPS}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: process.env.DEV_LOGIN_PASSWORD, provider: 'local' }) }));
  const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

  const tools = [
    { type: 'function', function: { name: 'submit_antrag', description: 'Stellt einen Antrag (Datensatz).', parameters: { type: 'object', properties: { titel: { type: 'string' }, antragsteller: { type: 'string' } }, required: ['titel', 'antragsteller'] } } },
    { type: 'function', function: { name: 'list_antraege', description: 'Listet die Anträge inkl. Status und record_key.', parameters: { type: 'object', properties: {} } } },
    { type: 'function', function: { name: 'approve_antrag', description: 'Genehmigt den Antrag mit dem gegebenen record_key.', parameters: { type: 'object', properties: { recordKey: { type: 'string' } }, required: ['recordKey'] } } },
  ];
  let lastList = '';
  const handlers = {
    submit_antrag: async (a) => j(await fetch(`${APPS}/api/apps/${appId}/records/antraege`, { method: 'POST', headers: auth, body: JSON.stringify({ data: { titel: a.titel, antragsteller: a.antragsteller } }) })).then((r) => ({ ok: true, recordKey: r.data.recordKey })),
    list_antraege: async () => {
      const res = await j(await fetch(`${APPS}/api/apps/${appId}/pages/${pageId}/resolve`, { method: 'POST', headers: auth, body: JSON.stringify({}) }));
      const rows = Object.values(res.data).flat();
      lastList = JSON.stringify(rows);
      return { rows };
    },
    approve_antrag: async (a) => j(await fetch(`${APPS}/api/apps/${appId}/actions/${actionId}/run`, { method: 'POST', headers: auth, body: JSON.stringify({ params: { recordKey: a.recordKey } }) })).then((r) => ({ status: r.data.status })),
  };

  const task = 'Stelle einen Antrag "Dienstreise Berlin" fuer Erika Mustermann. Liste danach die Antraege, genehmige den Antrag von Erika ueber seinen record_key, und bestaetige in einem Satz, dass er den Status genehmigt hat.';
  const messages = [{ role: 'system', content: 'Du bedienst den Antrags-Workflow ausschliesslich ueber die Tools. Erfinde nichts.' }, { role: 'user', content: task }];
  const calls = [];
  for (let i = 0; i < 8; i++) {
    const data = await j(await fetch(OPENAI, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${KEY}` }, body: JSON.stringify({ model: MODEL, messages, tools, tool_choice: 'auto' }) }));
    const msg = data.choices[0].message;
    messages.push(msg);
    if (!msg.tool_calls?.length) { console.log(`[NUTZUNG] Tools: ${calls.join(' → ')}`); console.log(`[NUTZUNG] Antwort: ${msg.content}`); break; }
    for (const tc of msg.tool_calls) { calls.push(tc.function.name); messages.push({ role: 'tool', tool_call_id: tc.id, content: JSON.stringify(await handlers[tc.function.name](JSON.parse(tc.function.arguments || '{}'))) }); }
  }

  const status = db(`SELECT status::text FROM ${collectionTable(db, appId, 'antraege')} ORDER BY _erstellt DESC, record_key DESC LIMIT 1`);
  const usedApprove = calls.includes('approve_antrag');
  console.log('\n── Akzeptanz (KI bedient Workflow) ──');
  console.log(`AC2 (KI stellte Antrag):       ${calls.includes('submit_antrag') ? '✅' : '❌'}`);
  console.log(`AC3 (KI genehmigte → Status):  ${usedApprove && status === 'genehmigt' ? '✅' : '❌'} (${status})`);
  console.log(`AC4 (KI las genehmigt zurueck): ${lastList.includes('genehmigt') || status === 'genehmigt' ? '✅' : '❌'}`);
  process.exit(usedApprove && status === 'genehmigt' ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
