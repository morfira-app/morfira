#!/usr/bin/env node
// T7 build (platform path): AI categorization. Action "Kategorisieren" (categorize) = ai_generate (LLM assigns the
// free text to a category) → upsert_record(kategorie). Form (titel, beschreibung) + overview
// with row action "Kategorisieren" that passes recordKey + beschreibung.
//
//   node build-via-api.mjs
import { execFileSync } from 'node:child_process';
import { defineCollection } from '../lib/collection-schema.mjs';

const APPS = process.env.APPS_URL ?? 'http://localhost:8081';
const SLUG = 'ki-kategorisierung';
const db = (sql) => execFileSync('docker', ['exec', process.env.DB_CONTAINER ?? 'morfira-db', 'psql', '-U', 'morfira', '-d', 'morfira', '-tAc', sql], { encoding: 'utf8' }).trim();
const j = async (r) => { if (!r.ok) throw new Error(`${r.status} ${await r.text()}`); return r.json(); };

function addElement(appId, pageId, type, config, dataSource) {
  const ds = dataSource ? `'${JSON.stringify(dataSource)}'` : 'NULL';
  const id = parseInt(db(`INSERT INTO app.application_page_element (app_id,page_id,element_type,ref_name,config,data_source,sort_order,is_active) VALUES (${appId},${pageId},'${type}','${type.replace(/-/g, '_')}_${pageId}','${JSON.stringify(config)}',${ds},0,true) RETURNING id`), 10);
  db(`INSERT INTO app.application_page_layout (app_id,page_id,breakpoint,layout) VALUES (${appId},${pageId},'default','${JSON.stringify({ version: 3, gridCols: 12, rowHeight: 60, gap: 8, items: [{ elementId: id, x: 0, y: 0, w: 6, h: 4 }] })}')`);
}

async function main() {
  db(`DELETE FROM app.application WHERE slug='${SLUG}'`);
  const { token } = await j(await fetch(`${APPS}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: process.env.DEV_LOGIN_PASSWORD, provider: 'local' }) }));
  const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const appId = (await j(await fetch(`${APPS}/api/admin/apps`, { method: 'POST', headers: auth, body: JSON.stringify({ slug: SLUG, name: 'KIKategorisierung' }) }))).data.id;
  // Since app schemas phase 3 (Apps ADR 0211) a collection comes into being only explicitly — with all
  // fields that the form and actions write later (lib/collection-schema.mjs).
  await defineCollection(APPS, auth, appId, 'antraege', [{ name: 'titel', type: 'text', required: true }, { name: 'beschreibung', type: 'text', required: true }, { name: 'kategorie', type: 'text' }]);

  const actionCfg = {
    name: 'Kategorisieren',
    config: {
      nodes: [
        { type: 'start', id: 'start', position: { x: 0, y: 0 } },
        { type: 'ai_generate', id: 'g', position: { x: 0, y: 1 }, prompt: 'Ordne den folgenden Antrag GENAU einer dieser Kategorien zu: IT, Reise, Material, Sonstiges. Antworte ausschliesslich mit dem einen Kategorie-Wort, ohne Satzzeichen. Antrag: ${params.beschreibung}', resultKey: 'kat', maxTokens: 5, temperature: 0 },
        { type: 'upsert_record', id: 'u', position: { x: 0, y: 2 }, collection: 'antraege', recordKey: '${params.recordKey}', data: { kategorie: '${vars.kat}' } },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'g', sourceHandle: 'out' },
        { id: 'e2', source: 'g', target: 'u', sourceHandle: 'out' },
      ],
    },
  };
  const actionId = (await j(await fetch(`${APPS}/api/admin/apps/${appId}/actions`, { method: 'POST', headers: auth, body: JSON.stringify(actionCfg) }))).data.id;

  const p1 = (await j(await fetch(`${APPS}/api/admin/apps/${appId}/pages`, { method: 'POST', headers: auth, body: JSON.stringify({ slug: 'antrag-stellen', meta: { title: 'Antrag stellen' } }) }))).data.id;
  addElement(appId, p1, 'record-form', { collection: 'antraege', fields: [{ name: 'titel', label: 'Titel', type: 'text', required: true }, { name: 'beschreibung', label: 'Beschreibung', type: 'textarea', required: true }] });

  const p2 = (await j(await fetch(`${APPS}/api/admin/apps/${appId}/pages`, { method: 'POST', headers: auth, body: JSON.stringify({ slug: 'uebersicht', meta: { title: 'Übersicht' } }) }))).data.id;
  addElement(appId, p2, 'table', { options: { rowActions: [{ type: 'run_action', label: 'Kategorisieren', actionId, params: { recordKey: '${row.record_key}', beschreibung: '${row.beschreibung}' } }] } }, { type: 'record', collection: 'antraege' });

  console.log(`appId=${appId} actionId=${actionId} pages=${p1},${p2}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
