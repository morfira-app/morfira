#!/usr/bin/env node
// T6 · End-to-end AI: app B (receiver) is built as infrastructure through the API; the AI BUILDS app A
// (approval with forwarding) — create_action with upsert_record + http_request to app B's webhook —
// AND uses it (submit request + forward). App B creates the request automatically. Cross-app.
//
//   set -a; . ../../.env; set +a; node t6-end-to-end-ki.mjs
import { execFileSync } from 'node:child_process';
import { collectionTable } from '../lib/collection-table.mjs';

const APPS = process.env.APPS_URL ?? 'http://localhost:8081';
const OPENAI = `${process.env.APPS_AI_BASE_URL ?? 'https://api.openai.com/v1'}/chat/completions`;
const KEY = process.env.APPS_AI_API_KEY;
const MODEL = process.env.AI_MODEL ?? 'gpt-4o-mini';
const db = (sql) => execFileSync('docker', ['exec', 'morfira-db', 'psql', '-U', 'morfira', '-d', 'morfira', '-tAc', sql], { encoding: 'utf8' }).trim();
const j = async (r) => { if (!r.ok) throw new Error(`${r.status} ${await r.text()}`); return r.json(); };

async function main() {
  db("DELETE FROM app.application WHERE slug IN ('eingang-extern','genehmigung-weiterleitung')");
  const { token } = await j(await fetch(`${APPS}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: process.env.DEV_LOGIN_PASSWORD, provider: 'local' }) }));
  const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const post = async (p, b) => j(await fetch(`${APPS}${p}`, { method: 'POST', headers: auth, ...(b ? { body: JSON.stringify(b) } : {}) }));

  // ── App B: webhook receiver (infrastructure, through the API) ──
  const appB = (await post('/api/admin/apps', { slug: 'eingang-extern', name: 'EingangExtern' })).data.id;
  const recvAction = (await post(`/api/admin/apps/${appB}/actions`, { name: 'Eingang', config: { nodes: [
    { type: 'start', id: 'start', position: { x: 0, y: 0 } },
    { type: 'upsert_record', id: 'u', position: { x: 0, y: 1 }, collection: 'eingaenge', data: { titel: '${vars.titel}', betrag: '${vars.betrag}', quelle: 'weitergeleitet' } },
  ], edges: [{ id: 'e1', source: 'start', target: 'u', sourceHandle: 'out' }] } })).data.id;
  const tokenB = (await post(`/api/admin/actions/${recvAction}/webhook`)).data.webhookToken;
  const webhookUrl = `http://backend:3001/api/hooks/${tokenB}`;

  // ── AI BUILDS app A (approval with forwarding to app B) ──
  const appA = (await post('/api/admin/apps', { slug: 'genehmigung-weiterleitung', name: 'GenehmigungWeiterleitung' })).data.id;
  const buildPrompt = `Baue in dieser App eine Genehmigung mit Weiterleitung.
1) Seite "Antrag stellen" (slug "antrag-stellen"): record-form fuer Collection "antraege", Felder titel (text, pflicht), betrag (number, pflicht).
2) Lege mit create_action eine Action "Weiterleiten" an, die ZWEI Schritte macht: (a) upsert_record setzt den Antrag (recordKey aus params) auf status "genehmigt"; (b) http_request (POST, Header Content-Type application/json) leitet ihn an die URL ${webhookUrl} weiter, body { "titel": "\${params.titel}", "betrag": "\${params.betrag}" }.
3) Seite "Übersicht" (slug "uebersicht"): table mit Datenquelle record/antraege und Zeilenaktion "Weiterleiten", die record_key, titel und betrag als params uebergibt.`;
  const build = (await post(`/api/admin/ai-agent/chat`, { appId: appA, messages: [{ role: 'user', content: buildPrompt }] })).data;
  console.log(`[BAU]  Tools: ${build.toolCalls.map((c) => c.name).join(' → ')}`);
  const fwdAction = Number(db(`SELECT id FROM app.application_action WHERE app_id=${appA} ORDER BY id DESC LIMIT 1`));
  const builtHttp = db(`SELECT count(*) FROM app.application_action WHERE app_id=${appA} AND config::text LIKE '%http_request%'`) === '1';

  // ── AI USES: submit request + forward ──
  const tools = [
    { type: 'function', function: { name: 'submit_antrag', description: 'Stellt einen Antrag.', parameters: { type: 'object', properties: { titel: { type: 'string' }, betrag: { type: 'number' } }, required: ['titel', 'betrag'] } } },
    { type: 'function', function: { name: 'forward_antrag', description: 'Genehmigt und leitet den Antrag weiter. recordKey MUSS der von submit_antrag zurueckgegebene record_key sein.', parameters: { type: 'object', properties: { recordKey: { type: 'string' }, titel: { type: 'string' }, betrag: { type: 'number' } }, required: ['recordKey', 'titel', 'betrag'] } } },
  ];
  const handlers = {
    submit_antrag: async (a) => j(await fetch(`${APPS}/api/apps/${appA}/records/antraege`, { method: 'POST', headers: auth, body: JSON.stringify({ data: { titel: a.titel, betrag: a.betrag } }) })).then((r) => ({ ok: true, recordKey: r.data.recordKey })),
    forward_antrag: async (a) => j(await fetch(`${APPS}/api/apps/${appA}/actions/${fwdAction}/run`, { method: 'POST', headers: auth, body: JSON.stringify({ params: { recordKey: a.recordKey, titel: a.titel, betrag: String(a.betrag) } }) })).then((r) => ({ status: r.data.status })),
  };
  const task = 'Erfasse zuerst mit submit_antrag einen Antrag "Dienstreise Berlin" mit Betrag 800 — du bekommst einen record_key zurueck. Rufe DANN forward_antrag mit GENAU diesem record_key (plus titel und betrag) auf, um ihn zu genehmigen und weiterzuleiten. Bestaetige in einem Satz.';
  const messages = [{ role: 'system', content: 'Du bedienst die Genehmigung ausschliesslich ueber die Tools. Erfinde nichts.' }, { role: 'user', content: task }];
  const calls = [];
  for (let i = 0; i < 8; i++) {
    const data = await j(await fetch(OPENAI, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${KEY}` }, body: JSON.stringify({ model: MODEL, messages, tools, tool_choice: 'auto' }) }));
    const msg = data.choices[0].message;
    messages.push(msg);
    if (!msg.tool_calls?.length) { console.log(`[NUTZUNG] Tools: ${calls.join(' → ')}`); console.log(`[NUTZUNG] Antwort: ${msg.content}`); break; }
    for (const tc of msg.tool_calls) { calls.push(tc.function.name); messages.push({ role: 'tool', tool_call_id: tc.id, content: JSON.stringify(await handlers[tc.function.name](JSON.parse(tc.function.arguments || '{}'))) }); }
  }

  const statusA = db(`SELECT status::text FROM ${collectionTable(db, appA)} WHERE titel::text='Dienstreise Berlin' ORDER BY _erstellt DESC, record_key DESC LIMIT 1`);
  const titelB = db(`SELECT titel::text FROM ${collectionTable(db, appB, 'eingaenge')} ORDER BY _erstellt DESC, record_key DESC LIMIT 1`);
  console.log('\n── Akzeptanz (KI baut + nutzt ausgehende App-zu-App-Integration) ──');
  console.log(`AC1 (KI baute http_request-Action):    ${builtHttp ? '✅' : '❌'}`);
  console.log(`AC3 (App A genehmigt):                 ${statusA === 'genehmigt' ? '✅' : '❌'} (${statusA})`);
  console.log(`AC4 (App B empfing weitergeleitet):    ${titelB === 'Dienstreise Berlin' ? '✅' : '❌'} (${titelB})`);
  process.exit(builtHttp && statusA === 'genehmigt' && titelB === 'Dienstreise Berlin' ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
