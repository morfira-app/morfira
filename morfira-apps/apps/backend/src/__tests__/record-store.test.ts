import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { PoolClient } from 'pg';
import type { ContextTree } from '@morfira/types';

const queryMock = vi.fn();

vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { queryRecords, upsertRecord, deleteRecord } =
  await import('../services/records/record-store.js');
const { runDataSourceQuery } = await import('../services/data-source.js');
// Without an entry point no evidence: the bound value carries the author and an empty evidence (ADR 0420).
const autor = (user: string) =>
  JSON.stringify({ user, nachweis: JSON.stringify({ verantwortlich: null, ausfuehrend: null }) });

function ctx(): ContextTree {
  return {
    params: { city: 'Berlin' },
    page: { PAGE_ID: 0, elements: {} },
    user: {},
    app: { APP_ID: 7, APP_NAME: '' },
    flow: {},
    sys: {},
  } as unknown as ContextTree;
}

/** Fields of the imaginary collection tables (schema `crm`, ADR 0211). */
const FELDER: Record<string, string[]> = {
  contacts: ['name', 'city'],
  orders: ['customerId', 'city'],
  customers: ['name'],
};

function tabellenZeile(collection: unknown) {
  const fields = FELDER[String(collection)];
  return fields
    ? [
        {
          db_schema: 'crm',
          collection,
          fields: fields.map((name) => ({ name, type: 'text' })),
          key_field: null,
        },
      ]
    : [];
}

/** Answers of the read queries in order; the mock itself answers the table resolution. */
let antworten: Array<{ rows: unknown[] }> = [];

beforeEach(() => {
  antworten = [];
  queryMock.mockReset();
  queryMock.mockImplementation((sql: string, params: unknown[] = []) =>
    Promise.resolve(
      /JOIN app\.application_record_schema/.test(sql)
        ? { rows: tabellenZeile(params[1]) }
        : (antworten.shift() ?? { rows: [] })
    )
  );
});

/** The read queries without the resolutions. */
const leseAufrufe = () =>
  queryMock.mock.calls.filter((c) => !/JOIN app\.application_record_schema/.test(String(c[0])));

/** A transaction client with a collection table; `bestehend` says whether the UPDATE hits. */
function txClient(bestehend: boolean) {
  const query = vi.fn((sql: string, params: unknown[] = []) => {
    if (/JOIN app\.application_record_schema/.test(sql))
      return Promise.resolve({ rows: tabellenZeile(params[1]) });
    if (/^\s*UPDATE/.test(sql)) return Promise.resolve({ rowCount: bestehend ? 1 : 0, rows: [] });
    return Promise.resolve({ rowCount: 1, rows: [] });
  });
  return { client: { query } as unknown as PoolClient, query };
}

describe('queryRecords', () => {
  it('binds filters/orderBy/limit as parameters and flattens data rows', async () => {
    antworten.push({
      rows: [
        {
          record_key: 'k1',
          data: { name: 'Ada', city: 'Berlin' },
          created_at: new Date('2026-01-01T00:00:00Z'),
          updated_at: new Date('2026-01-02T00:00:00Z'),
        },
      ],
    });

    const rows = await queryRecords(7, 'contacts', {
      filters: { city: 'Berlin' },
      orderBy: 'name',
      orderDir: 'asc',
      limit: 50,
    });

    // The table is resolved via the app (app-scoped) …
    expect(queryMock.mock.calls[0]![1]).toEqual([7, 'contacts']);
    // … reading is from its projection; field names and values bound, never concatenated.
    const [sql, values] = leseAufrufe()[0]!;
    expect(sql).toContain('FROM "crm"."contacts" x');
    expect(sql).toContain('data->>$1 = $2');
    // Sorted by the JSON value, not by text — numbers numerically (ADR 0211).
    expect(sql).toContain('ORDER BY data->$3 ASC');
    expect(values).toEqual(['city', 'Berlin', 'name', 50]);
    expect(rows[0]).toMatchObject({ name: 'Ada', city: 'Berlin', record_key: 'k1' });
    expect(rows[0]!._createdAt).toBe('2026-01-01T00:00:00.000Z');
  });

  it('liest eine unbekannte Collection leer, ohne eine Tabelle anzusprechen', async () => {
    expect(await queryRecords(7, 'gibtsnicht')).toEqual([]);
    expect(leseAufrufe()).toHaveLength(0);
  });
});

describe('upsertRecord / deleteRecord', () => {
  it('erzeugt ohne Schlüssel eine UUID und legt die Zeile an, wenn das UPDATE nichts trifft', async () => {
    const { client, query } = txClient(false);
    const { recordKey } = await upsertRecord(client, 7, 'contacts', undefined, { name: 'Ada' });
    expect(recordKey).toMatch(/[0-9a-f-]{36}/);
    const writes = query.mock.calls.filter(
      (c) => !/JOIN app\.application_record_schema/.test(String(c[0]))
    );
    // First UPDATE (patch: only the passed columns), then INSERT — never INSERT … ON CONFLICT,
    // because NOT NULL takes effect before conflict resolution.
    expect(String(writes[0]![0])).toMatch(/^\s*UPDATE "crm"\."contacts" t SET "name" = x\."name"/);
    expect(String(writes[1]![0])).toMatch(
      /^\s*INSERT INTO "crm"\."contacts" \(record_key, "name"\)/
    );
    expect(String(writes[1]![0])).not.toContain('ON CONFLICT');
    // Author in the same statement for the history trigger.
    // Author and evidence (ADR 0420) travel as **one** bound value.
    expect(String(writes[1]![0])).toContain(
      "set_config('morfira.user', ($3::jsonb)->>'user', true)"
    );
    expect(String(writes[1]![0])).toContain(
      "set_config('morfira.nachweis', ($3::jsonb)->>'nachweis', true)"
    );
    expect(writes[1]![1]).toEqual([recordKey, JSON.stringify({ name: 'Ada' }), autor('')]);
  });

  it('ändert einen bestehenden Datensatz nur per UPDATE (Patch, kein INSERT)', async () => {
    const { client, query } = txClient(true);
    await upsertRecord(client, 7, 'contacts', 'k1', { city: 'Köln' }, 'erika');
    const writes = query.mock.calls.filter(
      (c) => !/JOIN app\.application_record_schema/.test(String(c[0]))
    );
    expect(writes).toHaveLength(1);
    expect(writes[0]![1]).toEqual(['k1', JSON.stringify({ city: 'Köln' }), autor('erika')]);
  });

  it('lehnt unbekannte Felder und unbekannte Collections mit Namen ab (O1)', async () => {
    const { client } = txClient(false);
    await expect(upsertRecord(client, 7, 'contacts', 'k1', { iban: 'DE00' })).rejects.toThrow(
      /iban: unknown field/
    );
    await expect(upsertRecord(client, 7, 'gibtsnicht', 'k1', { a: 1 })).rejects.toThrow(
      /unknown collection 'gibtsnicht'/
    );
  });

  it('deletes by key and returns affected count', async () => {
    const { client, query } = txClient(true);
    const count = await deleteRecord(client, 7, 'contacts', 'k1', 'erika');
    expect(count).toBe(1);
    const del = query.mock.calls.find((c) => /^\s*DELETE/.test(String(c[0])))!;
    expect(String(del[0])).toContain('DELETE FROM "crm"."contacts" t');
    expect(del[1]).toEqual(['k1', autor('erika')]);
  });
});

describe('record data source (runDataSourceQuery)', () => {
  it('resolves filter tokens before binding and reads the collection', async () => {
    await runDataSourceQuery(
      { type: 'record', collection: 'contacts', filters: { city: '${params.city}' } },
      ctx(),
      false
    );
    const values = leseAufrufe()[0]![1];
    // ${params.city} resolved to 'Berlin' before parameter binding.
    expect(values).toContain('Berlin');
  });

  it('returns null rows for a record source without a collection', async () => {
    const res = await runDataSourceQuery({ type: 'record' }, ctx(), false);
    expect(res.rows).toBeNull();
    expect(queryMock).not.toHaveBeenCalled();
  });

  it('resolves operator-filter value tokens and adds OFFSET', async () => {
    await runDataSourceQuery(
      {
        type: 'record',
        collection: 'orders',
        where: [{ field: 'city', op: 'eq', value: '${params.city}' }],
        offset: 10,
      },
      ctx(),
      false
    );
    const [sql, values] = leseAufrufe()[0]!;
    expect(values).toContain('Berlin'); // ${params.city} resolved before binding
    expect(values).toContain(10); // offset bound
    expect(sql).toContain('OFFSET');
  });

  it('resolves lookups via a batched second query and attaches the matched record', async () => {
    antworten.push(
      {
        rows: [
          {
            record_key: 'o1',
            data: { customerId: 'c1' },
            created_at: new Date(),
            updated_at: new Date(),
          },
        ],
      },
      {
        rows: [
          {
            record_key: 'c1',
            data: { name: 'Ada' },
            created_at: new Date(),
            updated_at: new Date(),
          },
        ],
      }
    );
    const res = await runDataSourceQuery(
      {
        type: 'record',
        collection: 'orders',
        lookups: [{ field: 'customerId', collection: 'customers', as: 'customer' }],
      },
      ctx(),
      false
    );
    expect(leseAufrufe()).toHaveLength(2);
    const lookupSql = leseAufrufe()[1]![0] as string;
    expect(lookupSql).toContain('FROM "crm"."customers" x');
    expect(lookupSql).toContain('= ANY($1::text[])'); // batched, not N+1
    expect((res.rows as Record<string, unknown>[])[0]!.customer).toMatchObject({ name: 'Ada' });
  });
});

describe('static data source', () => {
  it('returns the inline staticData rows without querying', async () => {
    const res = await runDataSourceQuery(
      { type: 'static', staticData: [{ a: 1 }, { a: 2 }] },
      ctx(),
      false
    );
    expect(res.rows).toEqual([{ a: 1 }, { a: 2 }]);
    expect(queryMock).not.toHaveBeenCalled();
  });
});
