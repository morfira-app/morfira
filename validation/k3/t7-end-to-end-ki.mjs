#!/usr/bin/env node
// T7 · End-to-end AI (the self-reference): the AI BUILDS an app that ITSELF uses an LLM
// (ai_generate categorizes a free-text request) AND uses it. An AI builds an AI-using app.
//
//   set -a; . ../../.env; set +a; node t7-end-to-end-ki.mjs
import { execFileSync } from 'node:child_process';
import { collectionTable } from '../lib/collection-table.mjs';

const APPS = process.env.APPS_URL ?? 'http://localhost:8081';
const OPENAI = `${process.env.APPS_AI_BASE_URL ?? 'https://api.openai.com/v1'}/chat/completions`;
const KEY = process.env.APPS_AI_API_KEY;
const MODEL = process.env.AI_MODEL ?? 'gpt-4o-mini';
const SLUG = 'ki-kategorisierung';
const db = (sql) => execFileSync('docker', ['exec', 'morfira-db', 'psql', '-U', 'morfira', '-d', 'morfira', '-tAc', sql], { encoding: 'utf8' }).trim();
const j = async (r) => { if (!r.ok) throw new Error(`${r.status} ${await r.text()}`); return r.json(); };

const BUILD_PROMPT = `Baue eine KI-Kategorisierung in dieser App.
1) Seite "Antrag stellen" (slug "antrag-stellen"): record-form fuer Collection "antraege", Felder titel (text, pflicht), beschreibung (textarea, pflicht).
2) Lege mit create_action eine Action "Kategorisieren" an mit ZWEI Schritten: (a) ein ai_generate-Step, dessen prompt EXAKT so lauten muss: "Antworte mit GENAU einem dieser Woerter und sonst nichts: IT, Reise, Material, Sonstiges. Text: \${params.beschreibung}" (resultKey "kat", maxTokens 5, temperature 0); (b) upsert_record schreibt den Antrag (recordKey aus params) ins Feld kategorie = \${vars.kat}.
3) Seite "Übersicht" (slug "uebersicht"): table mit Datenquelle record/antraege und Zeilenaktion "Kategorisieren", die record_key UND beschreibung als params uebergibt.`;

async function main() {
  db(`DELETE FROM app.application WHERE slug='${SLUG}'`);
  const { token } = await j(await fetch(`${APPS}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: process.env.DEV_LOGIN_PASSWORD, provider: 'local' }) }));
  const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

  // ── AI BUILDS the AI-using app ──
  const appId = (await j(await fetch(`${APPS}/api/admin/apps`, { method: 'POST', headers: auth, body: JSON.stringify({ slug: SLUG, name: 'KIKategorisierung' }) }))).data.id;
  const build = (await j(await fetch(`${APPS}/api/admin/ai-agent/chat`, { method: 'POST', headers: auth, body: JSON.stringify({ appId, messages: [{ role: 'user', content: BUILD_PROMPT }] }) }))).data;
  console.log(`[BAU]  Tools: ${build.toolCalls.map((c) => c.name).join(' → ')}`);
  const actionId = Number(db(`SELECT id FROM app.application_action WHERE app_id=${appId} ORDER BY id DESC LIMIT 1`));
  const builtAi = db(`SELECT count(*) FROM app.application_action WHERE app_id=${appId} AND config::text LIKE '%ai_generate%'`) === '1';

  // ── AI USES: submit two free-text requests + have them categorized ──
  const tools = [
    { type: 'function', function: { name: 'submit_antrag', description: 'Stellt einen Antrag mit Freitext.', parameters: { type: 'object', properties: { titel: { type: 'string' }, beschreibung: { type: 'string' } }, required: ['titel', 'beschreibung'] } } },
    { type: 'function', function: { name: 'kategorisiere', description: 'Laesst den Antrag vom LLM kategorisieren. recordKey + beschreibung des Antrags uebergeben.', parameters: { type: 'object', properties: { recordKey: { type: 'string' }, beschreibung: { type: 'string' } }, required: ['recordKey', 'beschreibung'] } } },
  ];
  const handlers = {
    submit_antrag: async (a) => j(await fetch(`${APPS}/api/apps/${appId}/records/antraege`, { method: 'POST', headers: auth, body: JSON.stringify({ data: { titel: a.titel, beschreibung: a.beschreibung } }) })).then((r) => ({ ok: true, recordKey: r.data.recordKey })),
    kategorisiere: async (a) => j(await fetch(`${APPS}/api/apps/${appId}/actions/${actionId}/run`, { method: 'POST', headers: auth, body: JSON.stringify({ params: { recordKey: a.recordKey, beschreibung: a.beschreibung } }) })).then((r) => ({ status: r.data.status })),
  };
  const task = 'Erfasse zwei Antraege und lass sie dann kategorisieren (nutze je den record_key aus submit_antrag): (1) titel "Laptop", beschreibung "Mein Laptop ist defekt und muss dringend ersetzt werden."; (2) titel "Konferenz", beschreibung "Ich beantrage eine Dienstreise nach Berlin zur Fachkonferenz.". Bestaetige in einem Satz.';
  const messages = [{ role: 'system', content: 'Du bedienst die App ausschliesslich ueber die Tools. Erfinde nichts.' }, { role: 'user', content: task }];
  const calls = [];
  for (let i = 0; i < 10; i++) {
    const data = await j(await fetch(OPENAI, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${KEY}` }, body: JSON.stringify({ model: MODEL, messages, tools, tool_choice: 'auto' }) }));
    const msg = data.choices[0].message;
    messages.push(msg);
    if (!msg.tool_calls?.length) { console.log(`[NUTZUNG] Tools: ${calls.join(' → ')}`); console.log(`[NUTZUNG] Antwort: ${msg.content}`); break; }
    for (const tc of msg.tool_calls) { calls.push(tc.function.name); messages.push({ role: 'tool', tool_call_id: tc.id, content: JSON.stringify(await handlers[tc.function.name](JSON.parse(tc.function.arguments || '{}'))) }); }
  }

  const katIT = db(`SELECT kategorie::text FROM ${collectionTable(db, appId)} WHERE titel::text='Laptop'`);
  const katReise = db(`SELECT kategorie::text FROM ${collectionTable(db, appId)} WHERE titel::text='Konferenz'`);
  console.log('\n── Akzeptanz (KI baut eine KI-nutzende App + bedient sie) ──');
  console.log(`AC1 (KI baute ai_generate-Action):  ${builtAi ? '✅' : '❌'}`);
  console.log(`AC3a (Laptop → IT, vom LLM):        ${katIT === 'IT' ? '✅' : '❌'} (${katIT})`);
  console.log(`AC3b (Konferenz → Reise, vom LLM):  ${katReise === 'Reise' ? '✅' : '❌'} (${katReise})`);
  process.exit(builtAi && katIT === 'IT' && katReise === 'Reise' ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
