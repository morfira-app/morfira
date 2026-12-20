import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * Rules across several rows against a **real**, fully migrated Postgres (ADR 0412, physio demo PH5).
 *
 * The assistant built "therapist never double-booked" and "bill a prescription only once" into
 * actions — they protected only their own path, and the patient got two co-payment invoices. Now
 * the database holds them: checked here on the record store's path **and** with raw SQL (console,
 * action, import), plus existing data, renaming and two simultaneous writers.
 *
 * Runs only with `TEST_PG_URL` (owner role of a throwaway DB, name with `test`/`wegwerf`).
 */
// pg-tests: rolle=app_owner — `scripts/pg-tests.mjs` verbindet als Eigentümer, wie die DDL im Betrieb.

const URL = process.env['TEST_PG_URL'];

const halter: { db?: pg.Pool } = {};
vi.mock('../db/pool.js', () => {
  const p = {
    query: (sql: string, params?: unknown[]) => halter.db!.query(sql, params),
    connect: () => halter.db!.connect(),
    on: () => undefined,
  };
  return { pool: p, ddlPool: p, queryReadOnly: vi.fn() };
});

const { applyCollectionSchema } = await import('../services/records/ddl.js');
const { writeRecord } = await import('../services/records/record-store.js');

const actor = { username: 'admin', via: 'admin' as const };

describe.skipIf(!URL)('Regeln über mehrere Zeilen gegen Postgres', () => {
  let appId = 0;
  let s = '';

  const sql = (text: string, params: unknown[] = []) => halter.db!.query(text, params);
  const fehlerCode = async (p: Promise<unknown>) =>
    p.then(
      () => 'ok',
      (e: { code?: string }) => e.code ?? String(e)
    );

  beforeAll(async () => {
    if (!/test|wegwerf/.test(URL ?? ''))
      throw new Error('TEST_PG_URL muss auf eine Wegwerf-DB zeigen');
    halter.db = new pg.Pool({ connectionString: URL, max: 4 });
    const da = await halter.db.query("SELECT to_regclass('app.application') AS t");
    if (!da.rows[0].t) {
      execFileSync('pnpm', ['-s', 'db:migrate'], {
        cwd: resolve(import.meta.dirname, '../../../..'),
        env: { ...process.env, DATABASE_URL: URL },
        stdio: 'ignore',
      });
    }
    const slug = `zaehlen-${Date.now()}`;
    s = slug.replace('-', '_');
    appId = (
      await sql(
        "INSERT INTO app.application (slug, name, meta, db_schema) VALUES ($1, 'Praxis', '{}', $2) RETURNING id",
        [slug, s]
      )
    ).rows[0].id;
    await applyCollectionSchema(
      appId,
      'verordnungen',
      {
        fields: [
          { name: 'nr', type: 'text' },
          { name: 'anzahl', type: 'number' },
        ],
        keyField: 'nr',
      },
      { actor }
    );
    await applyCollectionSchema(
      appId,
      'termine',
      {
        fields: [
          { name: 'therapeut', type: 'text' },
          { name: 'beginn', type: 'datetime' },
          { name: 'ende', type: 'datetime' },
          { name: 'status', type: 'select', options: ['geplant', 'abgesagt'] },
          { name: 'verordnung', type: 'reference', reference: { collection: 'verordnungen' } },
          { name: 'notiz', type: 'text' },
        ],
        groupRules: [
          {
            name: 'therapeut_frei',
            kind: 'no_overlap',
            groupBy: ['therapeut'],
            start: 'beginn',
            end: 'ende',
            when: 'status <> "abgesagt"',
            message: 'Der Therapeut hat zu dieser Zeit schon einen Termin.',
          },
          {
            name: 'nicht_mehr_als_verordnet',
            kind: 'max_count',
            groupBy: ['verordnung'],
            max: { via: 'verordnung', field: 'anzahl' },
            when: 'status <> "abgesagt"',
            message: 'Die Verordnung hat keine Behandlung mehr frei.',
          },
        ],
      },
      { actor }
    );
    await applyCollectionSchema(
      appId,
      'rechnungen',
      {
        fields: [
          { name: 'verordnung', type: 'text' },
          { name: 'art', type: 'select', options: ['kasse', 'zuzahlung'] },
          { name: 'status', type: 'select', options: ['gestellt', 'storniert'] },
        ],
        groupRules: [
          {
            name: 'nur_einmal',
            kind: 'unique',
            groupBy: ['verordnung', 'art'],
            when: 'status <> "storniert"',
            message: 'Diese Verordnung ist schon abgerechnet.',
          },
        ],
      },
      { actor }
    );
    await sql(`INSERT INTO ${s}.verordnungen (record_key, nr, anzahl) VALUES ('V1', 'V1', 2)`);
  });

  afterAll(async () => {
    if (halter.db && appId) {
      await halter.db.query(`DROP SCHEMA IF EXISTS ${s} CASCADE`);
      await halter.db.query('DELETE FROM app.application_record_schema WHERE app_id = $1', [appId]);
      await halter.db.query('DELETE FROM app.application WHERE id = $1', [appId]);
    }
    await halter.db?.end();
  });

  const termin = (
    key: string,
    therapeut: string,
    von: string,
    bis: string,
    extra: { status?: string; verordnung?: string } = {}
  ) =>
    sql(
      `INSERT INTO ${s}.termine (record_key, therapeut, beginn, ende, status, verordnung)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [key, therapeut, von, bis, extra.status ?? 'geplant', extra.verordnung ?? null]
    );

  it('nie überschneidend: derselbe Therapeut nie doppelt — auch mit rohem SQL', async () => {
    await termin('T1', 'Jan', '2026-11-06T09:00:00Z', '2026-11-06T09:30:00Z');
    expect(
      await fehlerCode(termin('T2', 'Jan', '2026-11-06T09:15:00Z', '2026-11-06T09:45:00Z'))
    ).toBe('AK004');
    // A different therapist, a follow-up appointment and a canceled appointment are no conflict.
    await termin('T3', 'Eva', '2026-11-06T09:15:00Z', '2026-11-06T09:45:00Z');
    await termin('T4', 'Jan', '2026-11-06T09:30:00Z', '2026-11-06T10:00:00Z');
    await termin('T5', 'Jan', '2026-11-06T09:10:00Z', '2026-11-06T09:20:00Z', {
      status: 'abgesagt',
    });
    // Empty violates nothing: without an end the appointment does not count.
    await sql(
      `INSERT INTO ${s}.termine (record_key, therapeut, beginn, status) VALUES ('T6', 'Jan', '2026-11-06T09:05:00Z', 'geplant')`
    );
    // Rescheduling a canceled appointment where one now stands: rejected.
    expect(
      await fehlerCode(sql(`UPDATE ${s}.termine SET status = 'geplant' WHERE record_key = 'T5'`))
    ).toBe('AK004');
  });

  it('der Record-Store meldet die Regel mit der Meldung des Admins an Gruppe und Zeitraum', async () => {
    const err = await writeRecord(appId, 'termine', undefined, {
      therapeut: 'Jan',
      beginn: '2026-11-06T09:20:00Z',
      ende: '2026-11-06T09:40:00Z',
      status: 'geplant',
    }).catch((e: unknown) => e as { issues?: Array<Record<string, unknown>> });
    expect(err).toMatchObject({
      issues: [
        expect.objectContaining({
          code: 'group_rule',
          message: 'Der Therapeut hat zu dieser Zeit schon einen Termin.',
          field: 'therapeut',
          fields: ['therapeut', 'beginn', 'ende'],
          bound: 'therapeut_frei',
        }),
      ],
    });
  });

  it('höchstens so viele wie verordnet — die Zahl steht in der Verordnung', async () => {
    await termin('V-a', 'Eva', '2026-11-10T09:00:00Z', '2026-11-10T09:30:00Z', {
      verordnung: 'V1',
    });
    await termin('V-b', 'Eva', '2026-11-11T09:00:00Z', '2026-11-11T09:30:00Z', {
      verordnung: 'V1',
    });
    expect(
      await fehlerCode(
        termin('V-c', 'Eva', '2026-11-12T09:00:00Z', '2026-11-12T09:30:00Z', { verordnung: 'V1' })
      )
    ).toBe('AK004');
    // A canceled one does not count; more prescribed, more room.
    await termin('V-d', 'Eva', '2026-11-12T09:00:00Z', '2026-11-12T09:30:00Z', {
      verordnung: 'V1',
      status: 'abgesagt',
    });
    await sql(`UPDATE ${s}.verordnungen SET anzahl = 3 WHERE record_key = 'V1'`);
    await termin('V-c', 'Eva', '2026-11-12T10:00:00Z', '2026-11-12T10:30:00Z', {
      verordnung: 'V1',
    });
    // Lowered below the existing data: a note on an appointment goes on — it does not touch the rule.
    await sql(`UPDATE ${s}.verordnungen SET anzahl = 1 WHERE record_key = 'V1'`);
    await sql(`UPDATE ${s}.termine SET notiz = 'Rücken' WHERE record_key = 'V-a'`);
  });

  it('nur einmal: eine Verordnung nicht zweimal abrechnen — nach dem Storno wieder', async () => {
    const rechnung = (key: string, status = 'gestellt') =>
      sql(
        `INSERT INTO ${s}.rechnungen (record_key, verordnung, art, status) VALUES ($1, 'V1', 'zuzahlung', $2)`,
        [key, status]
      );
    await rechnung('RE-1');
    expect(await fehlerCode(rechnung('RE-2'))).toBe('AK004');
    await sql(`UPDATE ${s}.rechnungen SET status = 'storniert' WHERE record_key = 'RE-1'`);
    await rechnung('RE-2');
  });

  it('eine neue Regel über einen Bestand, der sie verletzt, scheitert mit der Zahl', async () => {
    // Existing data that satisfies the old rule (one insurer and one co-payment for V9), but not the new one.
    await sql(
      `INSERT INTO ${s}.rechnungen (record_key, verordnung, art, status) VALUES ('K-1', 'V9', 'kasse', 'gestellt'), ('K-2', 'V9', 'zuzahlung', 'gestellt')`
    );
    const err = await applyCollectionSchema(
      appId,
      'rechnungen',
      {
        fields: [
          { name: 'verordnung', type: 'text' },
          { name: 'art', type: 'select', options: ['kasse', 'zuzahlung'] },
          { name: 'status', type: 'select', options: ['gestellt', 'storniert'] },
        ],
        groupRules: [
          {
            name: 'je_verordnung_eine',
            kind: 'unique',
            groupBy: ['verordnung'],
            message: 'Je Verordnung eine Rechnung.',
          },
        ],
      },
      { actor }
    ).catch((e: unknown) => e as { issues?: Array<Record<string, unknown>> });
    expect(err).toMatchObject({
      // V9 with K-1/K-2 and V1 with RE-1/RE-2 (without `when` the canceled one counts too).
      issues: [expect.objectContaining({ code: 'group_rule_violations', bound: '4' })],
    });
  });

  it('ein umbenanntes Feld nimmt die Regel mit', async () => {
    await applyCollectionSchema(
      appId,
      'termine',
      {
        fields: [
          { name: 'behandler', type: 'text' },
          { name: 'beginn', type: 'datetime' },
          { name: 'ende', type: 'datetime' },
          { name: 'status', type: 'select', options: ['geplant', 'abgesagt'] },
          { name: 'verordnung', type: 'reference', reference: { collection: 'verordnungen' } },
          { name: 'notiz', type: 'text' },
        ],
      },
      { actor, renames: [{ from: 'therapeut', to: 'behandler' }] }
    );
    expect(
      await fehlerCode(
        sql(
          `INSERT INTO ${s}.termine (record_key, behandler, beginn, ende, status) VALUES ('R1', 'Jan', '2026-11-06T09:10:00Z', '2026-11-06T09:20:00Z', 'geplant')`
        )
      )
    ).toBe('AK004');
  });

  it('zwei gleichzeitige Schreiber: der zweite wartet und zählt die Zeile des ersten mit', async () => {
    const a = await halter.db!.connect();
    const b = await halter.db!.connect();
    try {
      await a.query('BEGIN');
      await a.query(
        `INSERT INTO ${s}.termine (record_key, behandler, beginn, ende, status) VALUES ('P1', 'Ole', '2026-11-20T09:00:00Z', '2026-11-20T09:30:00Z', 'geplant')`
      );
      // b does not see P1 yet — without the lock it would get through.
      const zweiter = fehlerCode(
        b.query(
          `INSERT INTO ${s}.termine (record_key, behandler, beginn, ende, status) VALUES ('P2', 'Ole', '2026-11-20T09:10:00Z', '2026-11-20T09:40:00Z', 'geplant')`
        )
      );
      const frueh = await Promise.race([
        zweiter,
        new Promise((r) => setTimeout(() => r('wartet'), 300)),
      ]);
      expect(frueh).toBe('wartet');
      await a.query('COMMIT');
      expect(await zweiter).toBe('AK004');
    } finally {
      a.release();
      b.release();
    }
  });
});
