#!/usr/bin/env node
// Runs all backend tests that need a real Postgres (`TEST_PG_URL`), and fails if even
// one is skipped.
//
// Why a separate step: without `TEST_PG_URL` each of these files skips itself
// (`describe.skipIf(!URL)`) — and “übersprungen” (skipped) looks like “passed” in the gate. Until 2026-10-27
// none of them ever ran in CI (spike V2, finding B-V2-1).
//
// Verbunden wird als Superuser, außer eine Datei trägt `// pg-tests: rolle=app_owner` (sie legt App-Schemas
// that belong to `app_owner` in operation — created as superuser, the log trigger denied them
// access).
//
// Each file gets its **own** database, copied from a template that arises as in operation
// (`scripts/db/rollen.sql`, all migrations as `app_owner` — they rely on its
// search path). Against a shared database the files interfered with each other: several recreate the schema `app`
// in part, and the “fully migrated” tests migrate only if it is missing entirely.
//
// The script finds the files itself (whoever reads `TEST_PG_URL`) — a new Postgres test file
// is thus included without any further entry.
//
// Invocation (from `morfira-apps/`): TEST_PG_URL points as superuser at a throwaway instance, the name of the
// database contains `test` or `wegwerf`; besides, the script creates `<name>_vorlage` and `<name>_<n>`.
//   TEST_PG_URL=postgres://postgres:wegwerf@127.0.0.1:5499/wegwerf pnpm test:pg

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';

const URL_ADMIN = process.env['TEST_PG_URL'];
if (!URL_ADMIN) {
  console.error(
    '✗ TEST_PG_URL fehlt — ohne Datenbank würde jeder Postgres-Test still übersprungen.'
  );
  process.exit(1);
}
const basis = new URL(URL_ADMIN);
const NAME = basis.pathname.slice(1);
if (!/test|wegwerf/.test(NAME)) {
  console.error('✗ TEST_PG_URL muss auf eine Wegwerf-DB zeigen (Name mit „test“ oder „wegwerf“).');
  process.exit(1);
}

const APPS = join(import.meta.dirname, '..');
const BACKEND = join(APPS, 'apps', 'backend');
const ROLLEN = readFileSync(join(APPS, '..', 'scripts', 'db', 'rollen.sql'), 'utf8');
const pg = createRequire(join(BACKEND, 'package.json'))('pg');
const LIEST_URL = /env\[['"]TEST_PG_URL['"]\]|env\.TEST_PG_URL/;
// A file that must work as owner like the DDL in operation says so explicitly; otherwise superuser.
const ALS_EIGENTUEMER = /^\/\/ pg-tests: rolle=app_owner/m;
const PASSWORT = 'wegwerf';

const urlFuer = (db, user, pw) => {
  const u = new URL(URL_ADMIN);
  u.pathname = `/${db}`;
  if (user) {
    u.username = user;
    u.password = pw;
  }
  return u.toString();
};
async function sql(db, text) {
  const c = new pg.Client({ connectionString: urlFuer(db) });
  await c.connect();
  try {
    await c.query(text);
  } finally {
    await c.end();
  }
}
const neueDb = async (name, vorlage) => {
  await sql(NAME, `DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  await sql(NAME, `CREATE DATABASE "${name}"${vorlage ? ` TEMPLATE "${vorlage}"` : ''}`);
};

function dateien(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'dist') continue;
    const pfad = join(dir, name);
    if (statSync(pfad).isDirectory()) out.push(...dateien(pfad));
    else if (name.endsWith('.test.ts') && LIEST_URL.test(readFileSync(pfad, 'utf8')))
      out.push(pfad);
  }
  return out;
}

const tests = dateien(join(BACKEND, 'src'))
  .map((p) => relative(BACKEND, p))
  .sort();
if (!tests.length) {
  console.error('✗ Keine Postgres-Tests gefunden — übersprungen ist nicht bestanden.');
  process.exit(1);
}

// ── Template as in operation: roles, migrations as app_owner, roles once more (re-apply privileges)
const VORLAGE = `${NAME}_vorlage`;
console.log(`== Vorlage ${VORLAGE}: Rollen und alle Migrationen`);
await neueDb(VORLAGE);
const passwoerter = ['app_owner', 'app_rt', 'app_reader']
  .map((r) => `ALTER ROLE ${r} PASSWORD '${PASSWORT}';`)
  .join('\n');
await sql(VORLAGE, `${ROLLEN}\n${passwoerter}`);
execFileSync('pnpm', ['-s', 'db:migrate'], {
  cwd: APPS,
  stdio: ['ignore', 'ignore', 'inherit'],
  env: { ...process.env, DATABASE_URL: urlFuer(VORLAGE, 'app_owner', PASSWORT) },
});
await sql(VORLAGE, ROLLEN);

// ── One copy per file; the roles' search paths apply per database and do not travel with it
console.log(`== ${tests.length} Postgres-Testdateien, je eine eigene Datenbank`);
const tmp = mkdtempSync(join(tmpdir(), 'pg-tests-'));
const summe = { dateien: 0, bestanden: 0, fehlgeschlagen: 0, uebersprungen: 0 };
const rot = [];
try {
  for (const [i, datei] of tests.entries()) {
    const db = `${NAME}_${i + 1}`;
    await neueDb(db, VORLAGE);
    await sql(db, ROLLEN);
    const bericht = join(tmp, `${i}.json`);
    const eigentuemer = ALS_EIGENTUEMER.test(readFileSync(join(BACKEND, datei), 'utf8'));
    const url = eigentuemer ? urlFuer(db, 'app_owner', PASSWORT) : urlFuer(db);
    let status = 0;
    try {
      execFileSync(
        'npx',
        [
          'vitest',
          'run',
          '--reporter=default',
          '--reporter=json',
          `--outputFile.json=${bericht}`,
          datei,
        ],
        { cwd: BACKEND, stdio: 'inherit', env: { ...process.env, TEST_PG_URL: url } }
      );
    } catch (e) {
      status = typeof e.status === 'number' ? e.status : 1;
    }
    let r;
    try {
      r = JSON.parse(readFileSync(bericht, 'utf8'));
    } catch {
      r = {
        testResults: [],
        numPassedTests: 0,
        numFailedTests: 1,
        numPendingTests: 0,
        numTodoTests: 0,
      };
    }
    summe.dateien += r.testResults.length;
    summe.bestanden += r.numPassedTests;
    summe.fehlgeschlagen += r.numFailedTests;
    summe.uebersprungen += r.numPendingTests + r.numTodoTests;
    if (
      status !== 0 ||
      r.numFailedTests ||
      r.numPendingTests ||
      r.numTodoTests ||
      !r.numPassedTests
    ) {
      rot.push(datei);
    }
    await sql(NAME, `DROP DATABASE IF EXISTS "${db}" WITH (FORCE)`);
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
  await sql(NAME, `DROP DATABASE IF EXISTS "${VORLAGE}" WITH (FORCE)`);
}

if (rot.length || summe.dateien !== tests.length) {
  console.error(
    `✗ Postgres-Tests: ${summe.fehlgeschlagen} fehlgeschlagen, ${summe.uebersprungen} übersprungen, ` +
      `${summe.dateien} von ${tests.length} Dateien gelaufen.`
  );
  for (const d of rot) console.error(`  ✗ ${d}`);
  process.exit(1);
}
console.log(
  `✓ ${tests.length} Dateien, ${summe.bestanden} Tests gegen Postgres, keiner übersprungen.`
);
