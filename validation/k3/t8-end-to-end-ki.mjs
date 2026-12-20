#!/usr/bin/env node
// T8 · End-to-end AI: the AI BUILDS an app that uses ai_extract to pull structured fields from a free text
// (query → ai_extract → upsert_record) AND uses it. The app "understands" a message.
//
//   set -a; . ../../.env; set +a; node t8-end-to-end-ki.mjs
import { execFileSync } from 'node:child_process';
import { collectionTable } from '../lib/collection-table.mjs';

const APPS = process.env.APPS_URL ?? 'http://localhost:8081';
const OPENAI = `${process.env.APPS_AI_BASE_URL ?? 'https://api.openai.com/v1'}/chat/completions`;
const KEY = process.env.APPS_AI_API_KEY;
const MODEL = process.env.AI_MODEL ?? 'gpt-4o-mini';
const SLUG = 'ki-extraktion';
const db = (sql) => execFileSync('docker', ['exec', 'morfira-db', 'psql', '-U', 'morfira', '-d', 'morfira', '-tAc', sql], { encoding: 'utf8' }).trim();
const j = async (r) => { if (!r.ok) throw new Error(`${r.status} ${await r.text()}`); return r.json(); };

// Since app schemas phase 3 (Apps ADR 0211) every collection is a table `<dbSchema>.<collection>`
// and comes into being only explicitly (O1) — the instruction therefore names the schema and the creation.
const buildPrompt = (dbSchema) => `Baue eine KI-Feldextraktion in dieser App.
0) Lege mit define_collection die Collection "antraege" an: Felder text (text, pflicht), antragsteller (text), betrag (number), faellig_am (date).
1) Seite "Antrag stellen" (slug "antrag-stellen"): record-form fuer Collection "antraege", Feld text (textarea, pflicht).
2) Lege mit create_action eine Action "Extrahieren" an mit DREI Schritten in Reihe:
   (a) query: { "query": "SELECT text FROM ${dbSchema}.antraege WHERE record_key = \${params.recordKey}", "resultKey": "src" }
   (b) ai_extract: { "sourceKey": "src", "textColumn": "text", "schema": { "antragsteller": "string", "betrag": "number", "faellig_am": "date" }, "resultKey": "ext" }
   (c) upsert_record: recordKey \${params.recordKey}, data { "antragsteller": "\${vars.ext.0.antragsteller}", "betrag": "\${vars.ext.0.betrag}", "faellig_am": "\${vars.ext.0.faellig_am}" }
3) Seite "Übersicht" (slug "uebersicht"): table mit Datenquelle record/antraege und Zeilenaktion "Extrahieren", die record_key uebergibt.`;

const TEXT = 'Hiermit beantrage ich, Erika Mustermann, die Anschaffung eines neuen Laptops im Wert von 1299 Euro, benoetigt bis spaetestens 15.07.2026.';

async function main() {
  db(`DELETE FROM app.application WHERE slug='${SLUG}'`);
  const { token } = await j(await fetch(`${APPS}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: process.env.DEV_LOGIN_PASSWORD, provider: 'local' }) }));
  const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

  const created = (await j(await fetch(`${APPS}/api/admin/apps`, { method: 'POST', headers: auth, body: JSON.stringify({ slug: SLUG, name: 'KIExtraktion' }) }))).data;
  const appId = created.id;
  const build = (await j(await fetch(`${APPS}/api/admin/ai-agent/chat`, { method: 'POST', headers: auth, body: JSON.stringify({ appId, messages: [{ role: 'user', content: buildPrompt(created.dbSchema) }] }) }))).data;
  console.log(`[BAU]  Tools: ${build.toolCalls.map((c) => c.name).join(' → ')}`);
  const actionId = Number(db(`SELECT id FROM app.application_action WHERE app_id=${appId} ORDER BY id DESC LIMIT 1`));
  const builtExtract = db(`SELECT count(*) FROM app.application_action WHERE app_id=${appId} AND config::text LIKE '%ai_extract%'`) === '1';

  const tools = [
    { type: 'function', function: { name: 'submit_antrag', description: 'Reicht eine Freitext-Nachricht als Antrag ein.', parameters: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } } },
    { type: 'function', function: { name: 'extrahiere', description: 'Laesst die App die Felder aus dem Freitext extrahieren. recordKey aus submit_antrag.', parameters: { type: 'object', properties: { recordKey: { type: 'string' } }, required: ['recordKey'] } } },
  ];
  const handlers = {
    submit_antrag: async (a) => j(await fetch(`${APPS}/api/apps/${appId}/records/antraege`, { method: 'POST', headers: auth, body: JSON.stringify({ data: { text: a.text } }) })).then((r) => ({ ok: true, recordKey: r.data.recordKey })),
    extrahiere: async (a) => j(await fetch(`${APPS}/api/apps/${appId}/actions/${actionId}/run`, { method: 'POST', headers: auth, body: JSON.stringify({ params: { recordKey: a.recordKey } }) })).then((r) => ({ status: r.data.status })),
  };
  const task = `Reiche mit submit_antrag genau diese Nachricht ein: "${TEXT}". Du bekommst einen record_key zurueck. Rufe DANN extrahiere mit genau diesem record_key auf. Bestaetige in einem Satz.`;
  const messages = [{ role: 'system', content: 'Du bedienst die App ausschliesslich ueber die Tools. Erfinde nichts.' }, { role: 'user', content: task }];
  const calls = [];
  for (let i = 0; i < 8; i++) {
    const data = await j(await fetch(OPENAI, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${KEY}` }, body: JSON.stringify({ model: MODEL, messages, tools, tool_choice: 'auto' }) }));
    const msg = data.choices[0].message;
    messages.push(msg);
    if (!msg.tool_calls?.length) { console.log(`[NUTZUNG] Tools: ${calls.join(' → ')}`); console.log(`[NUTZUNG] Antwort: ${msg.content}`); break; }
    for (const tc of msg.tool_calls) { calls.push(tc.function.name); messages.push({ role: 'tool', tool_call_id: tc.id, content: JSON.stringify(await handlers[tc.function.name](JSON.parse(tc.function.arguments || '{}'))) }); }
  }

  const antraege = collectionTable(db, appId, 'antraege');
  const ast = db(`SELECT antragsteller::text FROM ${antraege} ORDER BY _erstellt DESC, record_key DESC LIMIT 1`);
  const betrag = db(`SELECT betrag::text FROM ${antraege} ORDER BY _erstellt DESC, record_key DESC LIMIT 1`);
  const datum = db(`SELECT faellig_am::text FROM ${antraege} ORDER BY _erstellt DESC, record_key DESC LIMIT 1`);
  console.log('\n── Akzeptanz (KI baut eine Freitext-verstehende App + bedient sie) ──');
  console.log(`AC1 (KI baute ai_extract-Action):       ${builtExtract ? '✅' : '❌'}`);
  console.log(`AC3 Antragsteller = Erika Mustermann:   ${ast === 'Erika Mustermann' ? '✅' : '❌'} (${ast})`);
  console.log(`AC3 Betrag = 1299:                      ${betrag === '1299' ? '✅' : '❌'} (${betrag})`);
  console.log(`AC3 Faellig_am ~ 2026-07:               ${(datum || '').includes('2026-07') ? '✅' : '❌'} (${datum})`);
  const ok = builtExtract && ast === 'Erika Mustermann' && betrag === '1299' && (datum || '').includes('2026-07');
  process.exit(ok ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
