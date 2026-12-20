#!/usr/bin/env node
// T10 · End-to-end AI: the AI BUILDS an app that reads a document image into structured fields
// via vision LLM (ai_vision_extract), AND triggers the extraction. The binary upload of the receipt is
// infrastructure (an AI cannot hold bytes); the AI builds the extraction logic + triggers it.
//
//   set -a; . ../../.env; set +a; node t10-end-to-end-ki.mjs
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { collectionTable } from '../lib/collection-table.mjs';

const APPS = process.env.APPS_URL ?? 'http://localhost:8081';
const OPENAI = `${process.env.APPS_AI_BASE_URL ?? 'https://api.openai.com/v1'}/chat/completions`;
const KEY = process.env.APPS_AI_API_KEY;
const MODEL = process.env.AI_MODEL ?? 'gpt-4o-mini';
const SLUG = 'ki-dokument';
const db = (sql) => execFileSync('docker', ['exec', 'morfira-db', 'psql', '-U', 'morfira', '-d', 'morfira', '-tAc', sql], { encoding: 'utf8' }).trim();
const j = async (r) => { if (!r.ok) throw new Error(`${r.status} ${await r.text()}`); return r.json(); };

function makeImage() {
  execFileSync('python3', ['-c', `from PIL import Image, ImageDraw
img = Image.new('RGB', (640, 360), 'white'); d = ImageDraw.Draw(img); y = 30
for ln in ['RECHNUNG','','Lieferant: ACME GmbH','Rechnungsnummer: R-2026-0042','Betrag: 1299 EUR','Datum: 15.07.2026']:
    d.text((40, y), ln, fill='black'); y += 45
img.save('/tmp/rechnung.png')`]);
  return readFileSync('/tmp/rechnung.png');
}

const BUILD_PROMPT = `Baue eine Dokumenten-Verarbeitung in dieser App. Lege mit create_action eine Action "Auslesen" an mit ZWEI Schritten:
(a) ai_vision_extract: { "resourceId": "\${params.resourceId}", "schema": { "lieferant": "string", "betrag": "number", "datum": "date" }, "resultKey": "ext" }
(b) upsert_record: collection "dokumente", recordKey \${params.recordKey}, data { "lieferant": "\${vars.ext.lieferant}", "betrag": "\${vars.ext.betrag}", "datum": "\${vars.ext.datum}" }`;

async function main() {
  db(`DELETE FROM app.application WHERE slug='${SLUG}'`);
  const { token } = await j(await fetch(`${APPS}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: process.env.DEV_LOGIN_PASSWORD, provider: 'local' }) }));
  const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const appId = (await j(await fetch(`${APPS}/api/admin/apps`, { method: 'POST', headers: auth, body: JSON.stringify({ slug: SLUG, name: 'KIDokument' }) }))).data.id;

  // ── AI BUILDS the vision extraction action ──
  const build = (await j(await fetch(`${APPS}/api/admin/ai-agent/chat`, { method: 'POST', headers: auth, body: JSON.stringify({ appId, messages: [{ role: 'user', content: BUILD_PROMPT }] }) }))).data;
  console.log(`[BAU]  Tools: ${build.toolCalls.map((c) => c.name).join(' → ')}`);
  const actionId = Number(db(`SELECT id FROM app.application_action WHERE app_id=${appId} ORDER BY id DESC LIMIT 1`));
  const builtVision = db(`SELECT count(*) FROM app.application_action WHERE app_id=${appId} AND config::text LIKE '%ai_vision_extract%'`) === '1';

  // ── Infrastructure: upload receipt + record (binary — by the harness) ──
  const up = await j(await fetch(`${APPS}/api/apps/${appId}/resources?filename=rechnung.png`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'image/png' }, body: makeImage() }));
  const resourceId = up.data.id;
  const recordKey = (await j(await fetch(`${APPS}/api/apps/${appId}/records/dokumente`, { method: 'POST', headers: auth, body: JSON.stringify({ data: { dateiname: 'rechnung.png', resource_id: String(resourceId) } }) }))).data.recordKey;

  // ── AI USES: have the receipt extracted ──
  const tools = [{ type: 'function', function: { name: 'beleg_auslesen', description: 'Laesst den hochgeladenen Beleg per Vision-LLM auslesen.', parameters: { type: 'object', properties: { recordKey: { type: 'string' }, resourceId: { type: 'string' } }, required: ['recordKey', 'resourceId'] } } }];
  const handlers = { beleg_auslesen: async (a) => j(await fetch(`${APPS}/api/apps/${appId}/actions/${actionId}/run`, { method: 'POST', headers: auth, body: JSON.stringify({ params: { recordKey: a.recordKey, resourceId: a.resourceId } }) })).then((r) => ({ status: r.data.status })) };
  const task = `Es wurde ein Beleg hochgeladen (recordKey "${recordKey}", resourceId "${resourceId}"). Lass ihn mit beleg_auslesen auslesen und bestaetige in einem Satz.`;
  const messages = [{ role: 'system', content: 'Du bedienst die App ausschliesslich ueber die Tools.' }, { role: 'user', content: task }];
  const calls = [];
  for (let i = 0; i < 6; i++) {
    const data = await j(await fetch(OPENAI, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${KEY}` }, body: JSON.stringify({ model: MODEL, messages, tools, tool_choice: 'auto' }) }));
    const msg = data.choices[0].message;
    messages.push(msg);
    if (!msg.tool_calls?.length) { console.log(`[NUTZUNG] Tools: ${calls.join(' → ')}`); console.log(`[NUTZUNG] Antwort: ${msg.content}`); break; }
    for (const tc of msg.tool_calls) { calls.push(tc.function.name); messages.push({ role: 'tool', tool_call_id: tc.id, content: JSON.stringify(await handlers[tc.function.name](JSON.parse(tc.function.arguments || '{}'))) }); }
  }

  const lief = db(`SELECT lieferant::text FROM ${collectionTable(db, appId)} ORDER BY _erstellt DESC, record_key DESC LIMIT 1`);
  const betrag = db(`SELECT betrag::text FROM ${collectionTable(db, appId)} ORDER BY _erstellt DESC, record_key DESC LIMIT 1`);
  const datum = db(`SELECT datum::text FROM ${collectionTable(db, appId)} ORDER BY _erstellt DESC, record_key DESC LIMIT 1`);
  console.log('\n── Akzeptanz (KI baut eine Dokument-lesende App + bedient sie) ──');
  console.log(`AC1 (KI baute ai_vision_extract-Action): ${builtVision ? '✅' : '❌'}`);
  console.log(`AC3 Lieferant = ACME GmbH:               ${lief === 'ACME GmbH' ? '✅' : '❌'} (${lief})`);
  console.log(`AC3 Betrag = 1299:                       ${betrag === '1299' ? '✅' : '❌'} (${betrag})`);
  console.log(`AC3 Datum ~ 2026:                        ${(datum || '').includes('2026') ? '✅' : '❌'} (${datum})`);
  process.exit(builtVision && lief === 'ACME GmbH' && betrag === '1299' && (datum || '').includes('2026') ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
