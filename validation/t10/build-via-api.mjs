#!/usr/bin/env node
// T10 build (platform path): document processing (multimodal). Action "Auslesen" (extract) = ai_vision_extract
// (vision LLM reads an image document) → upsert_record (structured fields). A test receipt (PNG) is
// generated + uploaded + created as a record; overview with row action "Auslesen".
//
//   node build-via-api.mjs
import { execFileSync } from 'node:child_process';
import { defineCollection } from '../lib/collection-schema.mjs';
import { readFileSync } from 'node:fs';

const APPS = process.env.APPS_URL ?? 'http://localhost:8081';
const SLUG = 'ki-dokument';
const db = (sql) => execFileSync('docker', ['exec', process.env.DB_CONTAINER ?? 'morfira-db', 'psql', '-U', 'morfira', '-d', 'morfira', '-tAc', sql], { encoding: 'utf8' }).trim();
const j = async (r) => { if (!r.ok) throw new Error(`${r.status} ${await r.text()}`); return r.json(); };

// Reproducible test receipt (PNG) via PIL.
function makeImage() {
  execFileSync('python3', ['-c', `from PIL import Image, ImageDraw
img = Image.new('RGB', (640, 360), 'white'); d = ImageDraw.Draw(img); y = 30
for ln in ['RECHNUNG','','Lieferant: ACME GmbH','Rechnungsnummer: R-2026-0042','Betrag: 1299 EUR','Datum: 15.07.2026']:
    d.text((40, y), ln, fill='black'); y += 45
img.save('/tmp/rechnung.png')`]);
  return readFileSync('/tmp/rechnung.png');
}

function addElement(appId, pageId, type, config, dataSource) {
  const ds = dataSource ? `'${JSON.stringify(dataSource)}'` : 'NULL';
  const id = parseInt(db(`INSERT INTO app.application_page_element (app_id,page_id,element_type,ref_name,config,data_source,sort_order,is_active) VALUES (${appId},${pageId},'${type}','${type.replace(/-/g, '_')}_${pageId}','${JSON.stringify(config)}',${ds},0,true) RETURNING id`), 10);
  db(`INSERT INTO app.application_page_layout (app_id,page_id,breakpoint,layout) VALUES (${appId},${pageId},'default','${JSON.stringify({ version: 3, gridCols: 12, rowHeight: 60, gap: 8, items: [{ elementId: id, x: 0, y: 0, w: 6, h: 4 }] })}')`);
}

async function main() {
  db(`DELETE FROM app.application WHERE slug='${SLUG}'`);
  const { token } = await j(await fetch(`${APPS}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: process.env.DEV_LOGIN_PASSWORD, provider: 'local' }) }));
  const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const appId = (await j(await fetch(`${APPS}/api/admin/apps`, { method: 'POST', headers: auth, body: JSON.stringify({ slug: SLUG, name: 'KIDokument' }) }))).data.id;
  // Since app schemas phase 3 (Apps ADR 0211) a collection comes into being only explicitly — with all
  // fields that the form and actions write later (lib/collection-schema.mjs).
  await defineCollection(APPS, auth, appId, 'dokumente', [{ name: 'dateiname', type: 'text' }, { name: 'resource_id', type: 'text' }, { name: 'lieferant', type: 'text' }, { name: 'betrag', type: 'number' }, { name: 'datum', type: 'date' }]);

  // Vision extraction action
  const actionCfg = { name: 'Auslesen', config: { nodes: [
    { type: 'start', id: 'start', position: { x: 0, y: 0 } },
    { type: 'ai_vision_extract', id: 'v', position: { x: 0, y: 1 }, resourceId: '${params.resourceId}', schema: { lieferant: 'string', betrag: 'number', datum: 'date' }, resultKey: 'ext' },
    { type: 'upsert_record', id: 'u', position: { x: 0, y: 2 }, collection: 'dokumente', recordKey: '${params.recordKey}', data: { lieferant: '${vars.ext.lieferant}', betrag: '${vars.ext.betrag}', datum: '${vars.ext.datum}' } },
  ], edges: [{ id: 'e1', source: 'start', target: 'v', sourceHandle: 'out' }, { id: 'e2', source: 'v', target: 'u', sourceHandle: 'out' }] } };
  const actionId = (await j(await fetch(`${APPS}/api/admin/apps/${appId}/actions`, { method: 'POST', headers: auth, body: JSON.stringify(actionCfg) }))).data.id;

  // Upload receipt (express.raw, Content-Type image/png) → resourceId
  const png = makeImage();
  const up = await j(await fetch(`${APPS}/api/apps/${appId}/resources?filename=rechnung.png`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'image/png' }, body: png }));
  const resourceId = up.data.id;
  // Document record (with resource reference)
  await j(await fetch(`${APPS}/api/apps/${appId}/records/dokumente`, { method: 'POST', headers: auth, body: JSON.stringify({ data: { dateiname: 'rechnung.png', resource_id: String(resourceId) } }) }));

  const p = (await j(await fetch(`${APPS}/api/admin/apps/${appId}/pages`, { method: 'POST', headers: auth, body: JSON.stringify({ slug: 'uebersicht', meta: { title: 'Belege' } }) }))).data.id;
  addElement(appId, p, 'table', { options: { rowActions: [{ type: 'run_action', label: 'Auslesen', actionId, params: { recordKey: '${row.record_key}', resourceId: '${row.resource_id}' } }] } }, { type: 'record', collection: 'dokumente' });

  console.log(`appId=${appId} actionId=${actionId} resourceId=${resourceId}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
