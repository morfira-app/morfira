import { describe, it, expect, vi, beforeEach } from 'vitest';

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const introspectMock = vi.fn();
vi.mock('../services/schema-introspect.js', () => ({ introspectSchema: introspectMock }));

const { inferSchemaForApp } = await import('../services/records/schema-infer-sources.js');

beforeEach(() => {
  queryMock.mockReset();
  introspectMock.mockReset();
});

/** Existing data of a collection table (ADR 0211): first the resolution, then the sample. */
function bestand(rows: Array<{ data: unknown }>) {
  queryMock.mockImplementation((sql: string, params: unknown[] = []) =>
    Promise.resolve(
      /JOIN app\.application_record_schema/.test(sql)
        ? { rows: [{ db_schema: 'app1', collection: params[1], fields: [], key_field: null }] }
        : { rows, rowCount: rows.length }
    )
  );
}

describe('inferSchemaForApp — Quelle "collection" (Bestand nachträglich typisieren)', () => {
  it('leitet die Felder aus den vorhandenen Records ab', async () => {
    bestand(
      Array.from({ length: 8 }, (_, i) => ({
        data: { Titel: `Vorgang ${i}`, Betrag: i * 10, Status: i % 2 ? 'offen' : 'fertig' },
      }))
    );

    const result = await inferSchemaForApp(1, { source: 'collection', collection: 'antraege' });

    expect(result.fields.map((f) => `${f.name}:${f.type}`)).toEqual([
      'titel:text',
      'betrag:number',
      'status:select',
    ]);
    expect(result.sampledRows).toBe(8);
    // App-scoped (resolution via the app) + parameterized — no foreign access via the name.
    expect(queryMock.mock.calls[0]![1]).toEqual([1, 'antraege']);
    expect(String(queryMock.mock.calls[1]![0])).toContain('FROM "app1"."antraege"');
    expect(queryMock.mock.calls[1]![1]).toEqual([1000]);
  });

  it('sagt es, wenn die Sammlung leer ist, statt ein leeres Schema zu behaupten', async () => {
    bestand([]);

    const result = await inferSchemaForApp(1, { source: 'collection', collection: 'leer' });

    expect(result.fields).toEqual([]);
    expect(result.notes.some((n) => /no records yet/.test(n.message))).toBe(true);
  });

  it('verträgt Records mit leerem data-Feld', async () => {
    bestand([{ data: null }, { data: { a: 1 } }]);

    const result = await inferSchemaForApp(1, { source: 'collection', collection: 'c' });

    expect(result.fields.map((f) => f.name)).toEqual(['a']);
  });
});

describe('inferSchemaForApp — Quelle "table" (fremde Tabelle)', () => {
  const introspection = {
    tables: [
      {
        schema: 'public',
        name: 'kunden',
        columns: [
          { name: 'id', dataType: 'integer' },
          { name: 'Firmen-Name', dataType: 'character varying' },
          { name: 'angelegt_am', dataType: 'timestamp without time zone' },
        ],
      },
    ],
    foreignKeys: [],
  };

  it('bildet die Spalten auf Feldtypen ab und normalisiert die Namen', async () => {
    introspectMock.mockResolvedValue(introspection);

    const result = await inferSchemaForApp(1, { source: 'table', table: 'kunden' });

    expect(result.fields).toEqual([
      { name: 'id', label: 'id', type: 'number' },
      { name: 'firmen_name', label: 'Firmen-Name', type: 'text' },
      { name: 'angelegt_am', label: 'angelegt_am', type: 'datetime' },
    ]);
  });

  it('reicht den Connector durch (externe DB statt Plattform-DB)', async () => {
    introspectMock.mockResolvedValue(introspection);

    await inferSchemaForApp(7, { source: 'table', table: 'kunden', connectorId: 3 });

    expect(introspectMock).toHaveBeenCalledWith(7, 3);
  });

  it('wirft 404, wenn die Tabelle nicht existiert', async () => {
    introspectMock.mockResolvedValue(introspection);

    await expect(inferSchemaForApp(1, { source: 'table', table: 'fehlt' })).rejects.toMatchObject({
      statusCode: 404,
    });
  });

  it('meldet einen mehrdeutigen Tabellennamen samt gewähltem Schema', async () => {
    introspectMock.mockResolvedValue({
      tables: [
        { schema: 'public', name: 't', columns: [{ name: 'a', dataType: 'text' }] },
        { schema: 'archiv', name: 't', columns: [{ name: 'a', dataType: 'text' }] },
      ],
      foreignKeys: [],
    });

    const result = await inferSchemaForApp(1, { source: 'table', table: 't' });

    expect(result.notes.some((n) => /2 schemas/.test(n.message))).toBe(true);
  });

  it('macht aus einem Fremdschlüssel eine Referenz auf die Zielsammlung', async () => {
    introspectMock.mockResolvedValue({
      tables: [
        {
          schema: 'public',
          name: 'auftraege',
          columns: [{ name: 'kunde_id', dataType: 'integer' }],
        },
      ],
      foreignKeys: [
        {
          schema: 'public',
          table: 'auftraege',
          column: 'kunde_id',
          refSchema: 'public',
          refTable: 'kunden',
          refColumn: 'id',
        },
      ],
    });

    const result = await inferSchemaForApp(1, { source: 'table', table: 'auftraege' });

    expect(result.fields[0]).toMatchObject({
      name: 'kunde_id',
      type: 'reference',
      reference: { collection: 'kunden' },
    });
    // The hint stays: that the target collection exists in the app is a decision —
    // the source table is not automatically a collection of this app.
    const note = result.notes.find((n) => n.field === 'kunde_id');
    expect(note?.message).toMatch(/kunden\.id/);
  });
});

describe('inferSchemaForApp — Quelle "file"', () => {
  it('parst CSV und leitet daraus ab', async () => {
    const csv = ['name,betrag', ...Array.from({ length: 6 }, (_, i) => `Kunde ${i},${i * 5}`)].join(
      '\n'
    );

    const result = await inferSchemaForApp(1, { source: 'file', format: 'csv', content: csv });

    expect(result.fields.map((f) => `${f.name}:${f.type}`)).toEqual(['name:text', 'betrag:number']);
    expect(result.sampledRows).toBe(6);
  });

  it('meldet ein unbekanntes Format als Eingabefehler (400), nicht als Serverfehler', async () => {
    await expect(
      inferSchemaForApp(1, { source: 'file', format: 'gedcom', content: 'x' })
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it('sagt es, wenn die Datei keine auswertbaren Zeilen hat', async () => {
    const result = await inferSchemaForApp(1, { source: 'file', format: 'json', content: '[]' });

    expect(result.fields).toEqual([]);
    expect(result.notes.some((n) => /no rows that can be evaluated/.test(n.message))).toBe(true);
  });
});
