import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * GUARD for ADR 0207: composed SQL reads through a pool of its own (`READ_DATABASE_URL`, role
 * `app_reader`). The role blocks in the database what a READ-ONLY transaction does not block —
 * `core`, secret tables, server functions (spike DB roles V4). That only helps if
 * `queryReadOnly` really takes this pool; without the variable (installation from before the split)
 * it stays the one pool.
 */

const created: { connectionString: string; connectSpy: ReturnType<typeof vi.fn> }[] = [];

vi.mock('pg', () => {
  class Pool {
    connectionString: string;
    // The spy itself: the pool's `connect` is wrapped by the row scope (ADR 0625, `row-scope.ts`).
    connectSpy = vi.fn(async () => ({
      query: vi.fn(async () => ({ rows: [{ n: 1 }], rowCount: 1 })),
      release: vi.fn(),
    }));
    connect = this.connectSpy;
    query = vi.fn();
    on = vi.fn();
    constructor(opts: { connectionString: string }) {
      this.connectionString = opts.connectionString;
      created.push(this);
    }
  }
  return { default: { Pool } };
});

beforeEach(() => {
  created.length = 0;
  vi.resetModules();
});

describe('Lese-Pool für verfasstes SQL (ADR 0207)', () => {
  it('liest über READ_DATABASE_URL, wenn sie gesetzt ist', async () => {
    process.env['DATABASE_URL'] = 'postgresql://app_rt:x@db/morfira';
    process.env['READ_DATABASE_URL'] = 'postgresql://app_reader:y@db/morfira';
    const { queryReadOnly } = await import('../db/pool.js');
    await queryReadOnly('SELECT 1');
    const leser = created.find((p) => p.connectionString.includes('app_reader'));
    const laufzeit = created.find((p) => p.connectionString.includes('app_rt'));
    expect(leser?.connectSpy).toHaveBeenCalledOnce();
    expect(laufzeit?.connectSpy).not.toHaveBeenCalled();
  });

  it('bleibt beim einen Pool ohne READ_DATABASE_URL', async () => {
    process.env['DATABASE_URL'] = 'postgresql://morfira:x@db/morfira';
    delete process.env['READ_DATABASE_URL'];
    const { queryReadOnly } = await import('../db/pool.js');
    await queryReadOnly('SELECT 1');
    expect(created).toHaveLength(1);
    expect(created[0]?.connectSpy).toHaveBeenCalledOnce();
  });
});
