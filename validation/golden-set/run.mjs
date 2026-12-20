#!/usr/bin/env node
// GOLDEN-SET BREADTH: three FOREIGN domains (not visitor/request) × capability levels, each
// built by the AI (K2 via Morfira Core) and verified functionally and deterministically. Proves that the platform
// AND the NL→app agent generalize across domains + logic depths (not overfitted to the demo domains).
//
//   GS1 Warehouse management   — CRUD (T1 class)
//   GS2 Expense report         — amount-dependent branching (T3 class, webhook action)
//   GS3 Helpdesk ticket        — multi-step branch + notification (T4 class, webhook action)
//
//   node run.mjs
import { execFileSync } from 'node:child_process';
import { collectionTable } from '../lib/collection-table.mjs';
import { webhookTokenOf } from '../lib/webhook-token.mjs';

const APPS = process.env.APPS_URL ?? 'http://localhost:8081';
const db = (sql) => execFileSync('docker', ['exec', process.env.DB_CONTAINER ?? 'morfira-db', 'psql', '-U', 'morfira', '-d', 'morfira', '-tAc', sql], { encoding: 'utf8' }).trim();
const j = async (r) => { if (!r.ok) throw new Error(`${r.status} ${await r.text()}`); return r.json(); };

let pass = 0;
let fail = 0;
function check(name, ok, detail) {
  console.log(`${ok ? '✅' : '❌'} ${name}${detail ? ` (${detail})` : ''}`);
  ok ? pass++ : fail++;
}

let auth;
async function setup() {
  const { token } = await j(await fetch(`${APPS}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: process.env.DEV_LOGIN_PASSWORD, provider: 'local' }) }));
  auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const status = await j(await fetch(`${APPS}/api/admin/ai-agent/status`, { headers: auth }));
  if (!status.data?.configured) { console.error('✗ KI nicht konfiguriert.'); process.exit(2); }
}
async function freshApp(slug, name) {
  db(`DELETE FROM app.application WHERE slug='${slug}'`);
  return (await j(await fetch(`${APPS}/api/admin/apps`, { method: 'POST', headers: auth, body: JSON.stringify({ slug, name }) }))).data.id;
}
async function agentBuild(appId, prompt) {
  const r = (await j(await fetch(`${APPS}/api/admin/ai-agent/chat`, { method: 'POST', headers: auth, body: JSON.stringify({ appId, messages: [{ role: 'user', content: prompt }] }) }))).data;
  console.log(`   [KI baut] ${r.toolCalls.map((c) => c.name).join(', ')}`);
  return r;
}
async function hook(token, body) {
  return fetch(`${APPS}/api/hooks/${token}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
}
// The token exists only as a hash (ADR 0179) — generate a fresh one instead of reading it from the table.
const tokenOf = (appId) => webhookTokenOf(APPS, auth, db, appId);
const statusOf = (appId, coll, keyField, keyVal) => db(`SELECT status::text FROM ${collectionTable(db, appId, coll)} WHERE ${keyField}::text='${keyVal}' ORDER BY _erstellt DESC, record_key DESC LIMIT 1`);

async function gs1() {
  console.log('\n── GS1 · Lagerverwaltung (CRUD / T1-Klasse) ──');
  const appId = await freshApp('gs-lager', 'Lagerverwaltung');
  await agentBuild(appId, `In dieser Lagerverwaltung, baue zwei Seiten:
1) "Artikel erfassen" (slug "artikel-erfassen"): ein record-form fuer die Collection "artikel" mit Feldern name (text, pflicht), menge (number), lagerort (text).
2) "Bestand" (slug "bestand"): eine table mit Datenquelle { type: "record", collection: "artikel" }.
Lege die Seiten an und fuege die Elemente mit add_element hinzu.`);
  const pages = Number(db(`SELECT count(*) FROM app.application_page WHERE app_id=${appId}`));
  const hasForm = db(`SELECT count(*) FROM app.application_page_element WHERE app_id=${appId} AND element_type='record-form'`) !== '0';
  const hasTable = db(`SELECT count(*) FROM app.application_page_element WHERE app_id=${appId} AND element_type='table'`) !== '0';
  // Functional: record an item (through the record write path of the built collection)
  await j(await fetch(`${APPS}/api/apps/${appId}/records/artikel`, { method: 'POST', headers: auth, body: JSON.stringify({ data: { name: 'Bohrmaschine', menge: '5', lagerort: 'Regal A1' } }) }));
  const ort = db(`SELECT lagerort::text FROM ${collectionTable(db, appId, 'artikel')} WHERE name::text='Bohrmaschine'`);
  check('GS1.AC1 KI baute Erfassungs-Form + Bestands-Tabelle', pages >= 2 && hasForm && hasTable, `Seiten ${pages}, form ${hasForm}, table ${hasTable}`);
  check('GS1.AC2 Artikel erfasst + in der Collection lesbar', ort === 'Regal A1', `lagerort ${ort}`);
}

async function gs2() {
  console.log('\n── GS2 · Spesenabrechnung (betragsabhängige Verzweigung / T3-Klasse) ──');
  const appId = await freshApp('gs-spesen', 'Spesenabrechnung');
  await agentBuild(appId, `In dieser Spesen-App, lege mit create_action EINE Action "spese_pruefen" als Webhook an (webhook: true). Der eingehende POST-Body hat die Felder zweck und betrag.
Verzweige mit einem condition-Step auf \${vars.betrag} groesser als 100:
- WENN true (Betrag ueber 100): upsert_record in Collection "spesen" mit data { zweck: "\${vars.zweck}", betrag: "\${vars.betrag}", status: "pruefung" } (KEIN recordKey — fuegt einen neuen Datensatz ein).
- WENN false (Betrag bis 100): upsert_record in Collection "spesen" mit data { zweck: "\${vars.zweck}", betrag: "\${vars.betrag}", status: "genehmigt" } (KEIN recordKey).`);
  const hasCondition = db(`SELECT count(*) FROM app.application_action WHERE app_id=${appId} AND config::text LIKE '%"condition"%'`) !== '0';
  const token = await tokenOf(appId);
  if (token) { await hook(token, { zweck: 'Bahnticket', betrag: 50 }); await hook(token, { zweck: 'Hotel', betrag: 500 }); }
  const low = statusOf(appId, 'spesen', 'zweck', 'Bahnticket');
  const high = statusOf(appId, 'spesen', 'zweck', 'Hotel');
  check('GS2.AC1 KI baute eine verzweigende Webhook-Action', hasCondition && !!token, `condition ${hasCondition}, token ${!!token}`);
  check('GS2.AC2 Betrag 50 → genehmigt (false-Zweig)', low === 'genehmigt', low || '∅');
  check('GS2.AC3 Betrag 500 → pruefung (true-Zweig)', high === 'pruefung', high || '∅');
}

async function gs3() {
  console.log('\n── GS3 · Helpdesk-Ticket (mehrstufiger Zweig + Benachrichtigung / T4-Klasse) ──');
  const appId = await freshApp('gs-helpdesk', 'Helpdesk');
  await agentBuild(appId, `In dieser Helpdesk-App, lege mit create_action EINE Action "ticket_triage" als Webhook an (webhook: true). Der eingehende POST-Body hat die Felder titel und prioritaet.
Verzweige mit einem condition-Step auf \${vars.prioritaet} gleich "hoch":
- WENN true (Prioritaet hoch): ZWEI Steps in dieser Reihenfolge — (a) upsert_record in Collection "tickets" mit data { titel: "\${vars.titel}", prioritaet: "\${vars.prioritaet}", status: "eskaliert" } (KEIN recordKey); dann (b) notify mit level "warning", title "Ticket eskaliert", body "\${vars.titel}".
- WENN false: upsert_record in Collection "tickets" mit data { titel: "\${vars.titel}", prioritaet: "\${vars.prioritaet}", status: "offen" } (KEIN recordKey).`);
  const hasNotify = db(`SELECT count(*) FROM app.application_action WHERE app_id=${appId} AND config::text LIKE '%"notify"%'`) !== '0';
  const token = await tokenOf(appId);
  if (token) { await hook(token, { titel: 'Server down', prioritaet: 'hoch' }); await hook(token, { titel: 'Tippfehler in Doku', prioritaet: 'niedrig' }); }
  const high = statusOf(appId, 'tickets', 'titel', 'Server down');
  const low = statusOf(appId, 'tickets', 'titel', 'Tippfehler in Doku');
  const notifs = Number(db(`SELECT count(*) FROM app.application_notification WHERE app_id=${appId}`));
  check('GS3.AC1 KI baute mehrstufigen Zweig mit notify', hasNotify && !!token, `notify ${hasNotify}, token ${!!token}`);
  check('GS3.AC2 Prioritaet hoch → eskaliert (true-Zweig, Step a)', high === 'eskaliert', high || '∅');
  check('GS3.AC3 Prioritaet niedrig → offen (false-Zweig)', low === 'offen', low || '∅');
  check('GS3.AC4 Eskalation erzeugte eine Benachrichtigung (Step b)', notifs >= 1, `notifications ${notifs}`);
}

async function main() {
  await setup();
  await gs1();
  await gs2();
  await gs3();
  console.log(`\n── Golden-Set: ${pass} bestanden, ${fail} fehlgeschlagen ──`);
  process.exit(fail === 0 ? 0 : 1);
}
main().catch((e) => { console.error(e); process.exit(1); });
