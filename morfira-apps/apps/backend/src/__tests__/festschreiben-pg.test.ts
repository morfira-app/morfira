import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Lock (“Festschreiben”) and retention obligation against a **real**, fully migrated Postgres
 * (ADR 0320, spike V3). The protection lives in the trigger `morfira_schutz` — the spike's question
 * is how it interacts with everything else that writes to a row: history (ADR 0213), auto values
 * (0259), foreign keys with “cascade delete”/“clear”, the rollback of an AI run (0251), “clear”,
 * deleting an app — and under which role (runtime, write role of an app).
 *
 * Runs only with `TEST_PG_URL` as **superuser** of a database with `test`/`wegwerf` in its name, on which
 * `scripts/db/rollen.sql` ran (the roles `app_owner`/`app_rt` must exist). If the schema is missing,
 * all migrations run first.
 */

const URL = process.env['TEST_PG_URL'];

const halter: { db?: pg.Pool } = {};
/** A client under a fixed role; when handed back, without one again (otherwise the pool shares it that way). */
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

const { laufRuecknehmen } = await import('../services/records/lauf-ruecknahme.js');
const { applyCollectionSchema, applyCollectionSchemas, dropCollection, truncateCollection } =
  await import('../services/records/ddl.js');
const { executePolicy } = await import('../services/retention/runner.js');
await import('../services/retention/actions.js');

interface PgFehler {
  code: string;
  message: string;
  detail: Record<string, unknown> | null;
}

/** The `detail` of the protection trigger is JSON; any other `detail` (Postgres text) is left out. */
function alsJson(detail: string | undefined): Record<string, unknown> | null {
  if (!detail) return null;
  try {
    return JSON.parse(detail) as Record<string, unknown>;
  } catch {
    return null;
  }
}

async function fehler(p: Promise<unknown>): Promise<PgFehler> {
  try {
    await p;
  } catch (err) {
    const e = err as { code: string; message: string; detail?: string };
    return { code: e.code, message: e.message, detail: alsJson(e.detail) };
  }
  throw new Error('erwartet: Fehler — es ging durch');
}

const SCHEMA = 'wegwerf_fs';
const jahr = Number(
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric' }).format(
    new Date()
  )
);

describe.skipIf(!URL)('Festschreiben und Aufbewahren gegen Postgres', () => {
  let db: pg.Pool;
  let appId = 0;
  /** As owner (like the DDL service) or as runtime — one fixed client each. */
  let owner: pg.PoolClient;
  let rt: pg.PoolClient;

  const LOCK = {
    field: 'status',
    values: ['festgeschrieben', 'versendet', 'storniert'],
    editable: ['versendet_am'],
  };
  const tabelle = async (
    collection: string,
    fields: unknown[],
    keyField: string | null,
    meta: Record<string, unknown>
  ) => {
    await owner.query(
      `INSERT INTO app.application_record_schema (app_id, collection, fields, key_field, meta)
       VALUES ($1, $2, $3::jsonb, $4, $5::jsonb)`,
      [appId, collection, JSON.stringify(fields), keyField, JSON.stringify(meta)]
    );
    await owner.query('SELECT app.collection_create_table($1, $2, $3, $4::jsonb, $5)', [
      appId,
      SCHEMA,
      collection,
      JSON.stringify(fields),
      keyField,
    ]);
    await owner.query('SELECT app.collection_sync_auto($1, $2, $3)', [appId, SCHEMA, collection]);
    await owner.query('SELECT app.collection_sync_schutz($1, $2, $3)', [appId, SCHEMA, collection]);
  };
  const historie = async (collection: string, key: string) =>
    (
      await db.query<{ action: string; status: string | null }>(
        `SELECT action, data->>'status' AS status FROM app.application_record_history
          WHERE app_id = $1 AND collection = $2 AND record_key = $3 ORDER BY id`,
        [appId, collection, key]
      )
    ).rows;

  /** The test app with everything — as superuser bypassing the protection, which the cases check themselves. */
  const aufraeumen = async () => {
    await db.query('ALTER TABLE app.application DISABLE TRIGGER morfira_app_schutz');
    await db.query('ALTER TABLE app.application_resource DISABLE TRIGGER morfira_ressource_schutz');
    try {
      await db.query(`DELETE FROM app.application WHERE slug = 'festschreiben-test'`);
    } finally {
      await db.query('ALTER TABLE app.application ENABLE TRIGGER morfira_app_schutz');
      await db.query(
        'ALTER TABLE app.application_resource ENABLE TRIGGER morfira_ressource_schutz'
      );
    }
    await db.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
  };

  beforeAll(async () => {
    if (!/test|wegwerf/.test(URL ?? ''))
      throw new Error('TEST_PG_URL muss auf eine Wegwerf-DB zeigen');
    db = new pg.Pool({ connectionString: URL });
    halter.db = db;
    const da = await db.query(
      "SELECT to_regprocedure('app.collection_sync_schutz(int,text,text)') AS f"
    );
    if (!da.rows[0].f) {
      execFileSync('pnpm', ['-s', 'db:migrate'], {
        cwd: resolve(import.meta.dirname, '../../../..'),
        env: { ...process.env, DATABASE_URL: URL },
        stdio: 'ignore',
      });
    }
    owner = await db.connect();
    await owner.query('SET ROLE app_owner');
    rt = await db.connect();
    await rt.query('SET ROLE app_rt');
  });

  beforeEach(async () => {
    // A fresh app per case.
    await aufraeumen();
    await db.query(`DROP ROLE IF EXISTS ${SCHEMA}_schreibtest`);
    appId = (
      await owner.query<{ id: number }>(
        `INSERT INTO app.application (slug, name, meta, db_schema)
         VALUES ('festschreiben-test', 'Festschreiben', '{}', $1) RETURNING id`,
        [SCHEMA]
      )
    ).rows[0]!.id;
    await owner.query(`CREATE SCHEMA ${SCHEMA}`);
    await owner.query(`GRANT USAGE ON SCHEMA ${SCHEMA} TO app_rt`);
    await owner.query(
      `ALTER DEFAULT PRIVILEGES FOR ROLE app_owner IN SCHEMA ${SCHEMA}
         GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_rt`
    );
    await tabelle('kunden', [{ name: 'name', type: 'text', required: true }], null, {});
    await tabelle(
      'rechnungen',
      [
        { name: 'nummer', type: 'text', auto: { kind: 'sequence', format: 'R-{0000}' } },
        {
          name: 'status',
          type: 'select',
          options: ['entwurf', 'festgeschrieben', 'versendet', 'storniert'],
        },
        { name: 'betrag', type: 'number' },
        {
          name: 'kunde',
          type: 'reference',
          reference: { collection: 'kunden', onDelete: 'cascade' },
        },
        { name: 'versendet_am', type: 'datetime' },
      ],
      'nummer',
      { lock: LOCK, retention: { years: 8 } }
    );
    await owner.query('SELECT app.collection_add_foreign_keys($1, $2, $3::jsonb)', [
      SCHEMA,
      'rechnungen',
      JSON.stringify([
        {
          name: 'kunde',
          type: 'reference',
          reference: { collection: 'kunden', onDelete: 'cascade' },
        },
      ]),
    ]);
    await tabelle('belege', [{ name: 'titel', type: 'text' }], null, { retention: { years: 8 } });
    await tabelle('notizen', [{ name: 'text', type: 'text' }], null, {
      lock: { field: 'fertig', values: ['true'] },
    });
    // The notes get a boolean lock field — added afterwards, because `tabelle` creates it.
    await owner.query(`ALTER TABLE ${SCHEMA}.notizen ADD COLUMN fertig boolean`);
  });

  afterAll(async () => {
    // Back into the pool without a role — otherwise the cleanup below runs as runtime.
    for (const c of [owner, rt]) {
      if (!c) continue;
      await c.query('RESET ROLE');
      c.release();
    }
    if (db) await aufraeumen();
    await db?.end();
  });

  const neueRechnung = async (status = 'entwurf', extra = '') => {
    await rt.query(`INSERT INTO ${SCHEMA}.kunden (record_key, name) VALUES ('k1', 'Kunde')
                     ON CONFLICT DO NOTHING`);
    return (
      await rt.query<{ record_key: string }>(
        `INSERT INTO ${SCHEMA}.rechnungen (status, betrag, kunde${extra ? ', _erstellt' : ''})
         VALUES ($1, 100, 'k1'${extra ? `, ${extra}` : ''}) RETURNING record_key`,
        [status]
      )
    ).rows[0]!.record_key;
  };

  describe('Festschreiben', () => {
    it('ein Entwurf bleibt frei; festgeschrieben ändert sich nur noch das Erlaubte', async () => {
      const key = await neueRechnung();
      expect(key).toBe('R-0001');
      await rt.query(`UPDATE ${SCHEMA}.rechnungen SET betrag = 120 WHERE record_key = $1`, [key]);
      await rt.query(
        `UPDATE ${SCHEMA}.rechnungen SET status = 'festgeschrieben' WHERE record_key = $1`,
        [key]
      );

      const f = await fehler(
        rt.query(`UPDATE ${SCHEMA}.rechnungen SET betrag = 130 WHERE record_key = $1`, [key])
      );
      expect(f.code).toBe('AK001');
      expect(f.detail).toMatchObject({ recordKey: key, field: 'status', fields: ['betrag'] });

      // Still in the locked area, and the allowed field:
      await rt.query(
        `UPDATE ${SCHEMA}.rechnungen SET status = 'versendet', versendet_am = now() WHERE record_key = $1`,
        [key]
      );
      // Back to draft not:
      const zurueck = await fehler(
        rt.query(`UPDATE ${SCHEMA}.rechnungen SET status = 'entwurf' WHERE record_key = $1`, [key])
      );
      expect(zurueck.code).toBe('AK001');
      expect(zurueck.detail?.['fields']).toEqual(['status']);
      // Key and number even less:
      const nummer = await fehler(
        rt.query(
          `UPDATE ${SCHEMA}.rechnungen SET nummer = 'R-9999', record_key = 'R-9999' WHERE record_key = $1`,
          [key]
        )
      );
      expect(nummer.detail?.['fields']).toEqual(['nummer', 'record_key']);
    });

    it('Historie: abgelehnte Änderungen hinterlassen keinen Eintrag, erlaubte schon', async () => {
      const key = await neueRechnung('festgeschrieben');
      await fehler(
        rt.query(`UPDATE ${SCHEMA}.rechnungen SET betrag = 1 WHERE record_key = $1`, [key])
      );
      await rt.query(`UPDATE ${SCHEMA}.rechnungen SET status = 'storniert' WHERE record_key = $1`, [
        key,
      ]);
      expect(await historie('rechnungen', key)).toEqual([
        { action: 'create', status: 'festgeschrieben' },
        { action: 'update', status: 'storniert' },
      ]);
    });

    it('Auto-Werte: eine abgelehnte Nummer zieht den Zähler nicht nach', async () => {
      const key = await neueRechnung('festgeschrieben');
      await fehler(
        rt.query(`UPDATE ${SCHEMA}.rechnungen SET nummer = 'R-0500' WHERE record_key = $1`, [key])
      );
      expect(await neueRechnung()).toBe('R-0002');
    });

    it('boolesches Sperrfeld; ohne Aufbewahrungspflicht ist eine festgeschriebene Zeile nie löschbar', async () => {
      await rt.query(
        `INSERT INTO ${SCHEMA}.notizen (record_key, text, fertig) VALUES ('n1', 'a', true), ('n2', 'b', false)`
      );
      expect(
        (await fehler(rt.query(`UPDATE ${SCHEMA}.notizen SET text = 'x' WHERE record_key = 'n1'`)))
          .code
      ).toBe('AK001');
      const weg = await fehler(rt.query(`DELETE FROM ${SCHEMA}.notizen WHERE record_key = 'n1'`));
      expect(weg.code).toBe('AK001');
      expect(weg.message).toContain('locked');
      await rt.query(`DELETE FROM ${SCHEMA}.notizen WHERE record_key = 'n2'`);
    });
  });

  describe('Aufbewahrungspflicht', () => {
    it('nennt das letzte Tag der Frist: Ende des Kalenderjahres + 8', async () => {
      await rt.query(`INSERT INTO ${SCHEMA}.belege (record_key, titel) VALUES ('b1', 'Quittung')`);
      const f = await fehler(rt.query(`DELETE FROM ${SCHEMA}.belege WHERE record_key = 'b1'`));
      expect(f.code).toBe('AK002');
      expect(f.detail).toMatchObject({ recordKey: 'b1', keepUntil: `${jahr + 8}-12-31` });
      // Without a lock rule the content stays changeable — retention holds the row, not its content.
      await rt.query(`UPDATE ${SCHEMA}.belege SET titel = 'Quittung 2' WHERE record_key = 'b1'`);
      // The period hangs on `_erstellt` — moving it shortens it, so not:
      const f2 = await fehler(
        rt.query(`UPDATE ${SCHEMA}.belege SET _erstellt = '2001-01-01' WHERE record_key = 'b1'`)
      );
      expect(f2.code).toBe('AK002');
    });

    it('nach Ablauf geht eine Zeile — auch festgeschrieben —, ändern bleibt verboten', async () => {
      await rt.query(
        `INSERT INTO ${SCHEMA}.belege (record_key, titel, _erstellt) VALUES ('alt', 'x', '2010-06-01')`
      );
      await rt.query(`DELETE FROM ${SCHEMA}.belege WHERE record_key = 'alt'`);
      const key = await neueRechnung('festgeschrieben', `'2010-06-01'`);
      expect(
        (
          await fehler(
            rt.query(`UPDATE ${SCHEMA}.rechnungen SET betrag = 1 WHERE record_key = $1`, [key])
          )
        ).code
      ).toBe('AK001');
      await rt.query(`DELETE FROM ${SCHEMA}.rechnungen WHERE record_key = $1`, [key]);
    });

    it('mit Sperrregel gilt die Pflicht erst ab dem Festschreiben — ein Entwurf darf weg', async () => {
      const entwurf = await neueRechnung();
      await rt.query(`DELETE FROM ${SCHEMA}.rechnungen WHERE record_key = $1`, [entwurf]);
      const fest = await neueRechnung('festgeschrieben');
      expect(
        (await fehler(rt.query(`DELETE FROM ${SCHEMA}.rechnungen WHERE record_key = $1`, [fest])))
          .code
      ).toBe('AK002');
    });

    it('„mitlöschen“ und „leeren“ über einen Fremdschlüssel halten an der Rechnung', async () => {
      await neueRechnung('festgeschrieben');
      const f = await fehler(rt.query(`DELETE FROM ${SCHEMA}.kunden WHERE record_key = 'k1'`));
      expect(f.code).toBe('AK002');
      // Clear instead of cascade delete: the reference in a locked invoice does not change.
      const fk = await owner.query<{ n: string }>(
        `SELECT app.collection_constraint_name('rechnungen', 'kunde', 'verweis') AS n`
      );
      await owner.query(`ALTER TABLE ${SCHEMA}.rechnungen DROP CONSTRAINT "${fk.rows[0]!.n}"`);
      await owner.query(
        `ALTER TABLE ${SCHEMA}.rechnungen ADD CONSTRAINT rechnungen_kunde_leeren FOREIGN KEY (kunde)
           REFERENCES ${SCHEMA}.kunden (record_key) ON DELETE SET NULL`
      );
      const g = await fehler(rt.query(`DELETE FROM ${SCHEMA}.kunden WHERE record_key = 'k1'`));
      expect(g.code).toBe('AK001');
    });

    it('TRUNCATE nur ohne Geschütztes', async () => {
      await rt.query(`INSERT INTO ${SCHEMA}.rechnungen (status) VALUES ('entwurf')`);
      await owner.query(`TRUNCATE ${SCHEMA}.rechnungen`);
      await neueRechnung('festgeschrieben');
      const f = await fehler(owner.query(`TRUNCATE ${SCHEMA}.rechnungen`));
      expect(f.code).toBe('AK002');
      expect(f.detail).toEqual({ records: 1 });
    });

    it('zählt Geschütztes je Art', async () => {
      await neueRechnung();
      await neueRechnung('festgeschrieben');
      await neueRechnung('versendet', `'2010-06-01'`);
      const zahl = async (art: string) =>
        Number(
          (
            await db.query(
              `SELECT app.collection_geschuetzte_zeilen($1, 'rechnungen', $2::jsonb, $3) AS n`,
              [SCHEMA, JSON.stringify({ lock: LOCK, retention: { years: 8 } }), art]
            )
          ).rows[0].n
        );
      expect(await zahl('loeschen')).toBe(1);
      expect(await zahl('aendern')).toBe(2);
    });
  });

  describe('Wege und Rollen', () => {
    // Own name: `<schema>__schreiben` is created by a running backend for each app itself (ADR 0216).
    it('die Schreibrolle einer App sieht `app` nicht — der Schutz greift trotzdem', async () => {
      await db.query(`CREATE ROLE ${SCHEMA}_schreibtest NOLOGIN`);
      await db.query(`GRANT USAGE ON SCHEMA ${SCHEMA} TO ${SCHEMA}_schreibtest`);
      await db.query(
        `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA ${SCHEMA} TO ${SCHEMA}_schreibtest`
      );
      const key = await neueRechnung('festgeschrieben');
      const c = await db.connect();
      try {
        await c.query(`SET ROLE ${SCHEMA}_schreibtest`);
        const f = await fehler(
          c.query(`UPDATE ${SCHEMA}.rechnungen SET betrag = 1 WHERE record_key = $1`, [key])
        );
        expect(f.code).toBe('AK001');
        const g = await fehler(
          c.query(`DELETE FROM ${SCHEMA}.rechnungen WHERE record_key = $1`, [key])
        );
        expect(g.code).toBe('AK002');
      } finally {
        await c.query('RESET ROLE');
        c.release();
        await db.query(`DROP OWNED BY ${SCHEMA}_schreibtest`);
      }
    });

    it('Rücknahme eines KI-Laufs: Festgeschriebenes bleibt, der Grund steht am Posten', async () => {
      const vorher = await neueRechnung();
      await rt.query('BEGIN');
      await rt.query(
        "SELECT set_config('morfira.run', '4711', true), set_config('morfira.user', 'ki', true)"
      );
      await rt.query(
        `UPDATE ${SCHEMA}.rechnungen SET status = 'festgeschrieben' WHERE record_key = $1`,
        [vorher]
      );
      const neu = (
        await rt.query<{ record_key: string }>(
          `INSERT INTO ${SCHEMA}.rechnungen (status, betrag) VALUES ('festgeschrieben', 5) RETURNING record_key`
        )
      ).rows[0]!.record_key;
      const frei = (
        await rt.query<{ record_key: string }>(
          `INSERT INTO ${SCHEMA}.rechnungen (status, betrag) VALUES ('entwurf', 6) RETURNING record_key`
        )
      ).rows[0]!.record_key;
      await rt.query('COMMIT');

      const posten = await laufRuecknehmen(
        4711,
        { ausfuehren: true, username: 'admin', appId },
        {
          connect: () => alsRolle('app_rt'),
        }
      );
      const nach = Object.fromEntries(posten.map((p) => [p.recordKey, p]));
      expect(nach[vorher]).toMatchObject({ ergebnis: 'fehler' });
      expect(nach[vorher]!.grund).toContain('is locked');
      expect(nach[neu]).toMatchObject({ ergebnis: 'fehler' });
      expect(nach[neu]!.grund).toContain('must be kept');
      expect(nach[frei]).toMatchObject({ ergebnis: 'loeschen' });
    });

    it('Historie und Audit-Log: die Laufzeit hängt nur an', async () => {
      const key = await neueRechnung();
      const upd = await fehler(
        rt.query(`UPDATE app.application_record_history SET data = '{}' WHERE app_id = $1`, [appId])
      );
      expect(upd.code).toBe('42501');
      expect((await fehler(rt.query('DELETE FROM app.audit_log WHERE id = -1'))).code).toBe(
        '42501'
      );
      expect(
        (await fehler(rt.query('UPDATE app.audit_log SET username = $1 WHERE id = -1', ['x']))).code
      ).toBe('42501');
      await rt.query(
        `INSERT INTO app.audit_log (app_id, username, action, object_type) VALUES ($1, 'rt', 'test', 'test')`,
        [appId]
      );
      // Deleting the history only via the function — which leaves protected rows standing.
      const fest = await neueRechnung('festgeschrieben');
      await rt.query(`DELETE FROM ${SCHEMA}.rechnungen WHERE record_key = $1`, [key]);
      const n = await rt.query<{ n: string }>(
        `SELECT app.history_purge_records($1, 'rechnungen', $2) AS n`,
        [appId, [key, fest]]
      );
      expect(Number(n.rows[0]!.n)).toBe(2); // create + delete of the draft
      expect(await historie('rechnungen', fest)).toHaveLength(1);
    });

    it('Dateien: aufbewahrt heißt nicht löschen, nicht austauschen, Frist nicht kürzen', async () => {
      const id = (
        await rt.query<{ id: number }>(
          `INSERT INTO app.application_resource (app_id, filename, stored_name, mime_type, size_bytes, retain_until)
           VALUES ($1, 'r.pdf', 'x.pdf', 'application/pdf', 3, $2) RETURNING id`,
          [appId, `${jahr + 8}-12-31`]
        )
      ).rows[0]!.id;
      expect(
        (await fehler(rt.query('DELETE FROM app.application_resource WHERE id = $1', [id]))).code
      ).toBe('AK002');
      expect(
        (
          await fehler(
            rt.query(`UPDATE app.application_resource SET stored_name = 'y.pdf' WHERE id = $1`, [
              id,
            ])
          )
        ).code
      ).toBe('AK002');
      expect(
        (
          await fehler(
            rt.query('UPDATE app.application_resource SET retain_until = NULL WHERE id = $1', [id])
          )
        ).code
      ).toBe('AK002');
      await rt.query(
        `UPDATE app.application_resource SET filename = 'Rechnung.pdf' WHERE id = $1`,
        [id]
      );
      await rt.query(`UPDATE app.application_resource SET retain_until = $2 WHERE id = $1`, [
        id,
        `${jahr + 10}-12-31`,
      ]);
      const alt = (
        await rt.query<{ id: number }>(
          `INSERT INTO app.application_resource (app_id, filename, stored_name, mime_type, size_bytes, retain_until)
           VALUES ($1, 'a.pdf', 'a.pdf', 'application/pdf', 3, '2011-12-31') RETURNING id`,
          [appId]
        )
      ).rows[0]!.id;
      await rt.query('DELETE FROM app.application_resource WHERE id = $1', [alt]);
    });

    it('App löschen: verweigert, solange etwas aufzubewahren ist — sonst geht alles mit', async () => {
      await neueRechnung('festgeschrieben');
      await rt.query(`INSERT INTO ${SCHEMA}.belege (record_key, titel) VALUES ('b1', 'x')`);
      const liste = await rt.query<{ collection: string | null; records: string }>(
        'SELECT * FROM app.app_aufbewahrung($1) ORDER BY collection',
        [appId]
      );
      expect(liste.rows.map((r) => [r.collection, Number(r.records)])).toEqual([
        ['belege', 1],
        ['rechnungen', 1],
      ]);
      const f = await fehler(rt.query('DELETE FROM app.application WHERE id = $1', [appId]));
      expect(f.code).toBe('AK002');
      expect(f.message).toContain('belege: 1');

      await owner.query(`UPDATE app.application_record_schema SET meta = '{}' WHERE app_id = $1`, [
        appId,
      ]);
      for (const c of ['rechnungen', 'belege', 'notizen'])
        await owner.query('SELECT app.collection_sync_schutz($1, $2, $3)', [appId, SCHEMA, c]);
      await rt.query(
        `INSERT INTO app.audit_log (app_id, username, action, object_type) VALUES ($1, 'rt', 'x', 'x')`,
        [appId]
      );
      // As runtime: the history goes along via foreign key, the audit log keeps the entry without an app.
      await rt.query('DELETE FROM app.application WHERE id = $1', [appId]);
      const rest = await db.query(
        `SELECT (SELECT count(*) FROM app.application_record_history WHERE app_id = $1) AS h,
                (SELECT count(*) FROM app.audit_log WHERE username = 'rt' AND app_id IS NULL) AS a`,
        [appId]
      );
      expect(Number(rest.rows[0].h)).toBe(0);
      expect(Number(rest.rows[0].a)).toBeGreaterThan(0);
    });
  });

  describe('DDL-Dienst', () => {
    const actor = { username: 'admin', via: 'admin' as const };
    const FELDER = [
      { name: 'titel', type: 'text' as const },
      { name: 'status', type: 'select' as const, options: ['offen', 'fest'] },
      { name: 'notiz', type: 'text' as const },
    ];
    const SCHUTZ = { lock: { field: 'status', values: ['fest'] }, retention: { years: 8 } };
    const trigger = async () =>
      (
        await db.query<{ tgname: string }>(
          `SELECT tgname FROM pg_trigger WHERE tgrelid = to_regclass($1) AND tgname LIKE 'morfira_schutz%'
            ORDER BY tgname`,
          [`${SCHEMA}.auftraege`]
        )
      ).rows.map((r) => r.tgname);
    const meta = async () =>
      (
        await db.query(
          `SELECT meta FROM app.application_record_schema WHERE app_id = $1 AND collection = 'auftraege'`,
          [appId]
        )
      ).rows[0]?.meta as Record<string, unknown>;
    const befund = async (p: Promise<unknown>) => {
      try {
        await p;
      } catch (err) {
        return (err as { issues?: Array<{ code?: string }> }).issues?.[0]?.code ?? String(err);
      }
      return 'durchgegangen';
    };

    beforeEach(async () => {
      await applyCollectionSchema(
        appId,
        'auftraege',
        { fields: FELDER, ...SCHUTZ },
        {
          actor,
          protection: 'replace',
        }
      );
    });

    it('legt die Trigger an und behält die Regeln, wenn ein Weg sie nicht kennt', async () => {
      expect(await trigger()).toEqual(['morfira_schutz', 'morfira_schutz_leeren']);
      // Like the DDL text or the assistant: fields only — the protection stays (default `keep`).
      await applyCollectionSchema(
        appId,
        'auftraege',
        { fields: [...FELDER, { name: 'neu', type: 'text' }] },
        { actor }
      );
      expect(await meta()).toMatchObject(SCHUTZ);
      expect(await trigger()).toHaveLength(2);
    });

    it('lockern nur, solange nichts geschützt ist', async () => {
      await rt.query(
        `INSERT INTO ${SCHEMA}.auftraege (record_key, titel, status) VALUES ('a1', 'x', 'fest')`
      );
      expect(
        await befund(
          applyCollectionSchema(
            appId,
            'auftraege',
            { fields: FELDER },
            { actor, protection: 'replace' }
          )
        )
      ).toBe('protected_rows');
      expect(
        await befund(
          applyCollectionSchema(
            appId,
            'auftraege',
            { fields: FELDER, ...SCHUTZ, retention: { years: 6 } },
            {
              actor,
              protection: 'replace',
            }
          )
        )
      ).toBe('protected_rows');
      // Stricter is possible:
      await applyCollectionSchema(
        appId,
        'auftraege',
        { fields: FELDER, ...SCHUTZ, retention: { years: 10 } },
        {
          actor,
          protection: 'replace',
        }
      );
      // Structure that touches values not — removing an empty field yes:
      expect(
        await befund(
          applyCollectionSchema(
            appId,
            'auftraege',
            { fields: FELDER.filter((f) => f.name !== 'titel'), ...SCHUTZ },
            {
              actor,
              confirmLoss: true,
            }
          )
        )
      ).toBe('protected_rows');
      expect(
        await befund(
          applyCollectionSchema(
            appId,
            'auftraege',
            {
              fields: FELDER.map((f) =>
                f.name === 'titel' ? { ...f, type: 'number' as const } : f
              ),
              ...SCHUTZ,
            },
            { actor, confirmLoss: true }
          )
        )
      ).toBe('protected_rows');
      await applyCollectionSchema(
        appId,
        'auftraege',
        { fields: FELDER.filter((f) => f.name !== 'notiz') },
        {
          actor,
        }
      );
      // Without a protected row the rule may go:
      await db.query('ALTER TABLE ' + SCHEMA + '.auftraege DISABLE TRIGGER morfira_schutz');
      await db.query(`DELETE FROM ${SCHEMA}.auftraege`);
      await db.query('ALTER TABLE ' + SCHEMA + '.auftraege ENABLE TRIGGER morfira_schutz');
      await applyCollectionSchema(
        appId,
        'auftraege',
        { fields: FELDER },
        { actor, protection: 'replace' }
      );
      expect(await trigger()).toEqual([]);
    });

    it('Tabelle löschen und leeren nennen die Zahl, statt am ersten Datensatz zu scheitern', async () => {
      await rt.query(
        `INSERT INTO ${SCHEMA}.auftraege (record_key, titel, status) VALUES ('a1', 'x', 'fest'), ('a2', 'y', 'fest'), ('a3', 'z', 'offen')`
      );
      expect(await befund(dropCollection(appId, 'auftraege', { actor }))).toBe('protected_rows');
      expect(await befund(truncateCollection(appId, 'auftraege', actor))).toBe('protected_rows');
      await truncateCollection(appId, 'notizen', actor);
    });

    it('ein Bündel ohne Schutz kann ihn bei geschützten Zeilen nicht wegnehmen', async () => {
      await rt.query(
        `INSERT INTO ${SCHEMA}.auftraege (record_key, titel, status) VALUES ('a1', 'x', 'fest')`
      );
      expect(
        await befund(
          applyCollectionSchemas(appId, [{ collection: 'auftraege', schema: { fields: FELDER } }], {
            actor,
            protection: 'replace',
          })
        )
      ).toBe('protected_rows');
    });

    it('Löschkonzept: Geschütztes ist nicht fällig, der Rest geht samt Historie', async () => {
      await rt.query(
        `INSERT INTO ${SCHEMA}.auftraege (record_key, titel, status) VALUES ('a1', 'x', 'fest'), ('a2', 'y', 'offen')`
      );
      const policy = (
        await db.query(
          `INSERT INTO app.retention_policy (target_kind, app_id, collection, date_field, retention_days, action, action_config, is_active, created_by)
           VALUES ('records', $1, 'auftraege', 'created_at', 1, 'delete', '{}', false, 'test') RETURNING *`,
          [appId]
        )
      ).rows[0];
      await db.query(
        `UPDATE ${SCHEMA}.auftraege SET _erstellt = now() - interval '2 days' WHERE record_key = 'a2'`
      );
      await db.query('ALTER TABLE ' + SCHEMA + '.auftraege DISABLE TRIGGER morfira_schutz');
      await db.query(
        `UPDATE ${SCHEMA}.auftraege SET _erstellt = now() - interval '2 days' WHERE record_key = 'a1'`
      );
      await db.query('ALTER TABLE ' + SCHEMA + '.auftraege ENABLE TRIGGER morfira_schutz');
      expect(await executePolicy(policy, 'test')).toBe(1);
      const rest = await db.query(`SELECT record_key FROM ${SCHEMA}.auftraege`);
      expect(rest.rows.map((r) => r.record_key)).toEqual(['a1']);
      expect(await historie('auftraege', 'a2')).toEqual([]);
      expect((await historie('auftraege', 'a1')).length).toBeGreaterThan(0);
    });

    it('aufheben darf nur der Eigentümer — mit Grund, im Audit-Log', async () => {
      await rt.query(
        `INSERT INTO ${SCHEMA}.auftraege (record_key, titel, status) VALUES ('a1', 'x', 'fest')`
      );
      const verboten = await fehler(
        rt.query(`SELECT * FROM app.aufbewahrung_aufheben($1, 'Demo-App wird entfernt', 'rt')`, [
          appId,
        ])
      );
      expect(verboten.code).toBe('42501');
      // Failed on the right to call — not only on the tables' ownership (which would hold anyway).
      expect(verboten.message).toContain('permission denied for function aufbewahrung_aufheben');
      expect(
        (
          await fehler(
            owner.query(`SELECT * FROM app.aufbewahrung_aufheben($1, 'kurz', 'x')`, [appId])
          )
        ).message
      ).toContain('reason');
      const war = await owner.query<{ collection: string; records: string }>(
        `SELECT * FROM app.aufbewahrung_aufheben($1, 'Demo-App wird entfernt', 'betreiber:test')`,
        [appId]
      );
      expect(war.rows.map((r) => [r.collection, Number(r.records)])).toContainEqual([
        'auftraege',
        1,
      ]);
      expect(await trigger()).toEqual([]);
      expect(await meta()).not.toHaveProperty('lock');
      const log = await db.query(
        `SELECT username, after->>'reason' AS grund FROM app.audit_log WHERE app_id = $1 AND action = 'retention_release'`,
        [appId]
      );
      expect(log.rows).toEqual([{ username: 'betreiber:test', grund: 'Demo-App wird entfernt' }]);
      await dropCollection(appId, 'auftraege', { actor });
    });
  });
});
