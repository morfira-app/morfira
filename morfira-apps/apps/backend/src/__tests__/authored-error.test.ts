import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * What a rejected authored statement tells the person (ADR 0641): a violated rule of the data model
 * becomes its finding with the labels of the fields, everything else a sentence — the text of Postgres
 * stays with the admins.
 */

const query = vi.fn();
vi.mock('../db/pool.js', () => ({ pool: { query } }));

const { explainAuthoredError, writtenTable } =
  await import('../services/actions/authored-error.js');
const { runAuthoredSql } = await import('../services/actions/authored-session.js');
const { applyErrorResultKey } = await import('../services/actions/registry.js');
const { constraintName } = await import('../services/records/collection-table.js');
const { fehlerFuer, schrittFehlerInfo } = await import('../services/schritt-fehler-sicht.js');
const { sqlState } = await import('../services/database-error.js');

const ZEITEN = {
  app_id: 7,
  db_schema: 'dach',
  collection: 'zeiten',
  key_field: null,
  meta: {
    uniqueGroups: [{ fields: ['ma', 'datum'] }],
    groupRules: [],
  },
  fields: [
    { name: 'ma', label: 'Mitarbeiter', type: 'reference', reference: { collection: 'personal' } },
    { name: 'datum', label: 'Datum', type: 'date', required: true },
    {
      name: 'vertretung',
      label: 'Vertritt',
      type: 'reference',
      reference: { collection: 'zeiten' },
    },
    { name: 'beleg', type: 'text', unique: true },
  ],
};
/** An error as node-postgres throws it. */
const pgError = (code: string, message: string, more: Record<string, unknown> = {}) =>
  Object.assign(new Error(message), { severity: 'ERROR', code, ...more });
const inZeiten = { schema: 'dach', table: 'zeiten' };

beforeEach(() => {
  query.mockReset();
  query.mockImplementation((sql: string, params: unknown[]) =>
    Promise.resolve({
      rows: sql.includes('application_record_schema')
        ? params[0] === 'dach' && params[1] === 'zeiten'
          ? [ZEITEN]
          : []
        : [{ db_schema: 'dach' }],
    })
  );
});

describe('ein verletztes Datenmodell wird zum Befund', () => {
  it('doppelte Buchung: die Kombination mit den Beschriftungen, ohne Namen der Bedingung', async () => {
    const roh = pgError(
      '23505',
      'duplicate key value violates unique constraint "c_3db256b57ca21c0a4dc2f98b"',
      {
        ...inZeiten,
        constraint: 'c_3db256b57ca21c0a4dc2f98b',
        detail: 'Key (ma, datum)=(M01, 2026-12-01) already exists.',
      }
    );
    const err = await explainAuthoredError(roh, 'INSERT INTO zeiten DEFAULT VALUES', 7);
    const info = schrittFehlerInfo(err);
    expect(info).toMatchObject({
      art: 'record',
      issues: [
        {
          code: 'unique_combination',
          fields: ['ma', 'datum'],
          label: 'Mitarbeiter',
          bound: 'Mitarbeiter, Datum',
        },
      ],
    });
    // Neither the text nor the parts carry the hash name — for nobody.
    for (const admin of [true, false]) {
      expect(JSON.stringify(fehlerFuer((err as Error).message, info, admin))).not.toContain(
        'c_3db'
      );
    }
  });

  it('doppelte Buchung mit Zeilenrechten: Postgres verschweigt das Detail, die Bedingung sagt es', async () => {
    const eigene = { see: { own: { field: 'ma' } } };
    query.mockResolvedValue({
      rows: [{ ...ZEITEN, meta: { ...ZEITEN.meta, rowAccess: eigene } }],
    });
    const doppelt = async (constraint: string) =>
      schrittFehlerInfo(
        await explainAuthoredError(
          pgError('23505', `duplicate key value violates unique constraint "${constraint}"`, {
            ...inZeiten,
            constraint,
          }),
          'INSERT INTO zeiten DEFAULT VALUES',
          7
        )
      );
    expect(await doppelt(constraintName('zeiten', 'datum+ma', 'gruppe'))).toMatchObject({
      issues: [{ code: 'unique_combination', bound: 'Mitarbeiter, Datum' }],
    });
    // Only the key itself means: a row that is not one's own (ADR 0627).
    expect(await doppelt('zeiten_pkey')).toMatchObject({
      schluessel: 'serverErrors.records.rowNotYours',
    });
    const fremd = await doppelt('zeiten_von_hand');
    expect(fremd?.issues).toEqual([
      { code: 'unique', message: "a value must be unique ('zeiten_von_hand')" },
    ]);
  });

  it('nennt der Befund kein Feld, bekommen Admins den Text der Datenbank dazu — sonst niemand', async () => {
    const text = 'new row for relation "zeiten" violates check constraint "von_hand"';
    const err = await explainAuthoredError(
      pgError('23514', text, { ...inZeiten, constraint: 'von_hand' }),
      'INSERT INTO zeiten DEFAULT VALUES',
      7
    );
    const info = schrittFehlerInfo(err)!;
    expect(info).toMatchObject({ art: 'record', issues: [{ code: 'check' }], gegenstelle: text });
    const { message } = err as Error;
    expect(fehlerFuer(message, info, true).error).toBe(`${message} — the database said: ${text}`);
    expect(fehlerFuer(message, info, false).errorInfo).not.toHaveProperty('gegenstelle');
  });

  it('ein Verweis: ins Leere oder noch gebraucht — auch wenn die Tabelle auf sich selbst zeigt', async () => {
    const verletzt = (detail: string) =>
      explainAuthoredError(
        pgError('23503', 'violates foreign key constraint', {
          ...inZeiten,
          constraint: constraintName('zeiten', 'vertretung', 'verweis'),
          detail,
        }),
        'DELETE FROM zeiten WHERE true',
        7
      ).then((e) => schrittFehlerInfo(e)?.issues?.[0]);
    expect(await verletzt('Key (vertretung)=(Z9) is not present in table "zeiten".')).toMatchObject(
      {
        code: 'reference',
        label: 'Vertritt',
      }
    );
    expect(
      await verletzt('Key (record_key)=(Z1) is still referenced from table "zeiten".')
    ).toMatchObject({ code: 'referenced' });
  });

  it('eine Regel des Datenmodells: die Tabelle steht in der Anweisung, nicht im Fehler', async () => {
    const fehler = () =>
      pgError('AK001', 'record "Z1" is locked — datum cannot change', {
        detail: '{"recordKey":"Z1","field":"status","fields":["datum"]}',
      });
    const issue = async (sql: string) =>
      schrittFehlerInfo(await explainAuthoredError(fehler(), sql, 7))?.issues?.[0];
    expect(
      await issue("UPDATE dach.zeiten SET datum = NULL WHERE record_key = 'Z1'")
    ).toMatchObject({
      field: 'datum',
      label: 'Datum',
      code: 'locked',
    });
    // Two tables written: which one it was stays open — the finding is still better than the raw text.
    const zwei = await issue(
      'WITH a AS (DELETE FROM pausen RETURNING 1) UPDATE zeiten SET datum = NULL'
    );
    expect(zwei).toMatchObject({ field: 'datum', code: 'locked' });
    expect(zwei).not.toHaveProperty('label');
  });

  it('eine Regel über mehrere Zeilen spricht mit dem Satz des Admins', async () => {
    const err = await explainAuthoredError(
      pgError('AK004', 'Die Kolonne ist an dem Tag schon verplant.', {
        detail: '{"recordKey":"Z1","rule":"kolonne_frei"}',
      }),
      'SELECT 1',
      7
    );
    expect(schrittFehlerInfo(err)?.issues).toEqual([
      {
        code: 'group_rule',
        message: 'Die Kolonne ist an dem Tag schon verplant.',
        bound: 'kolonne_frei',
      },
    ]);
    expect(schrittFehlerInfo(err)).not.toHaveProperty('gegenstelle');
  });
});

describe('alles andere: ein Satz für die Person, der Text von Postgres nur für Admins', () => {
  const ROH = 'function make_date(integer, numeric, integer) does not exist';

  it.each([
    ['42883', ROH, 'database'],
    ['22P02', 'invalid input syntax for type integer: ""', 'database_value'],
    ['22003', 'numeric field overflow', 'database_value'],
    // A constraint of a table outside the data model has no finding.
    ['23505', 'duplicate key value violates unique constraint "fremd_pkey"', 'database'],
  ])('%s', async (code, text, art) => {
    const roh = pgError(code, text, { schema: 'dach', table: 'fremd' });
    const err = await explainAuthoredError(roh, 'INSERT INTO fremd DEFAULT VALUES', 7);
    // The same object — whoever asks for the SQLSTATE further out still finds it.
    expect(err).toBe(roh);
    const info = schrittFehlerInfo(err)!;
    expect(info).toMatchObject({ art, teile: { state: code }, gegenstelle: text });

    const admin = fehlerFuer(text, info, true);
    expect(admin.error).toBe(text); // once, not appended a second time
    expect(admin.errorInfo?.gegenstelle).toBe(text);
    const person = fehlerFuer(text, info, false);
    expect(JSON.stringify(person)).not.toContain(text.slice(0, 20));
    expect(person.errorInfo).toEqual({ art, teile: { state: code } });
  });

  it('gilt auch für die Variablen eines Laufs — sie gehen an den zurück, der ihn auslöst', async () => {
    const err = await explainAuthoredError(pgError('42883', ROH), 'SELECT 1', 7);
    const vars: Record<string, unknown> = {};
    applyErrorResultKey(
      { type: 'query', resultKey: 'plan' } as never,
      (err as Error).message,
      vars,
      schrittFehlerInfo(err)
    );
    expect(vars['plan']).toEqual({
      ok: false,
      error: 'the database rejected the statement (SQLSTATE 42883)',
      errorInfo: { art: 'database', teile: { state: '42883' } },
    });
  });

  it('gilt auch, wenn die Verbindung der App-Rolle gar nicht erst aufgeht', async () => {
    const roh = pgError('28P01', 'password authentication failed for user "dach__schreiben"');
    const lauf = runAuthoredSql(
      { client: {} as never, authoredClient: () => Promise.reject(roh) },
      'SELECT 1',
      []
    );
    const err = await lauf.then(
      () => null,
      (e: unknown) => e
    );
    expect(err).toBe(roh);
    const person = fehlerFuer(roh.message, schrittFehlerInfo(err), false);
    expect(person.errorInfo).toEqual({ art: 'database', teile: { state: '28P01' } });
    expect(JSON.stringify(person)).not.toContain('dach__schreiben');
  });

  it('lässt fremde Fehler, wie sie sind — auch ein abgerissenes Netz', async () => {
    for (const code of ['EPIPE', 'ECONNRESET', undefined]) {
      const roh = Object.assign(new Error('weg'), code ? { code } : {});
      expect(sqlState(roh)).toBeNull();
      expect(await explainAuthoredError(roh, 'SELECT 1', 7)).toBe(roh);
      expect(schrittFehlerInfo(roh)).toBeUndefined();
    }
  });

  it('wirft nie selbst: scheitert das Nachschlagen, bleibt der ursprüngliche Fehler', async () => {
    query.mockRejectedValue(new Error('pool closed'));
    const roh = pgError('23505', 'duplicate key', inZeiten);
    expect(await explainAuthoredError(roh, 'INSERT INTO zeiten DEFAULT VALUES', 7)).toBe(roh);
    expect(schrittFehlerInfo(roh)?.art).toBe('database');
  });
});

describe('writtenTable', () => {
  it.each([
    ['INSERT INTO zeiten (ma) VALUES ($1)', { schema: null, name: 'zeiten' }],
    ['UPDATE dach.zeiten SET ma = $1 WHERE record_key = $2', { schema: 'dach', name: 'zeiten' }],
    ['DELETE FROM zeiten WHERE ma = $1', { schema: null, name: 'zeiten' }],
    ['SELECT * FROM zeiten', null],
    // What the parser cannot read stays open: no guessing from the text.
    ['DELETE FROM zeiten USING pausen WHERE true', null],
    ['kein SQL', null],
  ])('%s', (sql, erwartet) => {
    expect(writtenTable(sql)).toEqual(erwartet);
  });
});
