#!/usr/bin/env node
// T11 build (platform path): approval with wait pause (BPM suspend/resume). A request is submitted for
// approval → the workflow PAUSES at an approval point (run = waiting) →
// a human approves/rejects → the workflow sets the status cross-app. A page with the
// approval-inbox element shows the open approval.
//
//   node build-via-api.mjs
import { execFileSync } from 'node:child_process';
import { defineCollection } from '../lib/collection-schema.mjs';

const APPS = process.env.APPS_URL ?? 'http://localhost:8081';
const SLUG = 'genehmigung-wait';
const db = (sql) => execFileSync('docker', ['exec', process.env.DB_CONTAINER ?? 'morfira-db', 'psql', '-U', 'morfira', '-d', 'morfira', '-tAc', sql], { encoding: 'utf8' }).trim();
const j = async (r) => { if (!r.ok) throw new Error(`${r.status} ${await r.text()}`); return r.json(); };

function addElement(appId, pageId, type, config, dataSource) {
  const ds = dataSource ? `'${JSON.stringify(dataSource)}'` : 'NULL';
  const id = parseInt(db(`INSERT INTO app.application_page_element (app_id,page_id,element_type,ref_name,config,data_source,sort_order,is_active) VALUES (${appId},${pageId},'${type}','${type.replace(/-/g, '_')}_${pageId}','${JSON.stringify(config)}',${ds},0,true) RETURNING id`), 10);
  db(`INSERT INTO app.application_page_layout (app_id,page_id,breakpoint,layout) VALUES (${appId},${pageId},'default','${JSON.stringify({ version: 3, gridCols: 12, rowHeight: 60, gap: 8, items: [{ elementId: id, x: 0, y: 0, w: 6, h: 4 }] })}')`);
}

async function main() {
  db(`DELETE FROM app.application WHERE slug='${SLUG}'`);
  db("DELETE FROM app.workflow WHERE name='Genehmigung-Wait'");
  const { token } = await j(await fetch(`${APPS}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: process.env.DEV_LOGIN_PASSWORD, provider: 'local' }) }));
  const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const post = async (p, b) => j(await fetch(`${APPS}${p}`, { method: 'POST', headers: auth, ...(b ? { body: JSON.stringify(b) } : {}) }));

  const appId = (await post('/api/admin/apps', { slug: SLUG, name: 'GenehmigungWait' })).data.id;
  // Since app schemas phase 3 (Apps ADR 0211) a collection comes into being only explicitly — with all
  // fields that the form and actions write later (lib/collection-schema.mjs).
  await defineCollection(APPS, auth, appId, 'antraege', [{ name: 'titel', type: 'text' }, { name: 'status', type: 'text' }]);
  const recordKey = (await post(`/api/apps/${appId}/records/antraege`, { data: { titel: 'Dienstreise Berlin' } })).data.recordKey;

  // Approval workflow: start → approval (PAUSE) → approved: status genehmigt / rejected: status abgelehnt (approved / rejected)
  const wf = (await post('/api/admin/workflows', { name: 'Genehmigung-Wait', triggerType: 'manual', config: { nodes: [
    { type: 'start', id: 'start', position: { x: 0, y: 0 } },
    { type: 'approval', id: 'appr', position: { x: 0, y: 1 }, message: 'Bitte Antrag genehmigen' },
    { type: 'upsert_record', id: 'ok', position: { x: 0, y: 2 }, targetAppId: appId, collection: 'antraege', recordKey: '${vars.recordKey}', data: { status: 'genehmigt' } },
    { type: 'upsert_record', id: 'no', position: { x: 1, y: 2 }, targetAppId: appId, collection: 'antraege', recordKey: '${vars.recordKey}', data: { status: 'abgelehnt' } },
  ], edges: [
    { id: 'e1', source: 'start', target: 'appr', sourceHandle: 'out' },
    { id: 'e2', source: 'appr', target: 'ok', sourceHandle: 'approved' },
    { id: 'e3', source: 'appr', target: 'no', sourceHandle: 'rejected' },
  ] } })).data.id;

  // Submit request → workflow starts + pauses (waiting run)
  const run = await post(`/api/admin/workflows/${wf}/run`, { vars: { recordKey } });

  // Page with approval inbox element
  const p = (await post(`/api/admin/apps/${appId}/pages`, { slug: 'genehmigungen', meta: { title: 'Genehmigungen' } })).data.id;
  addElement(appId, p, 'approval-inbox', { title: 'Offene Genehmigungen', confirm: false });

  console.log(`appId=${appId} workflow=${wf} runId=${run.data.runId} status=${run.data.status}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
