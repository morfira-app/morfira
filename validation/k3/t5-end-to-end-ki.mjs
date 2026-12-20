#!/usr/bin/env node
// T5 · End-to-end AI: the AI BUILDS an event-driven automation (create_action with webhook:true —
// an inbound POST creates automatically + branches + notifies) AND forwards incoming requests to
// the webhook (incoming_request tool POSTs to /api/hooks/<token>). No button, no login.
//
//   set -a; . ../../.env; set +a; node t5-end-to-end-ki.mjs
import { execFileSync } from 'node:child_process';
import { collectionTable } from '../lib/collection-table.mjs';
import { webhookTokenOf } from '../lib/webhook-token.mjs';

const APPS = process.env.APPS_URL ?? 'http://localhost:8081';
const OPENAI = `${process.env.APPS_AI_BASE_URL ?? 'https://api.openai.com/v1'}/chat/completions`;
const KEY = process.env.APPS_AI_API_KEY;
const MODEL = process.env.AI_MODEL ?? 'gpt-4o-mini';
const SLUG = 'webhook-eingang';
const db = (sql) => execFileSync('docker', ['exec', process.env.DB_CONTAINER ?? 'morfira-db', 'psql', '-U', 'morfira', '-d', 'morfira', '-tAc', sql], { encoding: 'utf8' }).trim();
const j = async (r) => { if (!r.ok) throw new Error(`${r.status} ${await r.text()}`); return r.json(); };

const BUILD_PROMPT = `Baue einen automatischen Antrags-Eingang per Webhook in dieser App.
1) Lege mit create_action (webhook: true) eine Action "Auto-Eingang" an, die den eingehenden POST-Body
   (Felder titel und betrag) als \${vars.titel}/\${vars.betrag} liest, einen Datensatz in der Collection
   "antraege" ANLEGT (upsert_record ohne recordKey, data aus \${vars.*}) und nach Betrag VERZWEIGT:
   betrag <= 1000 → status "auto-genehmigt" + notify(success, "Eingang automatisch genehmigt");
   sonst → status "manuelle-pruefung" + notify(warning, "Eingang braucht manuelle Pruefung").
2) Seite "Übersicht" (slug "uebersicht"): eine table mit Datenquelle record/antraege.`;

async function main() {
  db(`DELETE FROM app.application WHERE slug='${SLUG}'`);
  const { token } = await j(await fetch(`${APPS}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: process.env.DEV_LOGIN_PASSWORD, provider: 'local' }) }));
  const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

  // ── 1) AI BUILDS the webhook automation ──
  const appId = (await j(await fetch(`${APPS}/api/admin/apps`, { method: 'POST', headers: auth, body: JSON.stringify({ slug: SLUG, name: 'WebhookEingang' }) }))).data.id;
  const build = (await j(await fetch(`${APPS}/api/admin/ai-agent/chat`, { method: 'POST', headers: auth, body: JSON.stringify({ appId, messages: [{ role: 'user', content: BUILD_PROMPT }] }) }))).data;
  console.log(`[BAU]  Tools: ${build.toolCalls.map((c) => c.name).join(' → ')}`);

  // The token exists only as a hash (ADR 0179) — generate a fresh one instead of reading it from the table.
  const webhookToken = await webhookTokenOf(APPS, auth, db, appId);
  const builtWebhook = webhookToken.length > 10;

  // ── 2) AI forwards incoming requests to the webhook (external channel) ──
  const tools = [
    { type: 'function', function: { name: 'incoming_request', description: 'Leitet einen eingehenden Antrag an den Webhook-Eingang der App weiter.', parameters: { type: 'object', properties: { titel: { type: 'string' }, betrag: { type: 'number' } }, required: ['titel', 'betrag'] } } },
  ];
  const handlers = {
    incoming_request: async (a) => j(await fetch(`${APPS}/api/hooks/${webhookToken}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ titel: a.titel, betrag: a.betrag }) })).then((r) => ({ status: r.data.status })),
  };

  const task = 'Es treffen zwei Antraege ein: "Bueromaterial" mit Betrag 500 und "Dienstwagen" mit Betrag 5000. Leite beide ueber incoming_request an den Eingang weiter und melde, dass beide angenommen wurden.';
  const messages = [{ role: 'system', content: 'Du leitest eingehende Antraege ausschliesslich ueber das Tool weiter. Erfinde nichts.' }, { role: 'user', content: task }];
  const calls = [];
  for (let i = 0; i < 8; i++) {
    const data = await j(await fetch(OPENAI, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${KEY}` }, body: JSON.stringify({ model: MODEL, messages, tools, tool_choice: 'auto' }) }));
    const msg = data.choices[0].message;
    messages.push(msg);
    if (!msg.tool_calls?.length) { console.log(`[NUTZUNG] Tools: ${calls.join(' → ')}`); console.log(`[NUTZUNG] Antwort: ${msg.content}`); break; }
    for (const tc of msg.tool_calls) { calls.push(tc.function.name); messages.push({ role: 'tool', tool_call_id: tc.id, content: JSON.stringify(await handlers[tc.function.name](JSON.parse(tc.function.arguments || '{}'))) }); }
  }

  const statusLow = db(`SELECT status::text FROM ${collectionTable(db, appId)} WHERE titel::text='Bueromaterial'`);
  const statusHigh = db(`SELECT status::text FROM ${collectionTable(db, appId)} WHERE titel::text='Dienstwagen'`);
  const notifs = Number(db(`SELECT count(*) FROM app.application_notification WHERE app_id=${appId}`));
  console.log('\n── Akzeptanz (KI baut Webhook-Automatik, externe Eingaenge verarbeiten automatisch) ──');
  console.log(`AC1 (KI baute webhook-Action + Token):  ${builtWebhook ? '✅' : '❌'}`);
  console.log(`AC3a (Eingang 500 → auto-genehmigt):    ${statusLow === 'auto-genehmigt' ? '✅' : '❌'} (${statusLow})`);
  console.log(`AC3b (Eingang 5000 → manuelle-pruefung):${statusHigh === 'manuelle-pruefung' ? '✅' : '❌'} (${statusHigh})`);
  console.log(`AC4 (2 Benachrichtigungen):             ${notifs === 2 ? '✅' : '❌'} (${notifs})`);
  const ok = builtWebhook && statusLow === 'auto-genehmigt' && statusHigh === 'manuelle-pruefung' && notifs === 2;
  process.exit(ok ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
