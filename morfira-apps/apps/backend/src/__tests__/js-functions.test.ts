import { describe, it, expect, vi, beforeEach } from 'vitest';

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { hashCode, upsertJsFunction, runJsFunction } = await import('../services/js-functions.js');

/**
 * Contract of the stored computation rules (ADR 0068).
 *
 * The core is not the storage but **what must not be stored** and **what must not run**: code
 * without `transform`, overlong sources, nonsensical time limits, disabled functions. Each of these
 * limits is the precondition for the step to fail deterministically instead of silently doing
 * something wrong.
 */

const OK_CODE = 'function transform(input) { return input.a + input.b }';

beforeEach(() => {
  queryMock.mockReset().mockResolvedValue({ rows: [], rowCount: 0 });
});

describe('hashCode', () => {
  it('is stable for the same source', () => {
    expect(hashCode(OK_CODE)).toBe(hashCode(OK_CODE));
  });

  it('changes with the source (that is what makes it an audit trail)', () => {
    expect(hashCode(OK_CODE)).not.toBe(hashCode(OK_CODE + ' '));
  });

  it('is a full sha-256 hex digest', () => {
    expect(hashCode(OK_CODE)).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('upsertJsFunction — Grenzen', () => {
  const save = (code: string, extra: Record<string, unknown> = {}) =>
    upsertJsFunction(1, { name: 'calc', code, ...extra }, 'admin');

  it('rejects code without a transform function', async () => {
    await expect(save('const x = 1;')).rejects.toThrow(/transform/);
  });

  it('accepts a normal transform', async () => {
    queryMock.mockResolvedValueOnce({ rows: [{ id: 1, name: 'calc', code_hash: 'x' }] });
    await expect(save(OK_CODE)).resolves.toBeDefined();
  });

  it('rejects oversized source (a calculation is not a program)', async () => {
    await expect(save(`function transform(){}\n// ${'x'.repeat(70_000)}`)).rejects.toThrow(/exceeds/);
  });

  it('rejects a timeout outside the allowed range', async () => {
    await expect(save(OK_CODE, { timeoutMs: 5 })).rejects.toThrow(/timeoutMs/);
    await expect(save(OK_CODE, { timeoutMs: 60_000 })).rejects.toThrow(/timeoutMs/);
  });

  it('rejects a non-integer timeout', async () => {
    await expect(save(OK_CODE, { timeoutMs: 100.5 })).rejects.toThrow(/timeoutMs/);
  });

  it('stores the hash of exactly the saved source', async () => {
    queryMock.mockResolvedValueOnce({ rows: [{ id: 1 }] });
    await save(OK_CODE);
    const params = queryMock.mock.calls[0]![1] as unknown[];
    expect(params).toContain(hashCode(OK_CODE));
  });
});

describe('runJsFunction — Gates', () => {
  it('fails clearly when the function does not exist', async () => {
    await expect(runJsFunction(1, 'fehlt', {})).rejects.toThrow(/not found/);
  });

  it('refuses to run an inactive function (the quick lever when it turns out wrong)', async () => {
    queryMock.mockResolvedValueOnce({
      rows: [{ name: 'calc', code: OK_CODE, code_hash: 'h', timeout_ms: 1000, is_active: false }],
    });
    await expect(runJsFunction(1, 'calc', {})).rejects.toThrow(/inactive/);
  });

  it('runs an active function and reports which version calculated', async () => {
    const hash = hashCode(OK_CODE);
    queryMock.mockResolvedValueOnce({
      rows: [{ name: 'calc', code: OK_CODE, code_hash: hash, timeout_ms: 1000, is_active: true }],
    });
    const r = await runJsFunction(1, 'calc', { a: 2, b: 3 });
    expect(r).toMatchObject({ ok: true, value: 5, codeHash: hash });
  }, 20_000);
});
