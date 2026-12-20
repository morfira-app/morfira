import { describe, it, expect, vi, beforeEach } from 'vitest';

// The factory is hoisted to the end of the file — it must not see a variable from up here.
vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn(), connect: vi.fn(), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

import { pool } from '../db/pool.js';
import '../services/data-sources/sources/record.js';
import { getDataSourceHandler } from '../services/data-sources/registry.js';
import { RECORD_DEFAULT_LIMIT } from '../services/records/record-store.js';
import type { ContextTree } from '@morfira/types';

/**
 * The silent truncation (L8, ADR 0078).
 *
 * Without an explicit limit a collection returns 1000 rows — and reported neither the truncation
 * nor the total count. An imported 5000-row list looked complete and was not. The source therefore
 * requests **one row more** than it returns: if it comes back, it was truncated.
 */

function ctx(): ContextTree {
  return {
    app: { APP_ID: 1 },
    page: { elements: {} },
    params: {},
    user: {},
    sys: {},
    flow: {},
  } as unknown as ContextTree;
}

/** `n` rows as they come from the projection of the collection table (ADR 0211). */
function rows(n: number) {
  return Array.from({ length: n }, (_, i) => ({
    record_key: `k${i}`,
    data: { name: `N${i}` },
    created_at: new Date(0),
    updated_at: new Date(0),
  }));
}

const queryMock = vi.mocked(pool.query);

beforeEach(() => queryMock.mockReset());

/** Existing data of the collection `kunden`: first the table resolution, then `n` rows. */
function bestand(n: number) {
  queryMock.mockImplementation(((sql: string) =>
    Promise.resolve(
      /JOIN app\.application_record_schema/.test(sql)
        ? { rows: [{ db_schema: 'app1', collection: 'kunden', fields: [], key_field: null }] }
        : { rows: rows(n), rowCount: n }
    )) as never);
}

/** The bound values of the record query (not of the resolution). */
function leseWerte(): unknown[] {
  const call = queryMock.mock.calls.find((c) => String(c[0]).includes('FROM "app1"."kunden"'));
  return (call?.[1] ?? []) as unknown[];
}

describe('record-Quelle: Kappung', () => {
  it('fordert eine Zeile mehr an, als sie liefert', async () => {
    bestand(10);
    const handler = getDataSourceHandler('record')!;

    await handler(
      { type: 'record', collection: 'kunden', limit: 10 },
      { context: ctx(), isAdmin: false, collectDebug: false, enforceReadOnly: false, bypassCache: false }
    );

    // The bound LIMIT value is 11, not 10 — otherwise “exactly full” could not be told apart from
    // “truncated”.
    expect(leseWerte()).toContain(11);
  });

  it('meldet die Kappung im Debug-Kanal und liefert genau die angeforderte Zahl', async () => {
    bestand(11);
    const handler = getDataSourceHandler('record')!;

    const result = await handler(
      { type: 'record', collection: 'kunden', limit: 10 },
      { context: ctx(), isAdmin: false, collectDebug: true, enforceReadOnly: false, bypassCache: false }
    );

    expect(result.rows).toHaveLength(10); // the extra row is a probe, not payload
    expect(result.debug?.truncated).toBe(true);
    expect(result.debug?.rowCount).toBe(10);
  });

  it('meldet nichts, wenn der Bestand in die Grenze passt', async () => {
    bestand(4);
    const handler = getDataSourceHandler('record')!;

    const result = await handler(
      { type: 'record', collection: 'kunden', limit: 10 },
      { context: ctx(), isAdmin: false, collectDebug: true, enforceReadOnly: false, bypassCache: false }
    );

    expect(result.rows).toHaveLength(4);
    expect(result.debug?.truncated).toBeUndefined();
  });

  it('greift auch ohne konfiguriertes Limit — dort sitzt die stille Grenze', async () => {
    bestand(3);
    const handler = getDataSourceHandler('record')!;

    await handler(
      { type: 'record', collection: 'kunden' },
      { context: ctx(), isAdmin: false, collectDebug: false, enforceReadOnly: false, bypassCache: false }
    );

    expect(leseWerte()).toContain(RECORD_DEFAULT_LIMIT + 1);
  });
});
