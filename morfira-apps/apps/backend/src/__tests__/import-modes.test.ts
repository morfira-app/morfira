import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../db/pool.js', () => ({
  pool: {
    query: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }),
    connect: vi.fn(),
    on: vi.fn(),
  },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

import { pool } from '../db/pool.js';
import {
  importRecordsOnClient,
  ImportKeyFieldRequiredError,
} from '../services/file-parsers/service.js';

/**
 * The two import modes (ADR 0077).
 *
 * The import used to replace the collection — always, without a word. Anyone who delivered the
 * monthly figures later lost everything that had been added by hand since; the only feedback was a
 * number that looked the same in both cases. These guards pin down the three promises that came
 * out of that: Append leaves foreign data in place, Replace says what it costs, and the action
 * step notices none of it.
 */

/** Fields that a collection carries without its own test schema (O1: every collection has one). */
const DEFAULT_FIELDS = [
  { name: 'nr', type: 'text' },
  { name: 'titel', type: 'text' },
  { name: 'name', type: 'text' },
];

/** A client mock that records which SQL was issued. */
function mockClient(
  opts: {
    schema?: { fields: unknown[]; key_field: string | null };
    existingKeys?: string[];
    filled?: boolean;
  } = {}
) {
  const calls: Array<{ sql: string; values: unknown[] }> = [];
  const query = vi.fn((sql: string, values: unknown[] = []) => {
    calls.push({ sql, values });
    // Resolution of the collection table (ADR 0211) — schema `kino`.
    if (sql.includes('JOIN app.application_record_schema')) {
      return Promise.resolve({
        rows: [
          {
            db_schema: 'kino',
            collection: values[1],
            fields: opts.schema?.fields ?? DEFAULT_FIELDS,
            key_field: opts.schema?.key_field ?? null,
          },
        ],
        rowCount: 1,
      });
    }
    // The emptiness check of the keyless upsert.
    if (sql.includes('LIMIT 1')) {
      return Promise.resolve({ rows: [], rowCount: opts.filled ? 1 : 0 });
    }
    // Which keys already exist.
    if (sql.includes('record_key = ANY')) {
      const keys = (opts.existingKeys ?? []).map((k) => ({ record_key: k }));
      return Promise.resolve({ rows: keys, rowCount: keys.length });
    }
    if (sql.startsWith('DELETE')) return Promise.resolve({ rows: [], rowCount: 7 });
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
  return { client: { query } as never, calls, query };
}

/** The writing statements into the collection table. */
const schreibend = (calls: Array<{ sql: string; values: unknown[] }>) =>
  calls.filter((c) => /^\s*(INSERT INTO|UPDATE) "kino"\./.test(c.sql));

beforeEach(() => vi.mocked(pool.query).mockResolvedValue({ rows: [], rowCount: 0 } as never));

describe('Import-Modi', () => {
  it('upsert löscht nichts — nicht enthaltene Datensätze bleiben stehen', async () => {
    const { client, calls } = mockClient({ existingKeys: ['1'] });

    const outcome = await importRecordsOnClient(
      client,
      1,
      'filme',
      'csv',
      'nr,titel\n1,Ada\n2,Grace',
      {
        mode: 'upsert',
        keyField: 'nr',
      }
    );

    // This is the core of the promise: no DELETE across the collection.
    expect(calls.some((c) => c.sql.startsWith('DELETE'))).toBe(false);
    expect(outcome).toMatchObject({ mode: 'upsert', total: 2, created: 1, updated: 1, removed: 0 });
  });

  it('replace leert die Collection und nennt die Zahl, die dabei verschwindet', async () => {
    const { client, calls } = mockClient();

    const outcome = await importRecordsOnClient(client, 1, 'filme', 'csv', 'nr,titel\n1,Ada', {
      mode: 'replace',
      keyField: 'nr',
    });

    expect(calls.some((c) => c.sql.startsWith('DELETE'))).toBe(true);
    // 7 comes from the mock — the tally passes through what the DELETE actually hit.
    expect(outcome).toMatchObject({ mode: 'replace', created: 1, updated: 0, removed: 7 });
  });

  it('ohne Modus bleibt es beim Ersetzen — der import_file-Step behält sein Verhalten', async () => {
    const { client, calls } = mockClient();

    const outcome = await importRecordsOnClient(client, 1, 'filme', 'csv', 'nr,titel\n1,Ada', {});

    // If the default flipped to `upsert` here, this change would silently alter the behavior of
    // existing customer apps.
    expect(outcome.mode).toBe('replace');
    expect(calls.some((c) => c.sql.startsWith('DELETE'))).toBe(true);
  });

  it('upsert ohne Schlüsselfeld wird auf einer gefüllten Tabelle abgewiesen', async () => {
    const { client } = mockClient({ filled: true });

    await expect(
      importRecordsOnClient(client, 1, 'filme', 'csv', 'nr,titel\n1,Ada', { mode: 'upsert' })
    ).rejects.toBeInstanceOf(ImportKeyFieldRequiredError);
  });

  it('upsert ohne Schlüsselfeld geht in eine LEERE Tabelle — der häufigste Einstieg überhaupt', async () => {
    const { client } = mockClient({ filled: false });

    const outcome = await importRecordsOnClient(client, 1, 'filme', 'csv', 'nr,titel\n1,Ada', {
      mode: 'upsert',
    });

    expect(outcome).toMatchObject({ created: 1, updated: 0 });
  });

  it('zwei Zeilen mit demselben Schlüssel zählen als eine Anlage und eine Änderung', async () => {
    const { client } = mockClient({ existingKeys: [] });

    const outcome = await importRecordsOnClient(
      client,
      1,
      'filme',
      'csv',
      'nr,titel\n1,Ada\n1,Grace',
      {
        mode: 'upsert',
        keyField: 'nr',
      }
    );

    // Without counting the freshly created keys, the tally would claim an increase of 2.
    expect(outcome).toMatchObject({ total: 2, created: 1, updated: 1 });
  });
});

/** A schema with a required field — the situation in which `isInsert` decides between success
/** and failure. */
const SCHEMA_ROW = {
  collection: 'filme',
  fields: [
    { name: 'nr', type: 'text', required: true },
    { name: 'titel', type: 'text', required: true },
    { name: 'note', type: 'text' },
  ],
  key_field: null,
};

describe('Prüfung beim Nachliefern', () => {
  it('eine Datei, die nur eine Spalte nachliefert, trifft einen vorhandenen Datensatz ohne Pflichtfeld-Fehler', async () => {
    const { client } = mockClient({ schema: SCHEMA_ROW, existingKeys: ['1'] });

    // `titel` is required and missing in the file. For an EXISTING record that is no defect — the
    // value is already there, a patch merge is written. That is exactly what supplying later is
    // for; with `isInsert: true` the file would be unusable.
    const outcome = await importRecordsOnClient(client, 1, 'filme', 'csv', 'nr,note\n1,geprüft', {
      mode: 'upsert',
      keyField: 'nr',
    });

    expect(outcome).toMatchObject({ updated: 1, created: 0, skipped: 0 });
  });

  it('derselbe unvollständige Datensatz wird als NEUER abgewiesen', async () => {
    const { client } = mockClient({ schema: SCHEMA_ROW, existingKeys: [] });

    await expect(
      importRecordsOnClient(client, 1, 'filme', 'csv', 'nr,note\n1,geprüft', {
        mode: 'upsert',
        keyField: 'nr',
      })
    ).rejects.toThrow(/titel/);
  });

  it('onInvalid: skip übernimmt die gültigen Zeilen und benennt die übrigen', async () => {
    const { client } = mockClient({ schema: SCHEMA_ROW, existingKeys: [] });

    const outcome = await importRecordsOnClient(
      client,
      1,
      'filme',
      'csv',
      'nr,titel\n1,Ada\n2,\n3,Grace',
      { mode: 'upsert', keyField: 'nr', onInvalid: 'skip' }
    );

    expect(outcome.created).toBe(2);
    expect(outcome.skipped).toBe(1);
    // The record number is the whole value of the report: “titel: required” at 838 rows is a search
    // task without it.
    expect(outcome.issues[0]?.record).toBe(2);
  });
});

/** A schema whose number and date fields reject every German file without reshaping. */
const LOCALE_SCHEMA = {
  collection: 'rechnungen',
  fields: [
    { name: 'nr', type: 'text', required: true },
    { name: 'betrag', type: 'number' },
    { name: 'datum', type: 'date' },
  ],
  key_field: null,
};

describe('Herkunftsformatierung beim Import', () => {
  it('übernimmt deutsche Zahlen und Datumsangaben, die das Schema sonst abwiese', async () => {
    const { client, calls } = mockClient({ schema: LOCALE_SCHEMA, filled: false });

    const outcome = await importRecordsOnClient(
      client,
      1,
      'rechnungen',
      'csv',
      'nr,betrag,datum\n1,"1.234,56 €",15.03.2026',
      {
        mode: 'upsert',
        keyField: 'nr',
        sourceFormats: { betrag: 'de-number', datum: 'de-date' },
      }
    );

    expect(outcome).toMatchObject({ created: 1, skipped: 0 });
    // The values must appear in the statement as NUMBER and ISO date, not as raw text.
    const insert = schreibend(calls)[0];
    const payload = JSON.stringify(insert?.values ?? []);
    expect(payload).toContain('1234.56');
    expect(payload).toContain('2026-03-15');
    expect(payload).not.toContain('1.234,56');
  });

  it('ohne Herkunftsformatierung scheitert dieselbe Datei — der Schreibpfad bleibt streng', async () => {
    const { client } = mockClient({ schema: LOCALE_SCHEMA, filled: false });

    await expect(
      importRecordsOnClient(
        client,
        1,
        'rechnungen',
        'csv',
        'nr,betrag,datum\n1,"1.234,56 €",15.03.2026',
        {
          mode: 'upsert',
          keyField: 'nr',
        }
      )
    ).rejects.toThrow();
  });

  it('eine Zeile, die nicht zum erklärten Format passt, wird benannt statt geraten', async () => {
    const { client } = mockClient({ schema: LOCALE_SCHEMA, filled: false });

    const outcome = await importRecordsOnClient(
      client,
      1,
      'rechnungen',
      'csv',
      'nr,betrag,datum\n1,"1.000,00",01.01.2026\n2,sofort,01.01.2026',
      {
        mode: 'upsert',
        keyField: 'nr',
        // Reshape both locale fields: without `datum`, even the good row would fail the schema
        // check — the write path stays strict, that is the point.
        sourceFormats: { betrag: 'de-number', datum: 'de-date' },
        onInvalid: 'skip',
      }
    );

    expect(outcome).toMatchObject({ created: 1, skipped: 1 });
    expect(outcome.issues[0]?.record).toBe(2);
    expect(outcome.issues[0]?.fields[0]?.code).toBe('source_format');
  });
});

describe('Stapel-Schreiben', () => {
  it('schreibt viele Zeilen in wenigen Anweisungen statt in einer je Zeile', async () => {
    const { client, calls } = mockClient({ filled: false });
    const zeilen = ['nr,name', ...Array.from({ length: 1200 }, (_, i) => `${i},N${i}`)].join('\n');

    await importRecordsOnClient(client, 1, 'gross', 'csv', zeilen, {
      mode: 'upsert',
      keyField: 'nr',
    });

    // 1200 rows at batch size 500 → 3 statements. Individually it would be 1200 round trips; in
    // spike V2 that cost 9.3 s instead of 1.4 s for 10,000 rows.
    const inserts = calls.filter((c) => /^\s*INSERT INTO "kino"\."gross"/.test(c.sql));
    expect(inserts).toHaveLength(3);
  });
});
