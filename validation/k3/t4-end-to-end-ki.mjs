#!/usr/bin/env node
// T4 · End-to-end AI: the AI BUILDS a branching workflow in which EVERY branch does SEVERAL steps
// (set status AND notify, notify step) and USES both branches through the real API.
//
//   set -a; . ../../.env; set +a; node t4-end-to-end-ki.mjs
import { execFileSync } from 'node:child_process';
import { collectionTable } from '../lib/collection-table.mjs';

const APPS = process.env.APPS_URL ?? 'http://localhost:8081';
const OPENAI = `${process.env.APPS_AI_BASE_URL ?? 'https://api.openai.com/v1'}/chat/completions`;
const KEY = process.env.APPS_AI_API_KEY;
const MODEL = process.env.AI_MODEL ?? 'gpt-4o-mini';
const SLUG = 'genehmigung-benachrichtigung';
const db = (sql) => execFileSync('docker', ['exec', 'morfira-db', 'psql', '-U', 'morfira', '-d', 'morfira', '-tAc', sql], { encoding: 'utf8' }).trim();
const j = async (r) => { if (!r.ok) throw new Error(`${r.status} ${await r.text()}`); return r.json(); };

const BUILD_PROMPT = `Baue eine betragsabhängige Genehmigung MIT Benachrichtigung in dieser App.
1) Seite "Antrag stellen" (slug "antrag-stellen"): record-form fuer Collection "antraege", Felder titel (text, pflicht), betrag (number, pflicht).
2) Lege mit create_action eine Action "Pruefen" an, die VERZWEIGT (condition betrag <= 1000):
   - then (<=1000): setze status "auto-genehmigt" UND erzeuge eine notify-Benachrichtigung (level success, title "Antrag automatisch genehmigt").
   - else (>1000): setze status "manuelle-pruefung" UND erzeuge eine notify-Benachrichtigung (level warning, title "Antrag braucht manuelle Pruefung").
   Jeder Zweig hat also ZWEI Steps (upsert_record + notify).
3) Seite "Übersicht" (slug "uebersicht"): table mit Datenquelle record/antraege und Zeilenaktion "Pruefen", die record_key UND betrag uebergibt.`;

async function main() {
  db(`DELETE FROM app.application WHERE slug='${SLUG}'`);
  const { token } = await j(await fetch(`${APPS}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: process.env.DEV_LOGIN_PASSWORD, provider: 'local' }) }));
  const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

  const appId = (await j(await fetch(`${APPS}/api/admin/apps`, { method: 'POST', headers: auth, body: JSON.stringify({ slug: SLUG, name: 'GenehmigungBenachrichtigung' }) }))).data.id;
  const build = (await j(await fetch(`${APPS}/api/admin/ai-agent/chat`, { method: 'POST', headers: auth, body: JSON.stringify({ appId, messages: [{ role: 'user', content: BUILD_PROMPT }] }) }))).data;
  console.log(`[BAU]  Tools: ${build.toolCalls.map((c) => c.name).join(' → ')}`);

  const actionId = Number(db(`SELECT id FROM app.application_action WHERE app_id=${appId} ORDER BY id DESC LIMIT 1`));
  const notifySteps = Number(db(`SELECT count(*) FROM app.application_action WHERE app_id=${appId} AND config::text LIKE '%"notify"%'`));

  const tools = [
    { type: 'function', function: { name: 'submit_antrag', description: 'Stellt einen Antrag mit Betrag.', parameters: { type: 'object', properties: { titel: { type: 'string' }, betrag: { type: 'number' } }, required: ['titel', 'betrag'] } } },
    { type: 'function', function: { name: 'pruefe_antrag', description: 'Prüft den Antrag (verzweigt + benachrichtigt).', parameters: { type: 'object', properties: { recordKey: { type: 'string' }, betrag: { type: 'number' } }, required: ['recordKey', 'betrag'] } } },
  ];
  const handlers = {
    submit_antrag: async (a) => j(await fetch(`${APPS}/api/apps/${appId}/records/antraege`, { method: 'POST', headers: auth, body: JSON.stringify({ data: { titel: a.titel, betrag: a.betrag } }) })).then((r) => ({ ok: true, recordKey: r.data.recordKey, betrag: a.betrag })),
    pruefe_antrag: async (a) => j(await fetch(`${APPS}/api/apps/${appId}/actions/${actionId}/run`, { method: 'POST', headers: auth, body: JSON.stringify({ params: { recordKey: a.recordKey, betrag: String(a.betrag) } }) })).then((r) => ({ status: r.data.status })),
  };

  const task = 'Stelle zwei Antraege: "Bueromaterial" mit Betrag 500 und "Dienstwagen" mit Betrag 5000. Pruefe danach beide ueber ihren record_key und Betrag. Nenne die Status.';
  const messages = [{ role: 'system', content: 'Du bedienst die Genehmigung ausschliesslich ueber die Tools. Erfinde nichts.' }, { role: 'user', content: task }];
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
  const notifs = db(`SELECT level FROM app.application_notification WHERE app_id=${appId} ORDER BY level`).split('\n').filter(Boolean);
  console.log('\n── Akzeptanz (KI baut mehrstufige Zweige mit Benachrichtigung) ──');
  console.log(`AC1 (KI baute condition + notify-Steps):  ${notifySteps >= 1 ? '✅' : '❌'}`);
  console.log(`AC3a (500 → auto-genehmigt):              ${statusLow === 'auto-genehmigt' ? '✅' : '❌'} (${statusLow})`);
  console.log(`AC3b (5000 → manuelle-pruefung):          ${statusHigh === 'manuelle-pruefung' ? '✅' : '❌'} (${statusHigh})`);
  console.log(`AC4 (2 Benachrichtigungen success+warning): ${notifs.includes('success') && notifs.includes('warning') ? '✅' : '❌'} (${notifs.join(',')})`);
  const ok = notifySteps >= 1 && statusLow === 'auto-genehmigt' && statusHigh === 'manuelle-pruefung' && notifs.includes('success') && notifs.includes('warning');
  process.exit(ok ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
