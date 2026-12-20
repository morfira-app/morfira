import { describe, it, expect, vi, beforeEach } from 'vitest';
import { setAppVariablesSchema, appVariableSchema } from '@morfira/zod-schemas';

const queryMock = vi.fn();

vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { loadAppVariables, applyAppVariables } = await import('../services/app-variables.js');
const { buildSystemContextTree } = await import('../services/context.js');

describe('setAppVariablesSchema', () => {
  it('accepts UPPER_SNAKE keys with values', () => {
    const r = setAppVariablesSchema.safeParse({
      variables: [{ key: 'REPORT_TITLE', value: 'Hi' }, { key: 'PLANT', value: '050' }],
    });
    expect(r.success).toBe(true);
  });

  it('rejects lowercase / invalid keys', () => {
    expect(appVariableSchema.safeParse({ key: 'lower', value: 'x' }).success).toBe(false);
    expect(appVariableSchema.safeParse({ key: '1ABC', value: 'x' }).success).toBe(false);
  });

  it('rejects reserved keys', () => {
    expect(appVariableSchema.safeParse({ key: 'APP_ID', value: 'x' }).success).toBe(false);
    expect(appVariableSchema.safeParse({ key: 'APP_NAME', value: 'x' }).success).toBe(false);
    expect(appVariableSchema.safeParse({ key: 'APP_SLUG', value: 'x' }).success).toBe(false);
  });

  it('rejects duplicate keys in the set', () => {
    const r = setAppVariablesSchema.safeParse({
      variables: [{ key: 'A', value: '1' }, { key: 'A', value: '2' }],
    });
    expect(r.success).toBe(false);
  });
});

describe('loadAppVariables', () => {
  beforeEach(() => queryMock.mockReset());

  it('returns a key→value map and skips reserved keys defensively', async () => {
    queryMock.mockResolvedValueOnce({
      rows: [
        { key: 'REPORT_TITLE', value: 'Monthly' },
        { key: 'APP_NAME', value: 'should-be-skipped' },
      ],
    });
    const vars = await loadAppVariables(1);
    expect(vars).toEqual({ REPORT_TITLE: 'Monthly' });
  });

  it('returns {} for an invalid appId without querying', async () => {
    expect(await loadAppVariables(0)).toEqual({});
    expect(queryMock).not.toHaveBeenCalled();
  });
});

describe('applyAppVariables', () => {
  beforeEach(() => queryMock.mockReset());

  it('merges variables into the app scope, keeping APP_ID/APP_NAME', async () => {
    queryMock.mockResolvedValueOnce({ rows: [{ key: 'PLANT', value: '050' }] });
    const ctx = buildSystemContextTree({ appId: 7, appName: 'Demo', username: 'tester' });
    await applyAppVariables(ctx, 7);
    expect(ctx.app['PLANT']).toBe('050');
    expect(ctx.app.APP_ID).toBe(7);
    expect(ctx.app.APP_NAME).toBe('Demo');
  });

  it('setzt das Kürzel der App als APP_SLUG — auch ohne eine einzige Variable', async () => {
    // Without variables the join returns exactly one row with `key = null`; the abbreviation must
    // still arrive, otherwise jump targets `/${app.APP_SLUG}/…` in an app without
    // variables would point literally at the placeholder.
    queryMock.mockResolvedValueOnce({ rows: [{ slug: 'wissen', key: null, value: null }] });
    const ctx = buildSystemContextTree({ appId: 7, username: 'tester' });
    await applyAppVariables(ctx, 7);
    expect(ctx.app.APP_SLUG).toBe('wissen');
    expect(Object.keys(ctx.app)).not.toContain('null');
    expect(queryMock).toHaveBeenCalledTimes(1);
  });

  it('lässt eine Variable namens APP_SLUG das Kürzel nicht überschreiben', async () => {
    queryMock.mockResolvedValueOnce({
      rows: [{ slug: 'wissen', key: 'APP_SLUG', value: 'fremd' }],
    });
    const ctx = buildSystemContextTree({ appId: 7, username: 'tester' });
    await applyAppVariables(ctx, 7);
    expect(ctx.app.APP_SLUG).toBe('wissen');
  });

  it('never throws on a DB error (failure-tolerant)', async () => {
    queryMock.mockRejectedValueOnce(new Error('db down'));
    const ctx = buildSystemContextTree({ appId: 7, username: 'tester' });
    await expect(applyAppVariables(ctx, 7)).resolves.toBeUndefined();
  });
});
