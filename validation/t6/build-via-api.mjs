#!/usr/bin/env node
// T6 build (platform path): app-to-app forwarding.
//  - App B "eingang-extern": webhook receiver (creates a record in "eingaenge" from ${vars.*}).
//  - App A "genehmigung-weiterleitung": request form + overview with row action
//    "Genehmigen & Weiterleiten" (approve & forward) → upsert_record(status genehmigt) + http_request to app B's webhook.
//
//   node build-via-api.mjs
import { execFileSync } from 'node:child_process';
import { defineCollection } from '../lib/collection-schema.mjs';

const APPS = process.env.APPS_URL ?? 'http://localhost:8081';
const db = (sql) => execFileSync('docker', ['exec', process.env.DB_CONTAINER ?? 'morfira-db', 'psql', '-U', 'morfira', '-d', 'morfira', '-tAc', sql], { encoding: 'utf8' }).trim();
const j = async (r) => { if (!r.ok) throw new Error(`${r.status} ${await r.text()}`); return r.json(); };
let AUTH;

const post = async (path, body) => j(await fetch(`${APPS}${path}`, { method: 'POST', headers: AUTH, ...(body ? { body: JSON.stringify(body) } : {}) }));
const createApp = async (slug, name) => (await post('/api/admin/apps', { slug, name })).data.id;
const createAction = async (appId, cfg) => (await post(`/api/admin/apps/${appId}/actions`, cfg)).data.id;
const genToken = async (actionId) => (await post(`/api/admin/actions/${actionId}/webhook`)).data.webhookToken;
const createPage = async (appId, slug, title) => (await post(`/api/admin/apps/${appId}/pages`, { slug, meta: { title } })).data.id;

function addElement(appId, pageId, type, config, dataSource) {
  const ds = dataSource ? `'${JSON.stringify(dataSource)}'` : 'NULL';
  const id = parseInt(db(`INSERT INTO app.application_page_element (app_id,page_id,element_type,ref_name,config,data_source,sort_order,is_active) VALUES (${appId},${pageId},'${type}','${type.replace(/-/g, '_')}_${pageId}','${JSON.stringify(config)}',${ds},0,true) RETURNING id`), 10);
  db(`INSERT INTO app.application_page_layout (app_id,page_id,breakpoint,layout) VALUES (${appId},${pageId},'default','${JSON.stringify({ version: 3, gridCols: 12, rowHeight: 60, gap: 8, items: [{ elementId: id, x: 0, y: 0, w: 6, h: 4 }] })}')`);
}

async function main() {
  db("DELETE FROM app.application WHERE slug IN ('eingang-extern','genehmigung-weiterleitung')");
  const { token } = await j(await fetch(`${APPS}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: process.env.DEV_LOGIN_PASSWORD, provider: 'local' }) }));
  AUTH = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

  // ── App B: webhook receiver ──
  const appB = await createApp('eingang-extern', 'EingangExtern');
  // Since app schemas phase 3 (Apps ADR 0211) a collection comes into being only explicitly — with all
  // fields that the form and actions write later (lib/collection-schema.mjs).
  await defineCollection(APPS, AUTH, appB, 'eingaenge', [{ name: 'titel', type: 'text' }, { name: 'betrag', type: 'number' }, { name: 'quelle', type: 'text' }]);
  const recvAction = await createAction(appB, { name: 'Eingang', config: { nodes: [
    { type: 'start', id: 'start', position: { x: 0, y: 0 } },
    { type: 'upsert_record', id: 'u', position: { x: 0, y: 1 }, collection: 'eingaenge', data: { titel: '${vars.titel}', betrag: '${vars.betrag}', quelle: 'weitergeleitet' } },
  ], edges: [{ id: 'e1', source: 'start', target: 'u', sourceHandle: 'out' }] } });
  const tokenB = await genToken(recvAction);
  const pB = await createPage(appB, 'uebersicht', 'Eingänge');
  addElement(appB, pB, 'table', {}, { type: 'record', collection: 'eingaenge' });

  // ── App A: approval with forwarding ──
  const appA = await createApp('genehmigung-weiterleitung', 'GenehmigungWeiterleitung');
  await defineCollection(APPS, AUTH, appA, 'antraege', [{ name: 'titel', type: 'text', required: true }, { name: 'betrag', type: 'number', required: true }, { name: 'status', type: 'text' }]);
  const fwdAction = await createAction(appA, { name: 'Genehmigen & Weiterleiten', config: { nodes: [
    { type: 'start', id: 'start', position: { x: 0, y: 0 } },
    { type: 'upsert_record', id: 'u', position: { x: 0, y: 1 }, collection: 'antraege', recordKey: '${params.recordKey}', data: { status: 'genehmigt' } },
    { type: 'http_request', id: 'h', position: { x: 0, y: 2 }, method: 'POST', url: `http://backend:3001/api/hooks/${tokenB}`, headers: { 'Content-Type': 'application/json' }, body: '{"titel":"${params.titel}","betrag":"${params.betrag}"}', resultKey: 'resp' },
  ], edges: [{ id: 'e1', source: 'start', target: 'u', sourceHandle: 'out' }, { id: 'e2', source: 'u', target: 'h', sourceHandle: 'out' }] } });
  const p1 = await createPage(appA, 'antrag-stellen', 'Antrag stellen');
  addElement(appA, p1, 'record-form', { collection: 'antraege', fields: [{ name: 'titel', label: 'Titel', type: 'text', required: true }, { name: 'betrag', label: 'Betrag', type: 'number', required: true }] });
  const p2 = await createPage(appA, 'uebersicht', 'Übersicht');
  addElement(appA, p2, 'table', { options: { rowActions: [{ type: 'run_action', label: 'Weiterleiten', actionId: fwdAction, params: { recordKey: '${row.record_key}', titel: '${row.titel}', betrag: '${row.betrag}' } }] } }, { type: 'record', collection: 'antraege' });

  console.log(`appA=${appA} fwdAction=${fwdAction} appB=${appB} tokenB=${tokenB.slice(0, 10)}…`);
}

main().catch((e) => { console.error(e); process.exit(1); });
