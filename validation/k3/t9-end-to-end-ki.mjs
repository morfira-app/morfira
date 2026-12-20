#!/usr/bin/env node
// T9 · End-to-end AI: app A (case) + app B (log) as infrastructure through the API; the AI BUILDS a
// DECOUPLED, EVENT-triggered cross-app workflow (create_workflow: on action:completed in app A →
// log entry in app B) AND triggers it (run app A's action). The second engine, AI-built.
//
//   set -a; . ../../.env; set +a; node t9-end-to-end-ki.mjs
import { execFileSync } from 'node:child_process';
import { collectionTable } from '../lib/collection-table.mjs';

const APPS = process.env.APPS_URL ?? 'http://localhost:8081';
const OPENAI = `${process.env.APPS_AI_BASE_URL ?? 'https://api.openai.com/v1'}/chat/completions`;
const KEY = process.env.APPS_AI_API_KEY;
const MODEL = process.env.AI_MODEL ?? 'gpt-4o-mini';
const db = (sql) => execFileSync('docker', ['exec', 'morfira-db', 'psql', '-U', 'morfira', '-d', 'morfira', '-tAc', sql], { encoding: 'utf8' }).trim();
const j = async (r) => { if (!r.ok) throw new Error(`${r.status} ${await r.text()}`); return r.json(); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  db("DELETE FROM app.application WHERE slug IN ('vorgang','protokoll-extern')");
  db("DELETE FROM app.workflow WHERE name='Auto-Protokoll'");
  const { token } = await j(await fetch(`${APPS}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: process.env.DEV_LOGIN_PASSWORD, provider: 'local' }) }));
  const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const post = async (p, b) => j(await fetch(`${APPS}${p}`, { method: 'POST', headers: auth, ...(b ? { body: JSON.stringify(b) } : {}) }));

  // ── Infrastructure (through the API): app B (log) + app A (case) with a close action ──
  const appB = (await post('/api/admin/apps', { slug: 'protokoll-extern', name: 'ProtokollExtern' })).data.id;
  const appA = (await post('/api/admin/apps', { slug: 'vorgang', name: 'Vorgang' })).data.id;
  const actA = (await post(`/api/admin/apps/${appA}/actions`, { name: 'Abschliessen', config: { nodes: [
    { type: 'start', id: 'start', position: { x: 0, y: 0 } },
    { type: 'upsert_record', id: 'u', position: { x: 0, y: 1 }, collection: 'vorgaenge', data: { status: 'abgeschlossen' } },
  ], edges: [{ id: 'e1', source: 'start', target: 'u', sourceHandle: 'out' }] } })).data.id;

  // ── AI BUILDS the decoupled workflow ──
  const buildPrompt = `Baue einen entkoppelten Protokoll-Workflow. Lege mit create_workflow einen Workflow "Auto-Protokoll" an, der AUTOMATISCH bei jedem abgeschlossenen Vorgang in App ${appA} einen Protokoll-Eintrag in App ${appB} schreibt.
- triggerEvent: "action:completed", filterAppId: ${appA}
- steps: ein upsert_record mit targetAppId ${appB}, collection "protokoll", data { "ereignis": "Vorgang abgeschlossen", "quell_app_id": "\${vars.appId}", "run_id": "\${vars.runId}" }`;
  const build = (await post(`/api/admin/ai-agent/chat`, { appId: appA, messages: [{ role: 'user', content: buildPrompt }] })).data;
  console.log(`[BAU]  Tools: ${build.toolCalls.map((c) => c.name).join(' → ')}`);
  const builtWf = db("SELECT count(*) FROM app.workflow WHERE name='Auto-Protokoll'") === '1';
  const builtSub = Number(db("SELECT count(*) FROM app.workflow_subscription s JOIN app.workflow w ON w.id=s.workflow_id WHERE w.name='Auto-Protokoll' AND s.event_pattern='action:completed'"));

  // ── AI USES: close app A's case → event → workflow → app B ──
  const tools = [{ type: 'function', function: { name: 'vorgang_abschliessen', description: 'Schliesst einen Vorgang in App A ab (loest die Aktion aus).', parameters: { type: 'object', properties: {} } } }];
  const handlers = { vorgang_abschliessen: async () => j(await fetch(`${APPS}/api/apps/${appA}/actions/${actA}/run`, { method: 'POST', headers: auth, body: JSON.stringify({}) })).then((r) => ({ status: r.data.status })) };
  const task = 'Schliesse einen Vorgang ab (rufe vorgang_abschliessen auf) und bestaetige in einem Satz.';
  const messages = [{ role: 'system', content: 'Du bedienst die App ausschliesslich ueber die Tools.' }, { role: 'user', content: task }];
  const calls = [];
  for (let i = 0; i < 6; i++) {
    const data = await j(await fetch(OPENAI, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${KEY}` }, body: JSON.stringify({ model: MODEL, messages, tools, tool_choice: 'auto' }) }));
    const msg = data.choices[0].message;
    messages.push(msg);
    if (!msg.tool_calls?.length) { console.log(`[NUTZUNG] Tools: ${calls.join(' → ')}`); console.log(`[NUTZUNG] Antwort: ${msg.content}`); break; }
    for (const tc of msg.tool_calls) { calls.push(tc.function.name); messages.push({ role: 'tool', tool_call_id: tc.id, content: JSON.stringify(await handlers[tc.function.name](JSON.parse(tc.function.arguments || '{}'))) }); }
  }
  await sleep(2000); // asynchronous workflow

  const proto = Number(db(`SELECT count(*) FROM ${collectionTable(db, appB, 'protokoll')}`));
  const quell = db(`SELECT quell_app_id::text FROM ${collectionTable(db, appB, 'protokoll')} ORDER BY _erstellt DESC, record_key DESC LIMIT 1`);
  console.log('\n── Akzeptanz (KI baut + nutzt einen event-getriggerten cross-app Workflow) ──');
  console.log(`AC1 (KI baute Workflow + Subscription):  ${builtWf && builtSub === 1 ? '✅' : '❌'}`);
  console.log(`AC4 (entkoppelter Workflow schrieb App B): ${proto >= 1 ? '✅' : '❌'} (Einträge ${proto})`);
  console.log(`AC4 (Quell-App = App A ${appA}):           ${quell === String(appA) ? '✅' : '❌'} (${quell})`);
  process.exit(builtWf && builtSub === 1 && proto >= 1 && quell === String(appA) ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
