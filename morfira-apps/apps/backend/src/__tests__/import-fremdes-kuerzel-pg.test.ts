import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strToU8, zipSync } from 'fflate';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ContextTree } from '@morfira/types';
import type { AppBundle } from '@morfira/zod-schemas';

/**
 * An app under a **different abbreviation** (`Kürzel`) — import, package, template — against a
 * real, fully migrated Postgres (ADR 0497, follow-up on app look D1–D4). The way test environments
 * and the test stack run: login as superuser, **without per-app roles** (`APP_DB_ROLE_SECRET`
 * empty), reader `app_reader`.
 *
 * - **D1** A bundle of the app `laden` (schema `laden`) is created as `dorfladen` while the source
 *   app is on the same instance. A query names `laden.vorbestellungen` in SQL, which the parser
 *   does not recognize (`ILIKE '%' || … || '%'`) — until then it silently read the data of the
 *   **source app** (`app_reader` sees all app schemas without roles). Fixed jump targets
 *   `/laden/…` led into the source app.
 * - **D2** Queries without a schema (that is how the assistant writes them, that is how the gallery
 *   templates deliver them) failed without per-app roles with `relation … does not exist` — for
 *   reading and writing alike.
 * - **D3/D4** Without a DDL pool (a superuser creates the tables, finding N2) a package import
 *   fails on `_suche`, and the cleanup left the app without a schema (N1). With `role=app_owner`
 *   on the DDL pool it succeeds; the cleanup leaves nothing behind in either case.
 *
 * Runs only with `TEST_PG_URL` (superuser of a throwaway DB, name containing `test`/`wegwerf`).
 */

const URL = process.env['TEST_PG_URL'];

/** The login of `TEST_PG_URL`, but as role `rolle` — without a password (ADR 0497, D4). */
function alsRolle(rolle: string): string {
  const u = new globalThis.URL(URL ?? 'postgres://x@127.0.0.1/x');
  u.searchParams.set('options', `-c role=${rolle}`);
  return u.toString();
}

type Module = {
  transfer: typeof import('../services/app-transfer.js');
  paket: typeof import('../services/app-package.js');
  pool: typeof import('../db/pool.js');
  schema: typeof import('../services/app-schema.js');
  authored: typeof import('../services/actions/authored-session.js');
  tokens: typeof import('@morfira/token-resolver');
};
const offen: pg.Pool[] = [];

/**
 * Loads the services with a database configuration — `ddl: false` like the test stack today (only
 * `DATABASE_URL`, superuser), otherwise with a DDL pool as `app_owner`.
 */
async function lade(opts: { ddl: boolean }): Promise<Module> {
  process.env['DATABASE_URL'] = URL;
  process.env['READ_DATABASE_URL'] = alsRolle('app_reader');
  if (opts.ddl) process.env['DDL_DATABASE_URL'] = alsRolle('app_owner');
  else delete process.env['DDL_DATABASE_URL'];
  delete process.env['APP_DB_ROLE_SECRET'];
  vi.resetModules();
  const m: Module = {
    transfer: await import('../services/app-transfer.js'),
    paket: await import('../services/app-package.js'),
    pool: await import('../db/pool.js'),
    schema: await import('../services/app-schema.js'),
    authored: await import('../services/actions/authored-session.js'),
    tokens: await import('@morfira/token-resolver'),
  };
  for (const p of [m.pool.pool, m.pool.readPool, m.pool.ddlPool])
    if (!offen.includes(p)) offen.push(p);
  return m;
}

/**
 * SQL that `node-sql-parser` rejects (`ILIKE '%' || … || '%'`, `substring(… from …)`) — valid
 * Postgres, as in five queries from `/dach` and `/laden`.
 */
const OFFENE_VORBESTELLUNGEN = `SELECT v.kunde, substring(v.kunde from '^\\w+') AS kurz
  FROM laden.vorbestellungen v
 WHERE v.status <> 'abgeholt' AND v.kunde ILIKE '%' || trim(\${params.suche}) || '%'
 ORDER BY v.kunde`;

function ladenBuendel(): AppBundle {
  return {
    morfiraExport: 1,
    application: { slug: 'laden', name: 'Dorfladen', dbSchema: 'laden' },
    recordSchemas: [
      {
        collection: 'vorbestellungen',
        fields: [
          { name: 'kunde', type: 'text' },
          { name: 'abholdatum', type: 'date' },
          { name: 'status', type: 'text' },
        ],
      },
      {
        // Subject to retention (ADR 0320): the protection on the app row counts here when deleting.
        collection: 'rechnungen',
        fields: [
          { name: 'nr', type: 'text' },
          { name: 'status', type: 'text' },
        ],
        lock: { field: 'status', values: ['offen', 'bezahlt'] },
        retention: { years: 8 },
      },
    ],
    pages: [
      {
        slug: 'start',
        sortOrder: 0,
        meta: { title: 'Start' },
        elements: [
          {
            element_type: 'table',
            ref_name: 'offen',
            config: {
              options: {
                rowActions: [{ type: 'navigate', url: '/laden/abholung?kunde=${row.kunde}' }],
              },
            },
            data_source: { type: 'sql', query: OFFENE_VORBESTELLUNGEN },
            sort_order: 0,
          },
          {
            element_type: 'kpi',
            ref_name: 'kachel',
            config: { url: '/laden/abholung' },
            data_source: { type: 'sql', query: 'SELECT count(*) AS value FROM vorbestellungen' },
            sort_order: 1,
          },
        ],
      },
      { slug: 'abholung', sortOrder: 1, meta: { title: 'Abholung' }, elements: [] },
    ],
  } as unknown as AppBundle;
}

/** A package (ADR 0241) from the bundle; `kaputt` (broken) forces an error when loading the
/** data. */
function paketDatei(dir: string, kaputt: boolean): string {
  const datei = join(dir, `paket-${kaputt ? 'kaputt' : 'gut'}.zip`);
  const zeile = kaputt
    ? 'kein json\n'
    : `${JSON.stringify({ recordKey: 'v1', data: { kunde: 'Paket', status: 'offen' } })}\n`;
  writeFileSync(
    datei,
    zipSync({
      'manifest.json': strToU8(
        JSON.stringify({
          format: 'morfira-app-package',
          version: 1,
          exportedAt: '2026-11-20T00:00:00Z',
          app: { slug: 'laden', name: 'Dorfladen' },
          tables: [{ collection: 'vorbestellungen', rows: 1 }],
        })
      ),
      'bundle.json': strToU8(JSON.stringify(ladenBuendel())),
      'data/vorbestellungen.jsonl': strToU8(zeile),
    })
  );
  return datei;
}

describe.skipIf(!URL)('App unter anderem Kürzel (Postgres, ohne Rollen je App)', () => {
  let db: pg.Pool;
  let dir = '';
  const sql = (text: string, params: unknown[] = []) => db.query(text, params);
  const appVon = async (slug: string) =>
    (await sql('SELECT id, db_schema FROM app.application WHERE slug = $1', [slug])).rows[0] as
      | { id: number; db_schema: string }
      | undefined;
  const schemaDa = async (name: string) =>
    (await sql('SELECT 1 FROM pg_namespace WHERE nspname = $1', [name])).rows.length > 0;

  beforeAll(() => {
    if (!/test|wegwerf/.test(URL ?? ''))
      throw new Error('TEST_PG_URL muss auf eine Wegwerf-DB zeigen');
    db = new pg.Pool({ connectionString: URL, max: 2 });
    dir = mkdtempSync(join(tmpdir(), 'import-kuerzel-'));
  });

  afterAll(async () => {
    rmSync(dir, { recursive: true, force: true });
    await Promise.all(offen.map((p) => p.end().catch(() => undefined)));
    await db?.end();
  });

  it('D1: Abfragen und Sprungziele zeigen nach dem Import auf die neue App, nicht auf die Quelle', async () => {
    const m = await lade({ ddl: true });
    // The source app is on the same instance — the copy must not read its data.
    const quelle = await m.transfer.importApp(ladenBuendel(), { username: 'admin' });
    expect(quelle.slug).toBe('laden');
    const kopie = await m.transfer.importApp(ladenBuendel(), {
      username: 'admin',
      slug: 'dorfladen',
    });
    const app = (await appVon('dorfladen'))!;
    expect(app.db_schema).toBe('dorfladen');
    await sql(
      `INSERT INTO laden.vorbestellungen (record_key, kunde, status) VALUES ('q', 'QUELLE', 'offen')`
    );
    await sql(
      `INSERT INTO dorfladen.vorbestellungen (record_key, kunde, status) VALUES ('k', 'KOPIE', 'offen')`
    );

    const elemente = (
      await sql(
        `SELECT e.ref_name, e.config, e.data_source FROM app.application_page_element e
           JOIN app.application_page p ON p.id = e.page_id WHERE p.app_id = $1`,
        [kopie.appId]
      )
    ).rows as Array<{ ref_name: string; config: unknown; data_source: { query: string } }>;
    const offenQuery = elemente.find((e) => e.ref_name === 'offen')!.data_source.query;
    const { text: abfrage, values } = m.tokens.resolveSqlTokens(
      offenQuery,
      { params: { suche: '' } } as unknown as ContextTree,
      false
    );
    const zeilen = await m.pool.queryReadOnly(abfrage, values, 5000, { appId: kopie.appId });
    // First the essential: the copy reads its own data, not silently that of the source.
    expect(zeilen.rows.map((r) => r['kunde'])).toEqual(['KOPIE']);
    expect(offenQuery).toContain('FROM dorfladen.vorbestellungen v');
    const text = JSON.stringify(elemente);
    expect(text).not.toMatch(/\/laden[/?#"]/);
    expect(text).toContain('/dorfladen/abholung?kunde=${row.kunde}');
    expect(text).toContain('"url":"/dorfladen/abholung"');
    expect(kopie.pathRewrite).toEqual({ from: 'laden', to: 'dorfladen', rewritten: 2 });
    expect(kopie.schemaRewrite).toMatchObject({ from: 'laden', to: 'dorfladen', blocked: [] });
  }, 120_000);

  it('D1: eine Fassung der Quell-App, in die Kopie zurückgeholt, zeigt ebenfalls auf die Kopie', async () => {
    const m = await lade({ ddl: true });
    const app = (await appVon('dorfladen'))!;
    // Like `versions/from-bundle` + `restore` with an imported bundle (ADR 0444 § 11).
    await m.transfer.replaceAppFromBundle(app.id, ladenBuendel(), 'admin', { herkunft: 'fremd' });
    const text = JSON.stringify(
      (
        await sql(
          `SELECT e.config, e.data_source FROM app.application_page_element e
             JOIN app.application_page p ON p.id = e.page_id WHERE p.app_id = $1`,
          [app.id]
        )
      ).rows
    );
    expect(text).not.toMatch(/\/laden[/?#"]/);
    expect(text).not.toMatch(/\bladen\./);
    expect(text).toContain('FROM dorfladen.vorbestellungen v');
    expect(text).toContain('"url":"/dorfladen/abholung"');
  }, 120_000);

  it('D2: Abfragen ohne Schema finden ihre Tabellen ohne Rollen je App — lesend und schreibend', async () => {
    const m = await lade({ ddl: true });
    const app = (await appVon('dorfladen'))!;
    const lesen = await m.pool.queryReadOnly(
      'SELECT count(*)::int AS value FROM vorbestellungen',
      [],
      5000,
      { appId: app.id }
    );
    expect(lesen.rows[0]?.['value']).toBe(1);

    const client = await m.pool.pool.connect();
    try {
      await client.query('BEGIN');
      const vorher = (await client.query("SELECT current_setting('search_path') AS p")).rows[0].p;
      const ctx = { client, context: { app: { APP_ID: app.id } } as Pick<ContextTree, 'app'> };
      await m.authored.runAuthoredSql(
        ctx,
        "INSERT INTO vorbestellungen (record_key, kunde, status) VALUES ('w', 'GESCHRIEBEN', 'offen')",
        []
      );
      // The platform steps of the same run then search as before.
      expect((await client.query("SELECT current_setting('search_path') AS p")).rows[0].p).toBe(
        vorher
      );
      const n = await client.query(
        "SELECT count(*)::int AS n FROM dorfladen.vorbestellungen WHERE kunde = 'GESCHRIEBEN'"
      );
      expect(n.rows[0].n).toBe(1);
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  }, 120_000);

  it('D2: jede SQL-Quelle der Galerie-Vorlagen läuft in einer daraus angelegten App', async () => {
    const m = await lade({ ddl: true });
    const vorlagen = (
      await sql(
        `SELECT name, bundle FROM app.app_template WHERE name IN ('Dorfladen', 'Architekturbüro') ORDER BY name`
      )
    ).rows as Array<{ name: string; bundle: AppBundle }>;
    expect(vorlagen.map((v) => v.name)).toEqual(['Architekturbüro', 'Dorfladen']);
    const fehler: string[] = [];
    let quellen = 0;
    for (const [i, v] of vorlagen.entries()) {
      const neu = await m.transfer.importApp(v.bundle, { username: 'admin', slug: `vorlage-${i}` });
      const elemente = (
        await sql(
          `SELECT p.slug AS seite, e.ref_name, e.data_source FROM app.application_page_element e
             JOIN app.application_page p ON p.id = e.page_id
            WHERE p.app_id = $1 AND e.data_source->>'type' = 'sql'`,
          [neu.appId]
        )
      ).rows as Array<{ seite: string; ref_name: string; data_source: { query: string } }>;
      for (const e of elemente) {
        quellen += 1;
        const context = {
          sys: { TODAY: '2026-11-20' },
          user: { USERNAME: 'admin', RECORD: '' },
          app: { APP_ID: neu.appId, APP_SLUG: neu.slug },
          // Every element that the query names, empty (search field without input) — as on first
          // load.
          page: {
            PAGE_SLUG: e.seite,
            elements: Object.fromEntries(
              [...e.data_source.query.matchAll(/page\.elements\.(\w+)/g)].map((t) => [
                t[1],
                { value: '' },
              ])
            ),
          },
          params: {},
          flow: {},
        } as unknown as ContextTree;
        const { text, values } = m.tokens.resolveSqlTokens(e.data_source.query, context, false);
        try {
          await m.pool.queryReadOnly(text, values, 5000, { appId: neu.appId });
        } catch (err) {
          fehler.push(`${v.name}/${e.seite}/${e.ref_name}: ${(err as Error).message}`);
        }
      }
    }
    expect(quellen).toBeGreaterThan(20);
    expect(fehler).toEqual([]);
  }, 120_000);

  it('D4: ohne DDL-Pool gehören neue Tabellen dem Superuser — Paket-Import scheitert, der Start warnt', async () => {
    const m = await lade({ ddl: false });
    expect(await m.schema.pruefeDdlRolle()).toMatch(/not app_owner/);
    await expect(
      m.paket.importAppPackage(paketDatei(dir, false), {
        slug: 'ohne-ddl',
        username: 'admin',
        origin: 'file',
      })
    ).rejects.toThrow(/permission denied/);
    // D3: this failure, too, leaves nothing behind.
    expect(await appVon('ohne-ddl')).toBeUndefined();
    expect(await schemaDa('ohne_ddl')).toBe(false);

    const richtig = await lade({ ddl: true });
    expect(await richtig.schema.pruefeDdlRolle()).toBeNull();
    const ok = await richtig.paket.importAppPackage(paketDatei(dir, false), {
      slug: 'mit-ddl',
      username: 'admin',
      origin: 'file',
    });
    expect(ok.rows).toEqual([{ collection: 'vorbestellungen', rows: 1 }]);
    const besitzer = await sql(
      `SELECT tableowner FROM pg_tables WHERE schemaname = 'mit_ddl' AND tablename = 'vorbestellungen'`
    );
    expect(besitzer.rows[0]?.tableowner).toBe('app_owner');
  }, 120_000);

  it('D3: ein gescheiterter Paket-Import hinterlässt weder App noch Schema — mit und ohne DDL-Pool', async () => {
    for (const ddl of [false, true]) {
      const m = await lade({ ddl });
      const slug = ddl ? 'kaputt-mit-ddl' : 'kaputt-ohne-ddl';
      await expect(
        m.paket.importAppPackage(paketDatei(dir, true), { slug, username: 'admin', origin: 'file' })
      ).rejects.toThrow(/JSON/);
      expect(await appVon(slug), slug).toBeUndefined();
      expect(await schemaDa(slug.replace(/-/g, '_')), slug).toBe(false);
    }
  }, 120_000);
});
