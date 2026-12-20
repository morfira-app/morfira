#!/usr/bin/env node
// T3 · End-to-end AI: the AI BUILDS a BRANCHING workflow (amount-dependent approval — a
// condition decides between two statuses) with create_action(then/else) AND USES both branches
// through the real API. No browser.
//
//   set -a; . ../../.env; set +a; node t3-end-to-end-ki.mjs
import { execFileSync } from 'node:child_process';
import { collectionTable } from '../lib/collection-table.mjs';

const APPS = process.env.APPS_URL ?? 'http://localhost:8081';
const OPENAI = `${process.env.APPS_AI_BASE_URL ?? 'https://api.openai.com/v1'}/chat/completions`;
const KEY = process.env.APPS_AI_API_KEY;
const MODEL = process.env.AI_MODEL ?? 'gpt-4o-mini';
const SLUG = 'betragsgenehmigung';
const db = (sql) => execFileSync('docker', ['exec', 'morfira-db', 'psql', '-U', 'morfira', '-d', 'morfira', '-tAc', sql], { encoding: 'utf8' }).trim();
const j = async (r) => { if (!r.ok) throw new Error(`${r.status} ${await r.text()}`); return r.json(); };

const BUILD_PROMPT = `Baue eine betragsabhängige Genehmigung in dieser App.
1) Seite "Antrag stellen" (slug "antrag-stellen"): record-form fuer Collection "antraege", Felder titel (text, pflicht), betrag (number, pflicht).
2) Lege mit create_action eine Action "Pruefen" an, die VERZWEIGT: wenn betrag <= 1000, setze status "auto-genehmigt", sonst status "manuelle-pruefung" (condition mit then/else, upsert_record, recordKey aus params).
3) Seite "Übersicht" (slug "uebersicht"): table mit Datenquelle record/antraege und einer Zeilenaktion "Pruefen", die die Action ausfuehrt und record_key UND betrag der Zeile als params uebergibt.`;

async function main() {
  db(`DELETE FROM app.application WHERE slug='${SLUG}'`);
  const { token } = await j(await fetch(`${APPS}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: process.env.DEV_LOGIN_PASSWORD, provider: 'local' }) }));
  const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

  // ── 1) AI BUILDS the branching workflow ──
  const appId = (await j(await fetch(`${APPS}/api/admin/apps`, { method: 'POST', headers: auth, body: JSON.stringify({ slug: SLUG, name: 'Betragsgenehmigung' }) }))).data.id;
  const build = (await j(await fetch(`${APPS}/api/admin/ai-agent/chat`, { method: 'POST', headers: auth, body: JSON.stringify({ appId, messages: [{ role: 'user', content: BUILD_PROMPT }] }) }))).data;
  console.log(`[BAU]  Tools: ${build.toolCalls.map((c) => c.name).join(' → ')}`);

  const actionId = Number(db(`SELECT id FROM app.application_action WHERE app_id=${appId} ORDER BY id DESC LIMIT 1`));
  const hasCondition = db(`SELECT count(*) FROM app.application_action WHERE app_id=${appId} AND config::text LIKE '%"condition"%'`) === '1';

  // ── 2) AI USES both branches ──
  const tools = [
    { type: 'function', function: { name: 'submit_antrag', description: 'Stellt einen Antrag mit Betrag.', parameters: { type: 'object', properties: { titel: { type: 'string' }, betrag: { type: 'number' } }, required: ['titel', 'betrag'] } } },
    { type: 'function', function: { name: 'pruefe_antrag', description: 'Prüft den Antrag (verzweigt nach Betrag).', parameters: { type: 'object', properties: { recordKey: { type: 'string' }, betrag: { type: 'number' } }, required: ['recordKey', 'betrag'] } } },
  ];
  const created = {};
  const handlers = {
    submit_antrag: async (a) => { const r = await j(await fetch(`${APPS}/api/apps/${appId}/records/antraege`, { method: 'POST', headers: auth, body: JSON.stringify({ data: { titel: a.titel, betrag: a.betrag } }) })); created[a.titel] = r.data.recordKey; return { ok: true, recordKey: r.data.recordKey, betrag: a.betrag }; },
    pruefe_antrag: async (a) => j(await fetch(`${APPS}/api/apps/${appId}/actions/${actionId}/run`, { method: 'POST', headers: auth, body: JSON.stringify({ params: { recordKey: a.recordKey, betrag: String(a.betrag) } }) })).then((r) => ({ status: r.data.status })),
  };

  const task = 'Stelle zwei Antraege: "Bueromaterial" mit Betrag 500 und "Dienstwagen" mit Betrag 5000. Pruefe danach beide Antraege ueber ihren record_key und Betrag. Nenne die resultierenden Status.';
  const messages = [{ role: 'system', content: 'Du bedienst die betragsabhaengige Genehmigung ausschliesslich ueber die Tools. Erfinde nichts.' }, { role: 'user', content: task }];
  const calls = [];
  for (let i = 0; i < 10; i++) {
    const data = await j(await fetch(OPENAI, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${KEY}` }, body: JSON.stringify({ model: MODEL, messages, tools, tool_choice: 'auto' }) }));
    const msg = data.choices[0].message;
    messages.push(msg);
    if (!msg.tool_calls?.length) { console.log(`[NUTZUNG] Tools: ${calls.join(' → ')}`); console.log(`[NUTZUNG] Antwort: ${msg.content}`); break; }
    for (const tc of msg.tool_calls) { calls.push(tc.function.name); messages.push({ role: 'tool', tool_call_id: tc.id, content: JSON.stringify(await handlers[tc.function.name](JSON.parse(tc.function.arguments || '{}'))) }); }
  }

  const statusLow = db(`SELECT status::text FROM ${collectionTable(db, appId)} WHERE titel::text='Bueromaterial'`);
  const statusHigh = db(`SELECT status::text FROM ${collectionTable(db, appId)} WHERE titel::text='Dienstwagen'`);
  const pages = Number(db(`SELECT count(*) FROM app.application_page WHERE app_id=${appId}`));
  console.log('\n── Akzeptanz (KI baut UND nutzt einen VERZWEIGTEN Workflow) ──');
  console.log(`AC1 (KI baute Seiten + condition-Action): ${pages >= 2 && hasCondition ? '✅' : '❌'} (Seiten ${pages}, condition ${hasCondition})`);
  console.log(`AC3a (Betrag 500 → then-Zweig):           ${statusLow === 'auto-genehmigt' ? '✅' : '❌'} (${statusLow})`);
  console.log(`AC3b (Betrag 5000 → else-Zweig):          ${statusHigh === 'manuelle-pruefung' ? '✅' : '❌'} (${statusHigh})`);
  const ok = pages >= 2 && hasCondition && statusLow === 'auto-genehmigt' && statusHigh === 'manuelle-pruefung';
  process.exit(ok ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
