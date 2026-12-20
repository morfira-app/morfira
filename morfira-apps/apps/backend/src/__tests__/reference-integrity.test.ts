import { describe, it, expect, vi, beforeEach } from 'vitest';

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { findIncomingReferences } = await import('../services/records/reference-integrity.js');

let schemaRows: Array<{ collection: string; fields: unknown }> = [];
let hitQueue: Array<{ total: number; keys: string[] }> = [];

/** Answer of the schema query. */
function schemas(...rows: Array<{ collection: string; fields: unknown }>) {
  schemaRows = rows;
}
/** Answer of a count query (in the order of the queries). */
function hits(total: number, ...keys: string[]) {
  hitQueue.push({ total, keys });
}

beforeEach(() => {
  schemaRows = [];
  hitQueue = [];
  queryMock.mockReset();
  queryMock.mockImplementation((sql: string, params: unknown[] = []) => {
    // Resolution of the collection table (ADR 0211): the table lives in the app's schema.
    if (/JOIN app\.application_record_schema/.test(sql)) {
      return Promise.resolve({
        rows: schemaRows
          .filter((r) => r.collection === params[1])
          .map((r) => ({ ...r, db_schema: 'app1', key_field: null })),
      });
    }
    if (/FROM app\.application_record_schema/.test(sql)) {
      return Promise.resolve({ rows: schemaRows, rowCount: schemaRows.length });
    }
    const next = hitQueue.shift() ?? { total: 0, keys: [] };
    return Promise.resolve({
      rows: next.keys.map((record_key) => ({ record_key, total: String(next.total) })),
      rowCount: next.keys.length,
    });
  });
});

describe('findIncomingReferences', () => {
  it('findet Verweise über ein deklariertes Referenz-Feld', async () => {
    schemas({
      collection: 'auftraege',
      fields: [{ name: 'kunde', type: 'reference', reference: { collection: 'kunden' } }],
    });
    hits(3, 'A-1', 'A-2');

    const result = await findIncomingReferences(1, 'kunden', 'K-42');

    expect(result).toEqual([
      { collection: 'auftraege', field: 'kunde', count: 3, examples: ['A-1', 'A-2'] },
    ]);
    // App-scoped (the table is resolved via the app) + parameterized: the field name travels as a
    // value, not as concatenated text.
    expect(queryMock.mock.calls[1]![1]).toEqual([1, 'auftraege']);
    const zaehlung = queryMock.mock.calls[2]!;
    expect(String(zaehlung[0])).toContain('FROM "app1"."auftraege"');
    expect(zaehlung[1]).toEqual(['kunde', 'K-42']);
  });

  it('spart sich jede Zählung, wenn keine Sammlung auf das Ziel zeigt', async () => {
    schemas({ collection: 'notizen', fields: [{ name: 'text', type: 'text' }] });

    expect(await findIncomingReferences(1, 'kunden', 'K-1')).toEqual([]);
    expect(queryMock).toHaveBeenCalledTimes(1);
  });

  it('ignoriert Referenzen auf eine ANDERE Sammlung', async () => {
    schemas({
      collection: 'auftraege',
      fields: [{ name: 'projekt', type: 'reference', reference: { collection: 'projekte' } }],
    });

    expect(await findIncomingReferences(1, 'kunden', 'K-1')).toEqual([]);
    expect(queryMock).toHaveBeenCalledTimes(1);
  });

  it('lässt Sammlungen weg, die zwar zeigen könnten, es aber nicht tun', async () => {
    schemas({
      collection: 'auftraege',
      fields: [{ name: 'kunde', type: 'reference', reference: { collection: 'kunden' } }],
    });
    hits(0);

    expect(await findIncomingReferences(1, 'kunden', 'K-99')).toEqual([]);
  });

  it('findet mehrere Referenz-Felder derselben und verschiedener Sammlungen', async () => {
    schemas(
      {
        collection: 'auftraege',
        fields: [
          { name: 'kunde', type: 'reference', reference: { collection: 'kunden' } },
          { name: 'rechnungsempfaenger', type: 'reference', reference: { collection: 'kunden' } },
        ],
      },
      {
        collection: 'tickets',
        fields: [{ name: 'kunde', type: 'reference', reference: { collection: 'kunden' } }],
      }
    );
    hits(2, 'A-1');
    hits(1, 'A-9');
    hits(5, 'T-3');

    const result = await findIncomingReferences(1, 'kunden', 'K-42');

    expect(result.map((r) => `${r.collection}.${r.field}:${r.count}`)).toEqual([
      'auftraege.kunde:2',
      'auftraege.rechnungsempfaenger:1',
      'tickets.kunde:5',
    ]);
  });

  it('verträgt ein Schema mit kaputter Feldliste, statt zu scheitern', async () => {
    schemas({ collection: 'kaputt', fields: 'kein array' });

    expect(await findIncomingReferences(1, 'kunden', 'K-1')).toEqual([]);
  });
});
