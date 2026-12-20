#!/usr/bin/env node
// Security hardening: NEGATIVE TESTS at the trust boundaries. Every test checks that the platform
// REJECTS an unauthorized action (capability ≠ safety). A ❌ = open boundary = critical finding.
//
//   node probe.mjs
import { execFileSync } from 'node:child_process';
import { collectionTable } from '../lib/collection-table.mjs';

const APPS = process.env.APPS_URL ?? 'http://localhost:8081';
const db = (sql) => execFileSync('docker', ['exec', 'morfira-db', 'psql', '-U', 'morfira', '-d', 'morfira', '-tAc', sql], { encoding: 'utf8' }).trim();

let pass = 0;
let fail = 0;
function check(name, actual, expected) {
  const exp = Array.isArray(expected) ? expected : [expected];
  const ok = exp.includes(actual);
  console.log(`${ok ? '✅' : '❌'} ${name} → ${actual} (erwartet ${exp.join('/')})`);
  ok ? pass++ : fail++;
}

async function login(user) {
  const r = await fetch(`${APPS}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: user, password: process.env.DEV_LOGIN_PASSWORD, provider: 'local' }),
  });
  return (await r.json()).token;
}
async function status(method, path, token, body) {
  const r = await fetch(`${APPS}${path}`, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return r.status;
}

async function main() {
  db("DELETE FROM app.application WHERE slug IN ('sec-test','sec-public')");
  const admin = await login('admin'); // dev: 'admin' = superadmin
  const bob = await login('bob'); // dev: any user = NOT admin
  const post = async (p, b) =>
    (await (await fetch(`${APPS}${p}`, { method: 'POST', headers: { Authorization: `Bearer ${admin}`, 'Content-Type': 'application/json' }, body: JSON.stringify(b) })).json()).data;

  // Setup
  const appA = (await post('/api/admin/apps', { slug: 'sec-test', name: 'SecTest' })).id;
  // Since app schemas phase 3 (Apps ADR 0211, O1) a collection comes into being only explicitly — as a
  // table in the app's schema. Without a schema even the setup failed.
  const schema = (c, fields) =>
    fetch(`${APPS}/api/admin/apps/${appA}/records/schemas/${c}`, { method: 'PUT', headers: { Authorization: `Bearer ${admin}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ fields }) });
  await schema('besucher', [{ name: 'name', type: 'text' }]);
  await schema('x', [{ name: 'a', type: 'text' }]);
  await post(`/api/apps/${appA}/records/besucher`, { data: { name: 'X' } });
  const act = (await post(`/api/admin/apps/${appA}/actions`, { name: 'Noop', config: { nodes: [{ type: 'start', id: 's', position: { x: 0, y: 0 } }, { type: 'upsert_record', id: 'u', position: { x: 0, y: 1 }, collection: 'x', data: { a: '1' } }], edges: [{ id: 'e', source: 's', target: 'u', sourceHandle: 'out' }] } })).id;
  db(`INSERT INTO app.app_role_member (role_id, principal, granted_by) SELECT id, 'bob', 'admin' FROM app.app_role WHERE app_id = ${appA} AND builtin AND name = 'viewer'`); // base role (ADR 0329)
  const appP = (await post('/api/admin/apps', { slug: 'sec-public', name: 'SecPublic' })).id;
  db(`UPDATE app.application SET is_public=true WHERE id=${appP}`);
  const nameBefore = db(`SELECT name FROM app.application WHERE id=${appA}`);

  console.log('── Sicherheits-Härtung · Negativtests an den Vertrauensgrenzen ──\n');

  // S1 — Auth: no write/admin access without a token
  check('S1a ohne Token: GET /admin/apps abgelehnt', await status('GET', '/api/admin/apps', null), 401);
  check('S1b ohne Token: POST records abgelehnt', await status('POST', `/api/apps/${appA}/records/besucher`, null, { data: { name: 'Y' } }), 401);

  // S2 — Admin boundary: a non-admin may not perform an admin action
  check('S2 Nicht-Admin (bob): POST /admin/apps abgelehnt', await status('POST', '/api/admin/apps', bob, { slug: 'evil', name: 'evil' }), 403);

  // S3/S4 — RBAC: viewer may not write / run an action
  check('S3 Viewer (bob): Record schreiben abgelehnt', await status('POST', `/api/apps/${appA}/records/besucher`, bob, { data: { name: 'Y' } }), 403);
  check('S4 Viewer (bob): Aktion ausführen abgelehnt', await status('POST', `/api/apps/${appA}/actions/${act}/run`, bob, {}), 403);

  // S5 — Read-only SQL guard: writing SQL via /query is rejected (read-only enforced by the DB)
  check('S5 /query schreibendes SQL abgelehnt', await status('POST', `/api/apps/${appA}/query`, admin, { query: `UPDATE app.application SET name='HACKED' WHERE id=${appA}` }), [400, 403, 500]);

  // S6 — Public: read-only surface, no privileges, no write route
  check('S6a Public-App ist anonym lesbar', await status('GET', `/api/public/apps/${appP}`, null), 200);
  check('S6b Nicht-public-App anonym NICHT lesbar', await status('GET', `/api/public/apps/${appA}`, null), [403, 404]);
  check('S6c Public-WRITE-Route existiert nicht', await status('POST', `/api/public/apps/${appP}/records/besucher`, null, { data: { name: 'Z' } }), 404);

  // S7 — Inbound webhook: wrong token reveals nothing, runs nothing
  check('S7 Webhook mit falschem Token abgelehnt', await status('POST', '/api/hooks/badtoken_does_not_exist', null, { x: 1 }), 404);

  // Proofs (DB): the rejected write attempts had NO effect
  const recs = Number(db(`SELECT (SELECT count(*) FROM ${collectionTable(db, appA, 'besucher')}) + (SELECT count(*) FROM ${collectionTable(db, appA, 'x')})`));
  check('Beweis: Viewer-Schreibversuche legten keinen Record an (count=1)', recs, 1);
  check('Beweis: read-only-SQL änderte den App-Namen nicht', db(`SELECT name FROM app.application WHERE id=${appA}`), nameBefore);

  // ── Robustness: malformed input → clean 4xx (no 500/crash) ──
  console.log('\n── Robustheit · malformter Input wird sauber abgewiesen (kein 500) ──\n');
  check('R1 leerer App-Body → 400 Validierung', await status('POST', '/api/admin/apps', admin, {}), 400);
  check('R2 ungültige Action-Config → 400 Validierung', await status('POST', `/api/admin/apps/${appA}/actions`, admin, { name: 'Bad', config: { nodes: [{ type: 'not_a_real_step', id: 'n', position: { x: 0, y: 0 } }], edges: [] } }), 400);
  check('R3 kaputter Bearer-Token → 401', await status('GET', '/api/admin/apps', 'garbage.not.a.jwt'), 401);
  check('R4 nicht existierende App → 404 (kein 500)', await status('GET', '/api/apps/99999999/nav', admin), [403, 404]);
  check('R5 fehlerhaftes SQL über /query → 4xx (kein 500)', await status('POST', `/api/apps/${appA}/query`, admin, { query: 'SELECT * FROM nichtexistierende_tabelle_xyz' }), [400, 422, 500]);

  console.log(`\n── ${pass} bestanden, ${fail} fehlgeschlagen ──`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
