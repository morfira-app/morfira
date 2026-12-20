#!/usr/bin/env node
// T11 · End-to-end AI: the AI BUILDS an approval workflow WITH a wait pause (approval, suspend/resume)
// and operates it: submit request → workflow pauses → approve → status approved. BPM, AI-built.
//
//   set -a; . ../../.env; set +a; node t11-end-to-end-ki.mjs
import { execFileSync } from 'node:child_process';
import { collectionTable } from '../lib/collection-table.mjs';

const APPS = process.env.APPS_URL ?? 'http://localhost:8081';
const OPENAI = `${process.env.APPS_AI_BASE_URL ?? 'https://api.openai.com/v1'}/chat/completions`;
const KEY = process.env.APPS_AI_API_KEY;
const MODEL = process.env.AI_MODEL ?? 'gpt-4o-mini';
const SLUG = 'genehmigung-wait';
const db = (sql) => execFileSync('docker', ['exec', 'morfira-db', 'psql', '-U', 'morfira', '-d', 'morfira', '-tAc', sql], { encoding: 'utf8' }).trim();
const j = async (r) => { if (!r.ok) throw new Error(`${r.status} ${await r.text()}`); return r.json(); };

async function main() {
  db(`DELETE FROM app.application WHERE slug='${SLUG}'`);
  db("DELETE FROM app.workflow WHERE name='Genehmigung-Wait'");
  const { token } = await j(await fetch(`${APPS}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: process.env.DEV_LOGIN_PASSWORD, provider: 'local' }) }));
  const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const post = async (p, b) => j(await fetch(`${APPS}${p}`, { method: 'POST', headers: auth, ...(b ? { body: JSON.stringify(b) } : {}) }));

  const appId = (await post('/api/admin/apps', { slug: SLUG, name: 'GenehmigungWait' })).data.id;
  const recordKey = (await post(`/api/apps/${appId}/records/antraege`, { data: { titel: 'Dienstreise Berlin' } })).data.recordKey;

  // ── AI BUILDS the approval workflow (with wait pause) ──
  const buildPrompt = `Lege mit create_workflow einen Workflow "Genehmigung-Wait" an (triggerType manual), der einen Antrag erst nach MENSCHLICHER Genehmigung freigibt.
- steps: EIN approval-Step (message "Bitte Antrag genehmigen") mit:
  - then (genehmigt): upsert_record { targetAppId: ${appId}, collection: "antraege", recordKey: "\${vars.recordKey}", data: { "status": "genehmigt" } }
  - else (abgelehnt): upsert_record { targetAppId: ${appId}, collection: "antraege", recordKey: "\${vars.recordKey}", data: { "status": "abgelehnt" } }`;
  const build = (await post(`/api/admin/ai-agent/chat`, { appId, messages: [{ role: 'user', content: buildPrompt }] })).data;
  console.log(`[BAU]  Tools: ${build.toolCalls.map((c) => c.name).join(' → ')}`);
  const wfId = Number(db("SELECT id FROM app.workflow WHERE name='Genehmigung-Wait'"));
  const builtApproval = db(`SELECT count(*) FROM app.workflow WHERE id=${wfId} AND config::text LIKE '%approval%'`) === '1';

  // ── AI USES: submit request (workflow pauses) → approve (workflow resumes) ──
  const tools = [
    { type: 'function', function: { name: 'einreichen', description: 'Reicht den Antrag zur Genehmigung ein (startet den Workflow, der dann pausiert). Gibt eine runId zurueck.', parameters: { type: 'object', properties: {} } } },
    { type: 'function', function: { name: 'genehmigen', description: 'Genehmigt den wartenden Lauf. runId aus einreichen.', parameters: { type: 'object', properties: { runId: { type: 'number' } }, required: ['runId'] } } },
  ];
  const handlers = {
    einreichen: async () => post(`/api/admin/workflows/${wfId}/run`, { vars: { recordKey } }).then((r) => ({ runId: r.data.runId, status: r.data.status })),
    genehmigen: async (a) => post(`/api/admin/workflow-runs/${a.runId}/resume`, { decision: 'approved' }).then((r) => ({ status: r.data.status })),
  };
  const task = 'Reiche den Antrag mit einreichen ein — du bekommst eine runId und der Workflow wartet. Genehmige danach GENAU diesen Lauf mit genehmigen (uebergib die runId). Bestaetige in einem Satz.';
  const messages = [{ role: 'system', content: 'Du bedienst den Genehmigungs-Workflow ausschliesslich ueber die Tools.' }, { role: 'user', content: task }];
  const calls = [];
  for (let i = 0; i < 6; i++) {
    const data = await j(await fetch(OPENAI, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${KEY}` }, body: JSON.stringify({ model: MODEL, messages, tools, tool_choice: 'auto' }) }));
    const msg = data.choices[0].message;
    messages.push(msg);
    if (!msg.tool_calls?.length) { console.log(`[NUTZUNG] Tools: ${calls.join(' → ')}`); console.log(`[NUTZUNG] Antwort: ${msg.content}`); break; }
    for (const tc of msg.tool_calls) { calls.push(tc.function.name); messages.push({ role: 'tool', tool_call_id: tc.id, content: JSON.stringify(await handlers[tc.function.name](JSON.parse(tc.function.arguments || '{}'))) }); }
  }

  const status = db(`SELECT status::text FROM ${collectionTable(db, appId)} ORDER BY _erstellt DESC, record_key DESC LIMIT 1`);
  const waiting = Number(db(`SELECT count(*) FROM app.workflow_run WHERE workflow_id=${wfId} AND status='waiting'`));
  console.log('\n── Akzeptanz (KI baut + bedient einen Genehmigungs-Workflow mit Wartepause) ──');
  console.log(`AC1 (KI baute approval-Workflow):  ${builtApproval ? '✅' : '❌'}`);
  console.log(`AC2 (eingereicht + pausiert):      ${calls.includes('einreichen') ? '✅' : '❌'}`);
  console.log(`AC3 (genehmigt → Status):          ${status === 'genehmigt' ? '✅' : '❌'} (${status})`);
  console.log(`AC4 (kein wartender Lauf mehr):    ${waiting === 0 ? '✅' : '❌'}`);
  process.exit(builtApproval && calls.includes('einreichen') && status === 'genehmigt' && waiting === 0 ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
