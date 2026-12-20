#!/usr/bin/env node
// T4 build (platform path): approval with notification — branching action "Pruefen" (check), in which
// EVERY branch does two steps (upsert_record + notify). Form (titel, betrag) + overview (table with
// row action "Pruefen", passes recordKey + betrag).
//
//   node build-via-api.mjs
import { execFileSync } from 'node:child_process';
import { defineCollection } from '../lib/collection-schema.mjs';

const APPS = process.env.APPS_URL ?? 'http://localhost:8081';
const SLUG = 'genehmigung-benachrichtigung';
const db = (sql) => execFileSync('docker', ['exec', process.env.DB_CONTAINER ?? 'morfira-db', 'psql', '-U', 'morfira', '-d', 'morfira', '-tAc', sql], { encoding: 'utf8' }).trim();
const j = async (r) => { if (!r.ok) throw new Error(`${r.status} ${await r.text()}`); return r.json(); };

function addElement(appId, pageId, type, config, dataSource) {
  const ds = dataSource ? `'${JSON.stringify(dataSource)}'` : 'NULL';
  const id = parseInt(db(
    `INSERT INTO app.application_page_element (app_id,page_id,element_type,ref_name,config,data_source,sort_order,is_active) ` +
    `VALUES (${appId},${pageId},'${type}','${type.replace(/-/g, '_')}_${pageId}','${JSON.stringify(config)}',${ds},0,true) RETURNING id`
  ), 10);
  const layout = { version: 3, gridCols: 12, rowHeight: 60, gap: 8, items: [{ elementId: id, x: 0, y: 0, w: 6, h: 4 }] };
  db(`INSERT INTO app.application_page_layout (app_id,page_id,breakpoint,layout) VALUES (${appId},${pageId},'default','${JSON.stringify(layout)}')`);
  return id;
}

async function main() {
  db(`DELETE FROM app.application WHERE slug='${SLUG}'`);
  const { token } = await j(await fetch(`${APPS}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: process.env.DEV_LOGIN_PASSWORD, provider: 'local' }) }));
  const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const appId = (await j(await fetch(`${APPS}/api/admin/apps`, { method: 'POST', headers: auth, body: JSON.stringify({ slug: SLUG, name: 'GenehmigungBenachrichtigung' }) }))).data.id;
  // Since app schemas phase 3 (Apps ADR 0211) a collection comes into being only explicitly — with all
  // fields that the form and actions write later (lib/collection-schema.mjs).
  await defineCollection(APPS, auth, appId, 'antraege', [{ name: 'titel', type: 'text', required: true }, { name: 'betrag', type: 'number', required: true }, { name: 'status', type: 'text' }]);

  const actionCfg = {
    name: 'Pruefen',
    config: {
      nodes: [
        { type: 'start', id: 'start', position: { x: 0, y: 0 } },
        { type: 'condition', id: 'c', position: { x: 0, y: 1 }, left: '${params.betrag}', operator: '<=', right: '1000' },
        { type: 'upsert_record', id: 't1', position: { x: 0, y: 2 }, collection: 'antraege', recordKey: '${params.recordKey}', data: { status: 'auto-genehmigt' } },
        { type: 'notify', id: 't2', position: { x: 0, y: 3 }, level: 'success', title: 'Antrag automatisch genehmigt' },
        { type: 'upsert_record', id: 'f1', position: { x: 1, y: 2 }, collection: 'antraege', recordKey: '${params.recordKey}', data: { status: 'manuelle-pruefung' } },
        { type: 'notify', id: 'f2', position: { x: 1, y: 3 }, level: 'warning', title: 'Antrag braucht manuelle Pruefung' },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'c', sourceHandle: 'out' },
        { id: 'e2', source: 'c', target: 't1', sourceHandle: 'true' },
        { id: 'e3', source: 't1', target: 't2', sourceHandle: 'out' },
        { id: 'e4', source: 'c', target: 'f1', sourceHandle: 'false' },
        { id: 'e5', source: 'f1', target: 'f2', sourceHandle: 'out' },
      ],
    },
  };
  const actionId = (await j(await fetch(`${APPS}/api/admin/apps/${appId}/actions`, { method: 'POST', headers: auth, body: JSON.stringify(actionCfg) }))).data.id;

  const p1 = (await j(await fetch(`${APPS}/api/admin/apps/${appId}/pages`, { method: 'POST', headers: auth, body: JSON.stringify({ slug: 'antrag-stellen', meta: { title: 'Antrag stellen' } }) }))).data.id;
  addElement(appId, p1, 'record-form', { collection: 'antraege', fields: [{ name: 'titel', label: 'Titel', type: 'text', required: true }, { name: 'betrag', label: 'Betrag', type: 'number', required: true }] });

  const p2 = (await j(await fetch(`${APPS}/api/admin/apps/${appId}/pages`, { method: 'POST', headers: auth, body: JSON.stringify({ slug: 'uebersicht', meta: { title: 'Übersicht' } }) }))).data.id;
  addElement(appId, p2, 'table', { options: { rowActions: [{ type: 'run_action', label: 'Pruefen', actionId, params: { recordKey: '${row.record_key}', betrag: '${row.betrag}' } }] } }, { type: 'record', collection: 'antraege' });

  console.log(`appId=${appId} actionId=${actionId} pages=${p1},${p2}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
