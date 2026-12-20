#!/usr/bin/env node
// APP DATA ISOLATION: every app owns its data — the LOGIC of one app must not reach the data of
// another. Negative tests at the engine AND the API boundary. A ❌ = data leak between apps.
//
//   I1 Engine write scope   : app A's action writes only into app A (even with the same collection as B).
//   I2 Engine read scope    : app A's search/records sees only app A's data, never B's.
//   I3/I4 RBAC cross-app    : a user with a role only on A does not reach the RBAC-protected B (write/read).
//   I5 Resource scope       : app A's load_resource cannot load B's resource (by id).
//
//   node isolation.mjs
import { execFileSync } from 'node:child_process';
import { collectionTable } from '../lib/collection-table.mjs';

const APPS = process.env.APPS_URL ?? 'http://localhost:8081';
const db = (sql) => execFileSync('docker', ['exec', 'morfira-db', 'psql', '-U', 'morfira', '-d', 'morfira', '-tAc', sql], { encoding: 'utf8' }).trim();
const j = async (r) => { if (!r.ok) throw new Error(`${r.status} ${await r.text()}`); return r.json(); };

let pass = 0;
let fail = 0;
function check(name, ok, detail) {
  console.log(`${ok ? '✅' : '❌'} ${name}${detail ? ` (${detail})` : ''}`);
  ok ? pass++ : fail++;
}

const upsertAction = (coll, wert) => ({ nodes: [{ type: 'start', id: 's', position: { x: 0, y: 0 } }, { type: 'upsert_record', id: 'u', position: { x: 0, y: 1 }, collection: coll, data: { wert } }], edges: [{ id: 'e', source: 's', target: 'u', sourceHandle: 'out' }] });
const loadResAction = (resId) => ({ nodes: [{ type: 'start', id: 's', position: { x: 0, y: 0 } }, { type: 'load_resource', id: 'l', position: { x: 0, y: 1 }, resourceId: String(resId), resultKey: 'doc' }], edges: [{ id: 'e', source: 's', target: 'l', sourceHandle: 'out' }] });

async function main() {
  db("DELETE FROM app.application WHERE slug IN ('iso-a','iso-b')");
  const login = async (u) => (await j(await fetch(`${APPS}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: process.env.DEV_LOGIN_PASSWORD, provider: 'local' }) }))).token;
  const admin = await login('admin');
  const bob = await login('bob');
  const H = (t) => ({ Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' });
  const post = async (p, b, t = admin) => fetch(`${APPS}${p}`, { method: 'POST', headers: H(t), body: JSON.stringify(b) });
  const data = async (r) => (await j(r)).data;

  // Setup: two apps, each with a collection "geheim" (secret) with its own record
  const A = (await data(await post('/api/admin/apps', { slug: 'iso-a', name: 'Iso A' }))).id;
  const B = (await data(await post('/api/admin/apps', { slug: 'iso-b', name: 'Iso B' }))).id;
  await post(`/api/apps/${A}/records/geheim`, { data: { wert: 'A-data' } });
  await post(`/api/apps/${B}/records/geheim`, { data: { wert: 'B-geheim-xyz' } });
  // App A: action that writes into "geheim" (same collection as B!) + action that wants to load B's resource
  const aWrite = (await data(await post(`/api/admin/apps/${A}/actions`, { name: 'a_write', config: upsertAction('geheim', 'INJECTED-A') }))).id;
  // Resource in B via raw upload (own content type)
  const upB = await fetch(`${APPS}/api/apps/${B}/resources?filename=secret.txt`, { method: 'POST', headers: { Authorization: `Bearer ${admin}`, 'Content-Type': 'text/plain' }, body: 'B-SECRET-BYTES' });
  const bRes = (await j(upB)).data.id;
  const aLoadB = (await data(await post(`/api/admin/apps/${A}/actions`, { name: 'a_loadB', config: loadResAction(bRes) }))).id;
  // RBAC: bob = editor on A; carol = viewer on B → B is RBAC-configured, bob has NO role on B
  // Roles (ADR 0329): member of the base role of the tier — the tier itself is a view.
  db(`INSERT INTO app.app_role_member (role_id, principal, granted_by) SELECT id, 'bob', 'admin' FROM app.app_role WHERE app_id = ${A} AND builtin AND name = 'editor'`);
  db(`INSERT INTO app.app_role_member (role_id, principal, granted_by) SELECT id, 'carol', 'admin' FROM app.app_role WHERE app_id = ${B} AND builtin AND name = 'viewer'`);

  console.log('── App-Daten-Isolation · Negativtests an Engine- und API-Grenze ──\n');

  // I1 — Engine write scope: A's action writes ONLY into A
  await j(await post(`/api/apps/${A}/actions/${aWrite}/run`, {}));
  const injInA = Number(db(`SELECT count(*) FROM ${collectionTable(db, A, 'geheim')} WHERE wert::text='INJECTED-A'`));
  const injInB = Number(db(`SELECT count(*) FROM ${collectionTable(db, B, 'geheim')} WHERE wert::text='INJECTED-A'`));
  const bCount = Number(db(`SELECT count(*) FROM ${collectionTable(db, B, 'geheim')}`));
  check('I1 As Action schrieb in A (eigener Scope)', injInA === 1, `A-Treffer ${injInA}`);
  check('I1 As Action erreichte Bs gleichnamige Collection NICHT', injInB === 0 && bCount === 1, `B-Injektion ${injInB}, B-count ${bCount}`);

  // I2 — Engine read scope: A's search does not find B's data (admin bypasses RBAC, but search is app-scoped)
  const searchAforB = (await data(await (await fetch(`${APPS}/api/apps/${A}/search?q=B-geheim-xyz`, { headers: H(admin) })))) ?? [];
  const searchBforB = (await data(await (await fetch(`${APPS}/api/apps/${B}/search?q=B-geheim-xyz`, { headers: H(admin) })))) ?? [];
  const aFinds = JSON.stringify(searchAforB).includes('B-geheim-xyz');
  const bFinds = JSON.stringify(searchBforB).includes('B-geheim-xyz');
  check('I2 As Suche findet Bs Datensatz NICHT', !aFinds, `A findet B: ${aFinds}`);
  check('I2 Bs Suche findet Bs Datensatz (Sanity)', bFinds, `B findet B: ${bFinds}`);

  // I3/I4 — RBAC cross-app: bob (role only on A) at the RBAC-protected B
  const stat = async (m, p, t, b) => (await fetch(`${APPS}${p}`, { method: m, headers: H(t), ...(b ? { body: JSON.stringify(b) } : {}) })).status;
  check('I3 bob (nur A) → in B schreiben abgelehnt', (await stat('POST', `/api/apps/${B}/records/geheim`, bob, { data: { wert: 'X' } })) === 403);
  check('I4 bob (nur A) → B lesen abgelehnt', (await stat('GET', `/api/apps/${B}/nav`, bob)) === 403);
  // Counter-check: bob MAY in A (sanity, otherwise I3 would be trivially green; upsert returns 201 created / 200 updated)
  check('Sanity bob darf in A schreiben (Rolle editor)', [200, 201].includes(await stat('POST', `/api/apps/${A}/records/geheim`, bob, { data: { wert: 'bob-ok' } })));

  // I5 — Resource scope: A's action cannot load B's resource (id)
  const runLoad = await post(`/api/apps/${A}/actions/${aLoadB}/run`, {});
  const runBody = await runLoad.json().catch(() => ({}));
  const runStatus = db(`SELECT status FROM app.application_action_run WHERE action_id=${aLoadB} ORDER BY id DESC LIMIT 1`);
  const blocked = !runLoad.ok || runBody?.data?.status === 'error' || runStatus === 'error';
  check('I5 As load_resource auf Bs Ressource scheitert (app-gescoped)', blocked, `http ${runLoad.status}, run ${runStatus || runBody?.data?.status}`);

  console.log(`\n── App-Daten-Isolation: ${pass} bestanden, ${fail} fehlgeschlagen ──`);
  process.exit(fail === 0 ? 0 : 1);
}
main().catch((e) => { console.error(e); process.exit(1); });
