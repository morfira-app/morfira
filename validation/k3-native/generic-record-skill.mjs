#!/usr/bin/env node
// GENERIC record CRUD skill: closes the honest limit of the product-native K3 (field-specific
// macros). ONE skill writes/reads in ANY collection with ARBITRARY fields — the fields travel as a
// JSON string param and are parsed into an object by upsert_record via `dataJson` (macro params are
// string-typed, hence string instead of object). Tested on a foreign domain (projects).
//
//   node generic-record-skill.mjs
import { execFileSync } from 'node:child_process';
import { collectionTable } from '../lib/collection-table.mjs';
const APPS = process.env.APPS_URL ?? 'http://localhost:8081';
const db = (sql) => execFileSync('docker', ['exec', 'morfira-db', 'psql', '-U', 'morfira', '-d', 'morfira', '-tAc', sql], { encoding: 'utf8' }).trim();
const j = async (r) => { if (!r.ok) throw new Error(`${r.status} ${await r.text()}`); return r.json(); };

const SKILL = {
  meta: { key: 'record-crud-generisch', version: '1.0.0', name: 'Datensätze (generisch)', description: 'CRUD-Makros für BELIEBIGE Collections (Laufzeit-Agent-Tools).', author: 'Morfira Validierung' },
  provides: [
    { seam: 'action-step-macro', content: {
        typeKey: 'record_anlegen', label: 'Datensatz anlegen',
        description: 'Legt einen Datensatz in einer beliebigen Collection an.',
        params: [
          { key: 'collection', label: 'Die Collection (z. B. projekte)' },
          { key: 'daten', label: 'Die Felder als JSON-Objekt-String, z. B. {"titel":"X","budget":1000}' },
        ],
        body: [{ type: 'upsert_record', collection: '${vars.collection}', dataJson: '${vars.daten}' }],
      } },
    { seam: 'action-step-macro', content: {
        typeKey: 'record_lesen', label: 'Datensätze lesen',
        description: 'Liest alle Datensätze einer beliebigen Collection.',
        params: [{ key: 'collection', label: 'Die Collection' }],
        body: [{ type: 'query_records', collection: '${vars.collection}', resultKey: 'rows', limit: 50 }],
      } },
  ],
  requires: ['seam:register:action-step-macro', 'data:write:*', 'data:read:*'],
  assets: [],
};

let auth;
const post = (p, b) => fetch(`${APPS}${p}`, { method: 'POST', headers: auth, body: JSON.stringify(b) });

async function main() {
  const { token } = await j(await fetch(`${APPS}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: process.env.DEV_LOGIN_PASSWORD, provider: 'local' }) }));
  auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  db("DELETE FROM app.application WHERE slug='generic-crud'");
  db("DELETE FROM app.skill WHERE key='record-crud-generisch'");
  db("DELETE FROM app.action_step_type_manifest WHERE created_by='skill:record-crud-generisch'");
  const appId = (await j(await post('/api/admin/apps', { slug: 'generic-crud', name: 'Generic CRUD' }))).data.id;

  const skill = (await j(await post('/api/admin/skills', { manifest: SKILL, source: 'manual' }))).data;
  let act = await post(`/api/admin/skills/${skill.id}/activate`, {});
  if (!act.ok && (await act.clone().text()).match(/approv|governance/i)) {
    await post(`/api/admin/skills/${skill.id}/approve`, {});
    act = await post(`/api/admin/skills/${skill.id}/activate`, {});
  }
  await j(act);
  const toolNames = (await j(await fetch(`${APPS}/api/apps/${appId}/ai/agent/tools`, { headers: auth }))).data.map((t) => t.name ?? t.function?.name);
  console.log('Laufzeit-Agent-Tools:', toolNames.join(', '));

  // ── Foreign domain: projects (fields titel/budget/status) — the AI creates two projects ──
  const r1 = (await j(await post(`/api/apps/${appId}/ai/agent`, { messages: [{ role: 'user', content: 'Lege zwei Projekte an: (1) Titel "Website Relaunch", Budget 15000, Status aktiv. (2) Titel "Mobile App", Budget 42000, Status geplant. Nutze die Collection "projekte".' }] }))).data;
  console.log(`[ANLEGEN] Tools: ${r1.toolCalls.map((c) => c.name).join(', ')}`);

  const r2 = (await j(await post(`/api/apps/${appId}/ai/agent`, { messages: [{ role: 'user', content: 'Liste alle Projekte aus der Collection "projekte" mit Titel und Budget.' }] }))).data;
  console.log(`[LESEN]   Tools: ${r2.toolCalls.map((c) => c.name).join(', ')}`);
  console.log(`[LESEN]   Antwort: ${(r2.reply ?? '').slice(0, 220)}`);

  // ── Acceptance ──
  const budget = db(`SELECT budget::text FROM ${collectionTable(db, appId, 'projekte')} WHERE titel::text='Website Relaunch'`);
  const status2 = db(`SELECT status::text FROM ${collectionTable(db, appId, 'projekte')} WHERE titel::text='Mobile App'`);
  const count = Number(db(`SELECT count(*) FROM ${collectionTable(db, appId, 'projekte')}`));
  let pass = 0; let fail = 0;
  const ck = (n, ok, d) => { console.log(`${ok ? '✅' : '❌'} ${n}${d ? ` (${d})` : ''}`); ok ? pass++ : fail++; };
  console.log('\n── Akzeptanz: EIN generisches Skill bedient eine fremde Domäne (beliebige Felder) ──');
  ck('AC1 Agent hat die generischen Tools (anlegen+lesen)', toolNames.includes('record_anlegen') && toolNames.includes('record_lesen'));
  ck('AC2 KI legte Projekt 1 an (beliebige Felder via dataJson)', budget === '15000', `budget ${budget}`);
  ck('AC3 KI legte Projekt 2 an', status2 === 'geplant' && count === 2, `status ${status2}, count ${count}`);
  ck('AC4 KI las über record_lesen (query_records)', r2.toolCalls.some((c) => c.name === 'record_lesen') && (r2.reply ?? '').match(/Website Relaunch|Mobile App/));
  console.log(`\n── Generischer Record-CRUD-Skill: ${fail === 0 ? 'BESTANDEN' : 'BEFUND'} (${pass}/${pass + fail}) ──`);
  process.exit(fail === 0 ? 0 : 1);
}
main().catch((e) => { console.error(e); process.exit(1); });
