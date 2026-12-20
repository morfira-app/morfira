import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Business rules in the data model (ADR 0405/0406, U13) against a **real**, fully migrated Postgres:
 * rules on the record as `CHECK`, status chains and “append only” (“nur anhängen”) as triggers. The question is the same
 * every time as with locking (“Festschreiben”, ADR 0320): does it take effect on a write path that does not go through the
 * record store — here the runtime role with raw SQL, like an action query or the console?
 *
 * Runs only with `TEST_PG_URL` as **superuser** of a database with `test`/`wegwerf` in its name, on which
 * `scripts/db/rollen.sql` has run. If the schema is missing, all migrations run first.
 */

const URL = process.env['TEST_PG_URL'];

const halter: { db?: pg.Pool } = {};
async function alsRolle(rolle: string): Promise<pg.PoolClient> {
  const c = await halter.db!.connect();
  await c.query(`SET ROLE ${rolle}`);
  const release = c.release.bind(c);
  c.release = ((e?: Error | boolean) => {
    void c.query('RESET ROLE').finally(() => release(e));
  }) as typeof c.release;
  return c;
}

vi.mock('../db/pool.js', () => ({
  pool: {
    query: (sql: string, p?: unknown[]) => halter.db!.query(sql, p),
    connect: () => halter.db!.connect(),
  },
  // The DDL service works as owner — as in production (ADR 0210).
  ddlPool: {
    query: (sql: string, p?: unknown[]) => halter.db!.query(sql, p),
    connect: () => alsRolle('app_owner'),
  },
  queryReadOnly: vi.fn(),
}));

const { applyCollectionSchema } = await import('../services/records/ddl.js');
const { resolveCollectionTable, toRecordError } =
  await import('../services/records/collection-table.js');

const SCHEMA = 'wegwerf_fr';
const actor = { username: 'admin', via: 'admin' as const };

interface Befund {
  field?: string;
  fields?: string[];
  code?: string;
  message?: string;
  bound?: string;
  allowed?: string[];
}

describe.skipIf(!URL)('Fachregeln im Datenmodell gegen Postgres', () => {
  let db: pg.Pool;
  let appId = 0;
  let rt: pg.PoolClient;

  /** What a write yields as runtime — translated as in the record store, or “durch” (passes). */
  const schreibe = async (collection: string, sql: string, p: unknown[] = []) => {
    try {
      await rt.query(sql, p);
      return 'durch' as const;
    } catch (err) {
      const t = await resolveCollectionTable(db, appId, collection);
      const ue = toRecordError(err, t!) as { issues?: Befund[] };
      return ue.issues?.[0] ?? { code: (err as { code?: string }).code ?? String(err) };
    }
  };
  /** The first finding of a DDL call — or “durch” (passes). */
  const ddl = async (p: Promise<unknown>) => {
    try {
      await p;
      return 'durch' as const;
    } catch (err) {
      return (err as { issues?: Befund[] }).issues?.[0] ?? { code: String(err) };
    }
  };
  const meta = async (collection: string) =>
    (
      await db.query(
        'SELECT meta FROM app.application_record_schema WHERE app_id = $1 AND collection = $2',
        [appId, collection]
      )
    ).rows[0]?.meta as Record<string, unknown>;

  const aufraeumen = async () => {
    await db.query('ALTER TABLE app.application DISABLE TRIGGER morfira_app_schutz');
    try {
      await db.query(`DELETE FROM app.application WHERE slug = 'fachregeln-test'`);
    } finally {
      await db.query('ALTER TABLE app.application ENABLE TRIGGER morfira_app_schutz');
    }
    await db.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
  };

  beforeAll(async () => {
    if (!/test|wegwerf/.test(URL ?? ''))
      throw new Error('TEST_PG_URL muss auf eine Wegwerf-DB zeigen');
    db = new pg.Pool({ connectionString: URL });
    halter.db = db;
    const da = await db.query(
      "SELECT to_regprocedure('app.collection_sync_ablauf(int,text,text)') AS f"
    );
    if (!da.rows[0].f) {
      execFileSync('pnpm', ['-s', 'db:migrate'], {
        cwd: resolve(import.meta.dirname, '../../../..'),
        env: { ...process.env, DATABASE_URL: URL },
        stdio: 'ignore',
      });
    }
    rt = await db.connect();
    await rt.query('SET ROLE app_rt');
  });

  beforeEach(async () => {
    await aufraeumen();
    const owner = await alsRolle('app_owner');
    try {
      appId = (
        await owner.query<{ id: number }>(
          `INSERT INTO app.application (slug, name, meta, db_schema)
           VALUES ('fachregeln-test', 'Fachregeln', '{}', $1) RETURNING id`,
          [SCHEMA]
        )
      ).rows[0]!.id;
      await owner.query(`CREATE SCHEMA ${SCHEMA}`);
      await owner.query(`GRANT USAGE ON SCHEMA ${SCHEMA} TO app_rt`);
      await owner.query(
        `ALTER DEFAULT PRIVILEGES FOR ROLE app_owner IN SCHEMA ${SCHEMA}
           GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_rt`
      );
    } finally {
      owner.release();
    }
  });

  afterAll(async () => {
    if (rt) {
      await rt.query('RESET ROLE');
      rt.release();
    }
    if (db) await aufraeumen();
    await db?.end();
  });

  describe('Regeln am Datensatz (ADR 0405)', () => {
    const FELDER = [
      { name: 'temperatur', type: 'number' as const },
      { name: 'massnahme', type: 'text' as const },
      { name: 'stunden', type: 'number' as const },
    ];
    const MASSNAHME = {
      name: 'massnahme_bei_ueberschreitung',
      when: 'temperatur > 7',
      check: 'NICHT(ISTLEER(massnahme))',
      message: 'Bei mehr als 7 °C gehört eine Maßnahme dazu.',
    };
    const VIERTEL = {
      name: 'viertelstunden',
      check: 'REST(stunden * 4; 1) = 0',
      message: 'Stunden nur in Viertelstunden.',
    };
    const anlegen = (rules: unknown[]) =>
      applyCollectionSchema(
        appId,
        'messungen',
        { fields: FELDER, rules: rules as never },
        { actor }
      );
    const insert = (werte: string) =>
      schreibe(
        'messungen',
        `INSERT INTO ${SCHEMA}.messungen (record_key, temperatur, massnahme, stunden) VALUES ${werte}`
      );

    it('lehnt an einem Weg vorbei am Record-Store ab — mit der Meldung des Admins am Feld', async () => {
      await anlegen([MASSNAHME, VIERTEL]);
      expect(await insert(`('m1', 9, NULL, 1)`)).toMatchObject({
        field: 'massnahme',
        code: 'rule',
        message: MASSNAHME.message,
        bound: 'massnahme_bei_ueberschreitung',
      });
      // Empty text is empty — as in the browser.
      expect(await insert(`('m2', 9, '', 1)`)).toMatchObject({ code: 'rule' });
      expect(await insert(`('m3', 9, 'Tür geschlossen', 1.25)`)).toBe('durch');
      // The condition does not apply — no obligation.
      expect(await insert(`('m4', 5, NULL, 2)`)).toBe('durch');
      // Empty violates nothing (like CHECK): without a temperature, no statement.
      expect(await insert(`('m5', NULL, NULL, NULL)`)).toBe('durch');
      expect(await insert(`('m6', 5, NULL, 1.3)`)).toMatchObject({
        field: 'stunden',
        code: 'rule',
        bound: 'viertelstunden',
      });
      expect(
        await schreibe(
          'messungen',
          `UPDATE ${SCHEMA}.messungen SET massnahme = NULL WHERE record_key = 'm3'`
        )
      ).toMatchObject({ code: 'rule', field: 'massnahme' });
    });

    it('zählt Bestand, der eine neue Regel verletzt, und lehnt mit der Zahl ab', async () => {
      await anlegen([]);
      await insert(`('a', 9, NULL, 1), ('b', 10, NULL, 1), ('c', 3, NULL, 1)`);
      expect(await ddl(anlegen([MASSNAHME]))).toMatchObject({
        code: 'rule_violations',
        field: 'massnahme',
        bound: '2',
      });
      // Nothing created — the table keeps accepting what the rule would forbid.
      expect(await insert(`('d', 9, NULL, 1)`)).toBe('durch');
    });

    it('prüft die Formel gegen die Felder, bevor irgendetwas angelegt wird', async () => {
      expect(
        await ddl(anlegen([{ ...MASSNAHME, check: 'NICHT(ISTLEER(massnahmen))' }]))
      ).toMatchObject({ code: 'rule_invalid', field: 'massnahmen', bound: MASSNAHME.name });
      expect(await ddl(anlegen([{ ...MASSNAHME, check: 'temperatur + 1' }]))).toMatchObject({
        code: 'rule_invalid',
      });
    });

    it('behält Regeln, die ein Weg nicht nennt — und zieht ein umbenanntes Feld mit', async () => {
      await anlegen([MASSNAHME]);
      await applyCollectionSchema(
        appId,
        'messungen',
        {
          fields: [
            { name: 'temp', type: 'number' },
            { name: 'massnahme', type: 'text' },
            { name: 'stunden', type: 'number' },
          ],
        },
        { actor, renames: [{ from: 'temperatur', to: 'temp' }], protection: 'replace' }
      );
      expect((await meta('messungen'))['rules']).toEqual([{ ...MASSNAHME, when: 'temp > 7' }]);
      expect(
        await schreibe(
          'messungen',
          `INSERT INTO ${SCHEMA}.messungen (record_key, temp, massnahme) VALUES ('x', 9, NULL)`
        )
      ).toMatchObject({ code: 'rule', field: 'massnahme' });
      // Removing a field that a rule reads: the rule names itself instead of silently vanishing.
      expect(
        await ddl(
          applyCollectionSchema(
            appId,
            'messungen',
            {
              fields: [
                { name: 'massnahme', type: 'text' },
                { name: 'stunden', type: 'number' },
              ],
            },
            { actor, confirmLoss: true }
          )
        )
      ).toMatchObject({ code: 'rule_invalid', field: 'temp' });
      // Explicitly gone: `rules: []`.
      await applyCollectionSchema(
        appId,
        'messungen',
        {
          fields: [
            { name: 'temp', type: 'number' },
            { name: 'massnahme', type: 'text' },
            { name: 'stunden', type: 'number' },
          ],
          rules: [],
        },
        { actor }
      );
      expect((await meta('messungen'))['rules']).toBeUndefined();
      expect(
        await schreibe(
          'messungen',
          `INSERT INTO ${SCHEMA}.messungen (record_key, temp, massnahme) VALUES ('y', 9, NULL)`
        )
      ).toBe('durch');
    });
  });

  describe('Statuskette (ADR 0406)', () => {
    const FELDER = [
      {
        name: 'status',
        type: 'select' as const,
        options: ['offen', 'bestellt', 'eingetroffen', 'abgeholt', 'storniert'],
      },
      { name: 'titel', type: 'text' as const },
    ];
    const KETTE = {
      status: {
        '': ['offen'],
        offen: ['bestellt', 'storniert'],
        bestellt: ['eingetroffen', 'storniert'],
        eingetroffen: ['abgeholt'],
      },
    };
    const setze = (key: string, status: string | null) =>
      schreibe(
        'vorbestellungen',
        `UPDATE ${SCHEMA}.vorbestellungen SET status = $1 WHERE record_key = $2`,
        [status, key]
      );

    beforeEach(async () => {
      await applyCollectionSchema(
        appId,
        'vorbestellungen',
        { fields: FELDER, transitions: KETTE },
        { actor }
      );
    });

    it('der Anfang ist vorgegeben, jeder Schritt geprüft, Endzustände bleiben', async () => {
      expect(
        await schreibe(
          'vorbestellungen',
          `INSERT INTO ${SCHEMA}.vorbestellungen (record_key, status) VALUES ('v0', 'abgeholt')`
        )
      ).toMatchObject({ code: 'transition', field: 'status', bound: '', allowed: ['offen'] });
      expect(
        await schreibe(
          'vorbestellungen',
          `INSERT INTO ${SCHEMA}.vorbestellungen (record_key, status) VALUES ('v1', 'offen')`
        )
      ).toBe('durch');
      expect(await setze('v1', 'abgeholt')).toMatchObject({
        code: 'transition',
        bound: 'offen',
        allowed: ['bestellt', 'storniert'],
      });
      expect(await setze('v1', 'bestellt')).toBe('durch');
      expect(await setze('v1', 'eingetroffen')).toBe('durch');
      expect(await setze('v1', 'abgeholt')).toBe('durch');
      // Final state: no way back, not even into nothing.
      expect(await setze('v1', 'offen')).toMatchObject({ code: 'transition', allowed: [] });
      expect(await setze('v1', null)).toMatchObject({ code: 'transition' });
      // Changing another field stays free.
      expect(
        await schreibe(
          'vorbestellungen',
          `UPDATE ${SCHEMA}.vorbestellungen SET titel = 'neu' WHERE record_key = 'v1'`
        )
      ).toBe('durch');
    });

    it('legt den Trigger an und nimmt ihn mit `transitions: {}` wieder weg', async () => {
      const trigger = async () =>
        (
          await db.query(
            `SELECT count(*)::int AS n FROM pg_trigger
              WHERE tgrelid = to_regclass($1) AND tgname = 'morfira_ablauf'`,
            [`${SCHEMA}.vorbestellungen`]
          )
        ).rows[0].n as number;
      expect(await trigger()).toBe(1);
      // A path without chains (assistant with only fields): they stay.
      await applyCollectionSchema(appId, 'vorbestellungen', { fields: FELDER }, { actor });
      expect(await trigger()).toBe(1);
      await applyCollectionSchema(
        appId,
        'vorbestellungen',
        { fields: FELDER, transitions: {} },
        { actor }
      );
      expect(await trigger()).toBe(0);
    });
  });

  describe('Nur anhängen (ADR 0406)', () => {
    const FELDER = [
      { name: 'geraet', type: 'text' as const },
      { name: 'ergebnis', type: 'select' as const, options: ['bestanden', 'nicht bestanden'] },
    ];

    beforeEach(async () => {
      await applyCollectionSchema(
        appId,
        'pruefungen',
        { fields: FELDER, appendOnly: true },
        { actor }
      );
      await rt.query(
        `INSERT INTO ${SCHEMA}.pruefungen (record_key, geraet, ergebnis) VALUES ('p1', 'PG-1', 'bestanden')`
      );
    });

    it('anlegen ja, ändern und löschen nie', async () => {
      expect(
        await schreibe(
          'pruefungen',
          `INSERT INTO ${SCHEMA}.pruefungen (record_key, geraet, ergebnis) VALUES ('p2', 'PG-2', 'nicht bestanden')`
        )
      ).toBe('durch');
      expect(
        await schreibe(
          'pruefungen',
          `UPDATE ${SCHEMA}.pruefungen SET ergebnis = 'nicht bestanden' WHERE record_key = 'p1'`
        )
      ).toMatchObject({ code: 'locked', field: 'ergebnis' });
      expect(
        await schreibe('pruefungen', `DELETE FROM ${SCHEMA}.pruefungen WHERE record_key = 'p1'`)
      ).toMatchObject({ code: 'locked_record' });
    });

    it('lässt sich nicht wegnehmen, solange es Zeilen gibt — nur der Betreiber hebt es auf', async () => {
      expect(
        await ddl(
          applyCollectionSchema(
            appId,
            'pruefungen',
            { fields: FELDER, appendOnly: false },
            { actor }
          )
        )
      ).toMatchObject({ code: 'protected_rows' });
      // A path that does not name it also does not remove it.
      await applyCollectionSchema(
        appId,
        'pruefungen',
        { fields: FELDER },
        { actor, protection: 'replace' }
      );
      expect((await meta('pruefungen'))['appendOnly']).toBe(true);
      await db.query(
        "SELECT * FROM app.aufbewahrung_aufheben($1, 'Prüfstand-Aufräumen', 'admin')",
        [appId]
      );
      expect((await meta('pruefungen'))['appendOnly']).toBeUndefined();
      expect(
        await schreibe('pruefungen', `DELETE FROM ${SCHEMA}.pruefungen WHERE record_key = 'p1'`)
      ).toBe('durch');
    });
  });
});
