import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { AppBundle } from '@morfira/zod-schemas';

/**
 * Curated sample data of a template (ADR 0067). Two rules that must not break:
 *
 * 1. **On creation yes, on restore never.** `insertSampleRecords` deliberately hangs in
 *    `importApp` and not in `insertBundleContents` — the latter also carries the version restore.
 *    If it ran there too, every restore would pour demo records again into an app that
 *    has long held real data.
 * 2. **An export never produces `sampleRecords`.** The payload-data rule from ADR 0017 applies unchanged;
 *    the field is filled exclusively by hand.
 */

const clientQuery = vi.fn();
const poolQuery = vi.fn();
const ddlQuery = vi.fn();

vi.mock('../db/pool.js', () => ({
  pool: {
    query: poolQuery,
    connect: vi.fn(async () => ({
      query: clientQuery,
      release: vi.fn(),
    })),
    on: vi.fn(),
  },
  // The DDL service creates the app's schema and collection tables as owner (ADR 0210/0212).
  ddlPool: {
    query: ddlQuery,
    connect: vi.fn(async () => ({ query: ddlQuery, release: vi.fn() })),
    on: vi.fn(),
  },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

vi.mock('../middleware/rbac.js', () => ({ grantOwnerRole: vi.fn() }));

const { importApp, replaceAppFromBundle, exportApp } = await import('../services/app-transfer.js');

/** The INSERTs into the app's collection tables (schema `kontakte`, ADR 0211). */
function recordInserts() {
  return clientQuery.mock.calls.filter((c) => String(c[0]).includes('INSERT INTO "kontakte".'));
}

const SAMPLE: AppBundle = {
  morfiraExport: 1,
  application: { slug: 'kontakte', name: 'Kontaktverwaltung' },
  recordSchemas: [
    {
      collection: 'kontakte',
      fields: [
        { name: 'kundennummer', type: 'text' },
        { name: 'name', type: 'text' },
      ],
    },
    { collection: 'notizen', fields: [{ name: 'text', type: 'text' }] },
  ],
  sampleRecords: [
    {
      collection: 'kontakte',
      keyField: 'kundennummer',
      rows: [
        { kundennummer: 'K-1001', name: 'Meier GmbH' },
        { kundennummer: 'K-1002', name: 'Schulz AG' },
      ],
    },
  ],
  pages: [],
} as AppBundle;

/** The schema row as the resolution knows it from the bundle. */
function tabelle(collection: unknown) {
  const rs = SAMPLE.recordSchemas!.find((r) => r.collection === collection);
  return rs ? [{ db_schema: 'kontakte', collection, fields: rs.fields, key_field: null }] : [];
}

beforeEach(() => {
  clientQuery.mockReset().mockImplementation(async (sql: string, params: unknown[] = []) => {
    if (String(sql).includes('INSERT INTO app.application (')) return { rows: [{ id: 42 }] };
    if (String(sql).startsWith('SELECT 1 FROM app.application'))
      return { rows: [{ '?column?': 1 }] };
    if (String(sql).includes('JOIN app.application_record_schema'))
      return { rows: tabelle(params[1]) };
    return { rows: [], rowCount: 0 };
  });
  poolQuery
    .mockReset()
    .mockImplementation(async (sql: string) =>
      String(sql).startsWith('SELECT 1 FROM app.application')
        ? { rows: [{ '?column?': 1 }] }
        : { rows: [], rowCount: 0 }
    );
  ddlQuery
    .mockReset()
    .mockImplementation(async (sql: string) =>
      String(sql).includes('SELECT db_schema FROM app.application')
        ? { rows: [{ db_schema: 'kontakte' }] }
        : { rows: [], rowCount: 0 }
    );
});

describe('importApp mit sampleRecords', () => {
  it('writes the sample rows into the collection table', async () => {
    await importApp(SAMPLE, { username: 'admin' });
    const inserts = recordInserts();
    expect(inserts).toHaveLength(2);
    expect(String(inserts[0]?.[0])).toContain(
      'INSERT INTO "kontakte"."kontakte" (record_key, "kundennummer", "name")'
    );
    expect(inserts[0]?.[1]).toEqual(['K-1001', JSON.stringify(SAMPLE.sampleRecords![0]!.rows[0])]);
  });

  it('takes the record_key from keyField', async () => {
    await importApp(SAMPLE, { username: 'admin' });
    expect(recordInserts().map((c) => (c[1] as unknown[])[0])).toEqual(['K-1001', 'K-1002']);
  });

  it('drops unknown fields and values the field rule rejects instead of letting Postgres guess', async () => {
    const schief = {
      ...SAMPLE,
      recordSchemas: [
        {
          collection: 'kontakte',
          fields: [
            { name: 'kundennummer', type: 'text' },
            { name: 'seit', type: 'date' },
          ],
        },
      ],
      sampleRecords: [
        {
          collection: 'kontakte',
          keyField: 'kundennummer',
          rows: [{ kundennummer: 'K-1', seit: '03.08.2014', fremd: 'x' }],
        },
      ],
    } as AppBundle;
    clientQuery.mockImplementation(async (sql: string, params: unknown[] = []) => {
      if (String(sql).includes('INSERT INTO app.application (')) return { rows: [{ id: 42 }] };
      if (String(sql).includes('JOIN app.application_record_schema')) {
        return {
          rows: [
            {
              db_schema: 'kontakte',
              collection: params[1],
              fields: schief.recordSchemas![0]!.fields,
              key_field: null,
            },
          ],
        };
      }
      return { rows: [], rowCount: 0 };
    });
    await importApp(schief, { username: 'admin' });
    // `03.08.2014` is not YYYY-MM-DD — under DateStyle MDY it would have become March 8.
    expect(recordInserts()[0]?.[1]).toEqual(['K-1', JSON.stringify({ kundennummer: 'K-1' })]);
  });

  it('falls back to running keys when no keyField is given', async () => {
    const noKey = {
      ...SAMPLE,
      sampleRecords: [{ collection: 'notizen', rows: [{ text: 'a' }, { text: 'b' }] }],
    } as AppBundle;
    await importApp(noKey, { username: 'admin' });
    expect(recordInserts().map((c) => (c[1] as unknown[])[0])).toEqual(['sample-1', 'sample-2']);
  });

  it('falls back to a running key when the keyField value is empty', async () => {
    const emptyKey = {
      ...SAMPLE,
      sampleRecords: [
        { collection: 'kontakte', keyField: 'kundennummer', rows: [{ kundennummer: '' }] },
      ],
    } as AppBundle;
    await importApp(emptyKey, { username: 'admin' });
    expect((recordInserts()[0]?.[1] as unknown[])[0]).toBe('sample-1');
  });

  it('uses ON CONFLICT DO NOTHING so a duplicate key inside the seed cannot kill the import', async () => {
    await importApp(SAMPLE, { username: 'admin' });
    expect(String(recordInserts()[0]?.[0])).toContain('ON CONFLICT');
    expect(String(recordInserts()[0]?.[0])).toContain('DO NOTHING');
  });

  it('writes nothing when the bundle carries no sample data', async () => {
    const plain = { ...SAMPLE, sampleRecords: undefined } as AppBundle;
    await importApp(plain, { username: 'admin' });
    expect(recordInserts()).toHaveLength(0);
  });
});

describe('Beispieldaten aus den Demo-Apps (U21, ADR 0401)', () => {
  const MIT_DATUM = {
    ...SAMPLE,
    recordSchemas: [
      {
        collection: 'kontakte',
        fields: [
          { name: 'kundennummer', type: 'text' },
          { name: 'seit', type: 'date' },
        ],
      },
    ],
    sampleRecords: [
      {
        collection: 'kontakte',
        keyField: 'kundennummer',
        rows: [
          { kundennummer: 'K-1', seit: { $date: 'today+3' } },
          { kundennummer: 'K-2', seit: { $date: 'gestern' } },
        ],
      },
    ],
  } as unknown as AppBundle;

  beforeEach(() => {
    clientQuery.mockImplementation(async (sql: string, params: unknown[] = []) => {
      if (String(sql).includes('INSERT INTO app.application (')) return { rows: [{ id: 42 }] };
      if (String(sql).includes('JOIN app.application_record_schema')) {
        return {
          rows: [
            {
              db_schema: 'kontakte',
              collection: params[1],
              fields: MIT_DATUM.recordSchemas![0]!.fields,
              key_field: null,
            },
          ],
        };
      }
      // The inserted row reports back — marking depends on it.
      if (String(sql).includes('INSERT INTO "kontakte".'))
        return { rows: [{ record_key: params[0] }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    });
  });

  it('löst { $date: "today+3" } gegen den Kalendertag der Instanz auf — die Vorlage veraltet nicht', async () => {
    vi.useFakeTimers({ now: new Date('2026-11-04T10:00:00Z'), toFake: ['Date'] });
    try {
      await importApp(MIT_DATUM, { username: 'admin' });
    } finally {
      vi.useRealTimers();
    }
    const [erste, zweite] = recordInserts().map((c) => JSON.parse((c[1] as string[])[1]!));
    expect(erste).toEqual({ kundennummer: 'K-1', seit: '2026-11-07' });
    // An unintelligible expression drops out like any other value that the field rule does not accept.
    expect(zweite).toEqual({ kundennummer: 'K-2' });
  });

  it('markiert jede eingefügte Beispielzeile als Demo-Datensatz — entfernbar, nicht festgeschrieben', async () => {
    await importApp(MIT_DATUM, { username: 'admin' });
    const markiert = clientQuery.mock.calls.filter((c) => String(c[0]).includes('demo_markieren'));
    expect(markiert.map((c) => c[1])).toEqual([
      [42, 'kontakte', 'K-1'],
      [42, 'kontakte', 'K-2'],
    ]);
  });

  // ADR 0638: values that do not fit are still dropped — but no longer in silence.
  it('meldet jeden weggelassenen Wert, je Feld einmal mit Anzahl und Beispiel', async () => {
    const fremd = {
      ...MIT_DATUM,
      sampleRecords: [
        {
          collection: 'kontakte',
          keyField: 'kundennummer',
          rows: [
            { kundennummer: 'K-1', seit: '03.08.2014', rabatt: 5 },
            { kundennummer: 'K-2', seit: { $date: 'gestern' }, rabatt: 10 },
            // Nothing entered: dropping it loses nothing.
            { kundennummer: 'K-3', seit: { $date: 'today' }, rabatt: null },
          ],
        },
      ],
    } as unknown as AppBundle;
    const { deactivated } = await importApp(fremd, { username: 'admin' });
    expect(deactivated).toEqual([
      {
        kind: 'sample_value',
        name: 'kontakte.seit',
        reasons: ['invalid_value'],
        count: 2,
        example: '03.08.2014',
        detail: expect.stringContaining('seit'),
      },
      {
        kind: 'sample_value',
        name: 'kontakte.rabatt',
        reasons: ['unknown_field'],
        count: 2,
        example: '5',
      },
    ]);
    expect(recordInserts()).toHaveLength(3);
  });

  it('meldet nichts, wenn alles passt', async () => {
    const passt = {
      ...MIT_DATUM,
      sampleRecords: [
        { collection: 'kontakte', keyField: 'kundennummer', rows: [{ kundennummer: 'K-1' }] },
      ],
    } as unknown as AppBundle;
    expect((await importApp(passt, { username: 'admin' })).deactivated).toEqual([]);
  });

  it('eine übersprungene Doublette wird nicht markiert, aber gemeldet (ADR 0638)', async () => {
    clientQuery.mockImplementation(async (sql: string, params: unknown[] = []) => {
      if (String(sql).includes('INSERT INTO app.application (')) return { rows: [{ id: 42 }] };
      if (String(sql).includes('JOIN app.application_record_schema'))
        return {
          rows: [
            {
              db_schema: 'kontakte',
              collection: params[1],
              fields: MIT_DATUM.recordSchemas![0]!.fields,
              key_field: null,
            },
          ],
        };
      return { rows: [], rowCount: 0 };
    });
    const { deactivated } = await importApp(MIT_DATUM, { username: 'admin' });
    expect(clientQuery.mock.calls.some((c) => String(c[0]).includes('demo_markieren'))).toBe(false);
    expect(deactivated).toContainEqual({
      kind: 'sample_row',
      name: 'kontakte #1',
      reasons: ['duplicate_key'],
      detail: 'K-1',
    });
  });

  // ADR 0635: an auto-numbered key field without a value is drawn by the table's trigger, which also
  // sets `record_key` — the mark goes to the key the row reports back, not to the planned one.
  it('markiert den Schlüssel, den die Zeile bekommen hat (Auto-Nummer des Triggers)', async () => {
    const gezogen = ['K-1001', 'K-1002'];
    clientQuery.mockImplementation(async (sql: string, params: unknown[] = []) => {
      if (String(sql).includes('INSERT INTO app.application (')) return { rows: [{ id: 42 }] };
      if (String(sql).includes('JOIN app.application_record_schema'))
        return {
          rows: [
            {
              db_schema: 'kontakte',
              collection: params[1],
              fields: MIT_DATUM.recordSchemas![0]!.fields,
              key_field: null,
            },
          ],
        };
      if (String(sql).includes('INSERT INTO "kontakte".'))
        return { rows: [{ record_key: gezogen.shift() }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    });
    await importApp(MIT_DATUM, { username: 'admin' });
    const markiert = clientQuery.mock.calls.filter((c) => String(c[0]).includes('demo_markieren'));
    expect(markiert.map((c) => c[1])).toEqual([
      [42, 'kontakte', 'K-1001'],
      [42, 'kontakte', 'K-1002'],
    ]);
  });

  // ADR 0635: a sample row that breaks a rule of its table (here a CHECK) is left out and reported —
  // the app is created with the other rows instead of failing as a whole.
  it('lässt eine Beispielzeile mit Regelverstoß aus, meldet sie und legt die App trotzdem an', async () => {
    let n = 0;
    clientQuery.mockImplementation(async (sql: string, params: unknown[] = []) => {
      if (String(sql).includes('INSERT INTO app.application (')) return { rows: [{ id: 42 }] };
      if (String(sql).includes('JOIN app.application_record_schema'))
        return {
          rows: [
            {
              db_schema: 'kontakte',
              collection: params[1],
              fields: MIT_DATUM.recordSchemas![0]!.fields,
              key_field: null,
            },
          ],
        };
      if (String(sql).includes('INSERT INTO "kontakte".')) {
        n++;
        if (n === 1) {
          throw Object.assign(new Error('new row violates check constraint'), {
            code: '23514',
            constraint: 'irgendeine_regel',
          });
        }
        return { rows: [{ record_key: params[0] }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });
    const ergebnis = await importApp(MIT_DATUM, { username: 'admin' });
    expect(ergebnis.deactivated).toEqual([
      expect.objectContaining({
        kind: 'sample_row',
        name: 'kontakte #1',
        reasons: ['breaks_rule'],
      }),
      // The second row's date expression is not understood — dropped, and since ADR 0638 reported.
      expect.objectContaining({
        kind: 'sample_value',
        name: 'kontakte.seit',
        reasons: ['invalid_value'],
      }),
    ]);
    const befehle = clientQuery.mock.calls.map((c) => String(c[0]));
    expect(befehle).toContain('ROLLBACK TO SAVEPOINT beispielzeile');
    const markiert = clientQuery.mock.calls.filter((c) => String(c[0]).includes('demo_markieren'));
    expect(markiert.map((c) => c[1])).toEqual([[42, 'kontakte', 'K-2']]);
  });

  it('ein anderer Fehler beim Einfügen bricht die Anlage weiterhin ab', async () => {
    clientQuery.mockImplementation(async (sql: string, params: unknown[] = []) => {
      if (String(sql).includes('INSERT INTO app.application (')) return { rows: [{ id: 42 }] };
      if (String(sql).includes('JOIN app.application_record_schema'))
        return {
          rows: [
            {
              db_schema: 'kontakte',
              collection: params[1],
              fields: MIT_DATUM.recordSchemas![0]!.fields,
              key_field: null,
            },
          ],
        };
      if (String(sql).includes('INSERT INTO "kontakte".')) throw new Error('connection reset');
      return { rows: [], rowCount: 0 };
    });
    await expect(importApp(MIT_DATUM, { username: 'admin' })).rejects.toThrow('connection reset');
  });
});

describe('replaceAppFromBundle (Versions-Restore)', () => {
  it('never re-seeds sample data into an app that already holds real records', async () => {
    await replaceAppFromBundle(42, SAMPLE, 'admin');
    expect(recordInserts()).toHaveLength(0);
  });
});

describe('exportApp', () => {
  it('never produces sampleRecords (the nutzdaten rule stays intact)', async () => {
    poolQuery.mockImplementation(async (sql: string) => {
      if (String(sql).includes('FROM app.application WHERE id')) {
        return { rows: [{ slug: 'x', name: 'X', meta: {} }] };
      }
      return { rows: [], rowCount: 0 };
    });
    const bundle = await exportApp(42);
    expect(bundle).not.toHaveProperty('sampleRecords');
  });
});
