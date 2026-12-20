#!/usr/bin/env node
// T2 build (admin/platform path): creates the request workflow — app, approve action
// (upsert_record), page "Antrag stellen" (submit request) (record-form) and page "Genehmigung" (approval) (table with
// row action "Genehmigen" (approve)). Elements + layout slots as the editor writes them (cf. add_element).
//
//   node build-via-api.mjs   → druckt appId/actionId
import { execFileSync } from 'node:child_process';
import { defineCollection } from '../lib/collection-schema.mjs';

const APPS = process.env.APPS_URL ?? 'http://localhost:8081';
const SLUG = 'antragsworkflow';
// execFileSync (no shell) — otherwise the shell expands tokens like ${row.record_key} in the SQL.
const db = (sql) => execFileSync('docker', ['exec', process.env.DB_CONTAINER ?? 'morfira-db', 'psql', '-U', 'morfira', '-d', 'morfira', '-tAc', sql], { encoding: 'utf8' }).trim();
const j = async (r) => { if (!r.ok) throw new Error(`${r.status} ${await r.text()}`); return r.json(); };

// Inserts an element + layout slot (mirrors add_element), returns the elementId.
function addElement(appId, pageId, type, config, dataSource) {
  const ref = `${type.replace(/-/g, '_')}_${pageId}`;
  const ds = dataSource ? `'${JSON.stringify(dataSource)}'` : 'NULL';
  // psql prints the id + the command tag ("INSERT 0 1") on INSERT…RETURNING → parseInt reads the id.
  const id = parseInt(db(
    `INSERT INTO app.application_page_element (app_id,page_id,element_type,ref_name,config,data_source,sort_order,is_active) ` +
    `VALUES (${appId},${pageId},'${type}','${ref}','${JSON.stringify(config)}',${ds},0,true) RETURNING id`
  ), 10);
  const layout = { version: 3, gridCols: 12, rowHeight: 60, gap: 8, items: [{ elementId: id, x: 0, y: 0, w: 6, h: 4 }] };
  db(`INSERT INTO app.application_page_layout (app_id,page_id,breakpoint,layout) VALUES (${appId},${pageId},'default','${JSON.stringify(layout)}')`);
  return id;
}

async function main() {
  db(`DELETE FROM app.application WHERE slug='${SLUG}'`);
  const { token } = await j(await fetch(`${APPS}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: process.env.DEV_LOGIN_PASSWORD, provider: 'local' }) }));
  const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

  const appId = (await j(await fetch(`${APPS}/api/admin/apps`, { method: 'POST', headers: auth, body: JSON.stringify({ slug: SLUG, name: 'Antragsworkflow' }) }))).data.id;
  // Since app schemas phase 3 (Apps ADR 0211) a collection comes into being only explicitly — with all
  // fields that the form and actions write later (lib/collection-schema.mjs).
  await defineCollection(APPS, auth, appId, 'antraege', [{ name: 'titel', type: 'text', required: true }, { name: 'antragsteller', type: 'text', required: true }, { name: 'status', type: 'text' }]);

  // Approve action (upsert_record: status → genehmigt (approved) for ${params.recordKey})
  const actionCfg = {
    name: 'Genehmigen',
    config: {
      nodes: [
        { type: 'start', id: 'start', position: { x: 0, y: 0 } },
        { type: 'upsert_record', id: 'approve', position: { x: 0, y: 1 }, collection: 'antraege', recordKey: '${params.recordKey}', data: { status: 'genehmigt' } },
      ],
      edges: [{ id: 'e1', source: 'start', target: 'approve', sourceHandle: 'out' }],
    },
  };
  const actionId = (await j(await fetch(`${APPS}/api/admin/apps/${appId}/actions`, { method: 'POST', headers: auth, body: JSON.stringify(actionCfg) }))).data.id;

  // Page 1: submit request + record-form
  const p1 = (await j(await fetch(`${APPS}/api/admin/apps/${appId}/pages`, { method: 'POST', headers: auth, body: JSON.stringify({ slug: 'antrag-stellen', meta: { title: 'Antrag stellen' } }) }))).data.id;
  addElement(appId, p1, 'record-form', { collection: 'antraege', fields: [{ name: 'titel', label: 'Titel', type: 'text', required: true }, { name: 'antragsteller', label: 'Antragsteller', type: 'text', required: true }] });

  // Page 2: approval + table with row action "Genehmigen" (approve)
  const p2 = (await j(await fetch(`${APPS}/api/admin/apps/${appId}/pages`, { method: 'POST', headers: auth, body: JSON.stringify({ slug: 'genehmigung', meta: { title: 'Genehmigung' } }) }))).data.id;
  addElement(appId, p2, 'table', { options: { rowActions: [{ type: 'run_action', label: 'Genehmigen', actionId, params: { recordKey: '${row.record_key}' } }] } }, { type: 'record', collection: 'antraege' });

  console.log(`appId=${appId} actionId=${actionId} pages=${p1},${p2}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
