import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * Dependent filters over a `record` source (ADR 0260): a field's value pool applies under
 * the **other** header filters. The field's own filter does not count — otherwise the selection would offer only
 * the chosen value and could no longer be loosened.
 */

const query = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: (...args: unknown[]) => query(...args), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
vi.mock('../services/records/collection-table.js', () => ({
  resolveCollectionTable: vi.fn().mockResolvedValue({ ident: '"filme"."filme"' }),
  recordSource: () => '(SELECT … FROM "filme"."filme" x)',
}));

const { queryRecordDistinctValues } = await import('../services/records/record-page.js');

const OPTS = {
  allowedFields: ['disk', 'kategorie', 'titel'],
  fields: ['disk', 'kategorie'],
  valueLimit: 500,
  limit: 0,
  offset: 0,
};

beforeEach(() => {
  query.mockReset();
  query.mockResolvedValue({ rows: [] });
});

describe('queryRecordDistinctValues mit gesetzten Filtern', () => {
  it('je Feld gelten die übrigen Filter, nie der eigene', async () => {
    await queryRecordDistinctValues(1, 'filme', {
      ...OPTS,
      filters: [
        { field: 'kategorie', value: 'Musik' },
        { field: 'titel', value: 'Live' },
      ],
    });
    const [disk, kategorie] = query.mock.calls as [[string, unknown[]], [string, unknown[]]];
    // “disk” is narrowed by category and title …
    expect(disk[1]).toEqual(expect.arrayContaining(['%Musik%', '%Live%']));
    // … “kategorie” only by the title — its own filter is missing.
    expect(kategorie[1]).toContain('%Live%');
    expect(kategorie[1]).not.toContain('%Musik%');
  });

  it('ohne Filter bleibt es beim vollen Vorrat', async () => {
    await queryRecordDistinctValues(1, 'filme', OPTS);
    for (const [sql] of query.mock.calls as [string][]) expect(sql).not.toContain('ILIKE');
  });
});
