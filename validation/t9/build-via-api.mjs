#!/usr/bin/env node
// T9 build (platform path): EVENT-triggered, cross-app workflow orchestration.
//  - App A "vorgang" (case): action "Abschliessen" (close) (upsert_record) — its run fires the event action:completed.
//  - App B "protokoll-extern" (external log): overview of the log entries.
//  - Workflow "Vorgangs-Protokoll" (case log): SUBSCRIBED to action:completed (filtered to app A) → writes
//    cross-app (targetAppId B) a log entry from the event payload. App A does NOT know app B.
//
//   node build-via-api.mjs
import { execFileSync } from 'node:child_process';
import { defineCollection } from '../lib/collection-schema.mjs';

const APPS = process.env.APPS_URL ?? 'http://localhost:8081';
const db = (sql) => execFileSync('docker', ['exec', process.env.DB_CONTAINER ?? 'morfira-db', 'psql', '-U', 'morfira', '-d', 'morfira', '-tAc', sql], { encoding: 'utf8' }).trim();
const j = async (r) => { if (!r.ok) throw new Error(`${r.status} ${await r.text()}`); return r.json(); };
let AUTH;
const post = async (p, b) => j(await fetch(`${APPS}${p}`, { method: 'POST', headers: AUTH, ...(b ? { body: JSON.stringify(b) } : {}) }));

function addElement(appId, pageId, type, config, dataSource) {
  const ds = dataSource ? `'${JSON.stringify(dataSource)}'` : 'NULL';
  const id = parseInt(db(`INSERT INTO app.application_page_element (app_id,page_id,element_type,ref_name,config,data_source,sort_order,is_active) VALUES (${appId},${pageId},'${type}','${type.replace(/-/g, '_')}_${pageId}','${JSON.stringify(config)}',${ds},0,true) RETURNING id`), 10);
  db(`INSERT INTO app.application_page_layout (app_id,page_id,breakpoint,layout) VALUES (${appId},${pageId},'default','${JSON.stringify({ version: 3, gridCols: 12, rowHeight: 60, gap: 8, items: [{ elementId: id, x: 0, y: 0, w: 6, h: 4 }] })}')`);
}

async function main() {
  db("DELETE FROM app.application WHERE slug IN ('vorgang','protokoll-extern')");
  db("DELETE FROM app.workflow WHERE name='Vorgangs-Protokoll'");
  const { token } = await j(await fetch(`${APPS}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: process.env.DEV_LOGIN_PASSWORD, provider: 'local' }) }));
  AUTH = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

  // ── App B: log receiver ──
  const appB = (await post('/api/admin/apps', { slug: 'protokoll-extern', name: 'ProtokollExtern' })).data.id;
  // Since app schemas phase 3 (Apps ADR 0211) a collection comes into being only explicitly — with all
  // fields that the form and actions write later (lib/collection-schema.mjs).
  await defineCollection(APPS, AUTH, appB, 'protokoll', [{ name: 'ereignis', type: 'text' }, { name: 'quell_app_id', type: 'text' }, { name: 'run_id', type: 'text' }]);
  const pB = (await post(`/api/admin/apps/${appB}/pages`, { slug: 'uebersicht', meta: { title: 'Protokoll' } })).data.id;
  addElement(appB, pB, 'table', {}, { type: 'record', collection: 'protokoll' });

  // ── App A: case with "Abschliessen" (close) action (its run fires action:completed) ──
  const appA = (await post('/api/admin/apps', { slug: 'vorgang', name: 'Vorgang' })).data.id;
  await defineCollection(APPS, AUTH, appA, 'vorgaenge', [{ name: 'titel', type: 'text' }, { name: 'status', type: 'text' }]);
  const actA = (await post(`/api/admin/apps/${appA}/actions`, { name: 'Abschliessen', config: { nodes: [
    { type: 'start', id: 'start', position: { x: 0, y: 0 } },
    { type: 'upsert_record', id: 'u', position: { x: 0, y: 1 }, collection: 'vorgaenge', data: { titel: 'Vorgang', status: 'abgeschlossen' } },
  ], edges: [{ id: 'e1', source: 'start', target: 'u', sourceHandle: 'out' }] } })).data.id;
  const pA = (await post(`/api/admin/apps/${appA}/pages`, { slug: 'start', meta: { title: 'Vorgang' } })).data.id;
  addElement(appA, pA, 'button', { label: 'Vorgang abschließen', action: { type: 'run_action', actionId: actA } });

  // ── Workflow: on action:completed (app A) → cross-app log in app B ──
  const wf = (await post('/api/admin/workflows', {
    name: 'Vorgangs-Protokoll',
    triggerType: 'event',
    // A trigger without a human is created on the server with isActive switched off (ADR 0448) — here
    // the human who starts the script switches it on explicitly.
    isActive: true,
    config: { nodes: [
      { type: 'start', id: 'start', position: { x: 0, y: 0 } },
      { type: 'upsert_record', id: 'p', position: { x: 0, y: 1 }, targetAppId: appB, collection: 'protokoll', data: { ereignis: 'Vorgang abgeschlossen', quell_app_id: '${vars.appId}', run_id: '${vars.runId}' } },
    ], edges: [{ id: 'e1', source: 'start', target: 'p', sourceHandle: 'out' }] },
  })).data.id;
  await post(`/api/admin/workflows/${wf}/subscriptions`, { eventPattern: 'action:completed', filterConfig: { appId: appA } });

  console.log(`appA=${appA} actionA=${actA} appB=${appB} workflow=${wf}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
