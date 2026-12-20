import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock `pg` so we control the pooled client and can assert the transaction sequence.
const clientQuery = vi.fn();
const release = vi.fn();
const connect = vi.fn();

vi.mock('pg', () => {
  class Pool {
    connect = connect;
    query = vi.fn();
    on = vi.fn();
  }
  return { default: { Pool }, Pool };
});

const { queryReadOnly } = await import('../db/pool.js');

beforeEach(() => {
  clientQuery.mockReset();
  release.mockReset();
  connect.mockReset();
  connect.mockResolvedValue({ query: clientQuery, release });
});

describe('queryReadOnly', () => {
  it('runs the query inside a READ ONLY transaction and commits', async () => {
    clientQuery
      .mockResolvedValueOnce(undefined) // BEGIN TRANSACTION READ ONLY
      .mockResolvedValueOnce(undefined) // SET LOCAL statement_timeout
      .mockResolvedValueOnce(undefined) // SET LOCAL TIME ZONE (ADR 0408)
      .mockResolvedValueOnce({ rows: [{ n: 1 }], rowCount: 1 }) // actual query
      .mockResolvedValueOnce(undefined); // COMMIT

    const res = await queryReadOnly('SELECT 1 AS n', [], 5000);

    expect(res).toEqual({ rows: [{ n: 1 }], rowCount: 1 });
    const sqls = clientQuery.mock.calls.map((c) => c[0]);
    expect(sqls[0]).toBe('BEGIN TRANSACTION READ ONLY');
    expect(sqls[1]).toBe('SET LOCAL statement_timeout = 5000');
    // Local time (ADR 0408): `current_date` and `::date` mean the day here.
    expect(sqls[2]).toBe("SET LOCAL TIME ZONE 'Europe/Berlin'");
    expect(sqls).toContain('COMMIT');
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('rolls back and rethrows when the statement is rejected (e.g. a data-modifying CTE)', async () => {
    clientQuery
      .mockResolvedValueOnce(undefined) // BEGIN
      .mockResolvedValueOnce(undefined) // SET LOCAL
      .mockRejectedValueOnce(new Error('cannot execute DELETE in a read-only transaction')) // query
      .mockResolvedValueOnce(undefined); // ROLLBACK

    await expect(
      queryReadOnly('WITH x AS (DELETE FROM t RETURNING *) SELECT * FROM x')
    ).rejects.toThrow(/read-only transaction/);

    expect(clientQuery.mock.calls.map((c) => c[0])).toContain('ROLLBACK');
    expect(release).toHaveBeenCalledTimes(1);
  });
});
