import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ContextTree } from '@morfira/types';

const clientQuery = vi.fn().mockResolvedValue({ rows: [], rowCount: 0 });
const fakeClient = { query: clientQuery, release: vi.fn() };
const connectMock = vi.fn().mockResolvedValue(fakeClient);
vi.mock('../db/pool.js', () => ({
  pool: {
    query: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }),
    connect: connectMock,
    on: vi.fn(),
  },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const auditMock = vi.fn().mockResolvedValue(undefined);
vi.mock('../services/audit-service.js', () => ({ audit: auditMock, logAudit: auditMock }));

// Control the macro execution directly (its own enforcement is covered in macro-steps.test.ts).
// Since ADR 0184 the runner calls `executeMacro` instead of the registered handler — only so can it
// say that the params are values.
const macroHandler = vi.fn();
vi.mock('../services/actions/registry.js', () => ({
  registerStep: vi.fn(),
  getStepHandler: () => undefined,
}));
vi.mock('../services/actions/macro-steps.js', () => ({ executeMacro: macroHandler }));

const { runSkillMacro } = await import('../services/ai/skill-runtime.js');

const baseOpts = {
  appId: 3,
  macroType: 'geocode_address',
  params: { address: 'Berlin' },
  context: {} as ContextTree,
  isAdmin: false,
  username: 'editor',
};

beforeEach(() => {
  clientQuery.mockClear();
  connectMock.mockClear();
  auditMock.mockClear();
  macroHandler.mockReset();
});

describe('runSkillMacro (AL8)', () => {
  it('commits a successful run and audits the invocation', async () => {
    macroHandler.mockResolvedValue({ output: { lat: 52.5 } });
    const result = await runSkillMacro(baseOpts);

    expect(result.status).toBe('success');
    expect(result.output).toEqual({ lat: 52.5 });
    const sqls = clientQuery.mock.calls.map((c) => c[0]);
    expect(sqls).toContain('BEGIN');
    expect(sqls).toContain('COMMIT');
    expect(sqls).not.toContain('ROLLBACK');
    expect(auditMock).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'invoke',
        objectType: 'skill',
        objectId: 'geocode_address',
      })
    );
  });

  it('rolls back instead of committing on dry-run (R4)', async () => {
    macroHandler.mockResolvedValue({ output: null });
    await runSkillMacro({ ...baseOpts, dryRun: true });
    const sqls = clientQuery.mock.calls.map((c) => c[0]);
    expect(sqls).toContain('BEGIN');
    expect(sqls).toContain('ROLLBACK');
    expect(sqls).not.toContain('COMMIT');
    expect(auditMock).toHaveBeenCalledWith(
      expect.objectContaining({
        after: expect.objectContaining({ dryRun: true, status: 'success' }),
      })
    );
  });

  it('returns status:error (no throw) and rolls back when the macro handler fails', async () => {
    macroHandler.mockRejectedValue(new Error("skill step lacks capability 'data:write:customers'"));
    const result = await runSkillMacro(baseOpts);

    expect(result.status).toBe('error');
    expect(result.error).toMatch(/lacks capability/);
    expect(clientQuery.mock.calls.map((c) => c[0])).toContain('ROLLBACK');
    expect(auditMock).toHaveBeenCalledWith(
      expect.objectContaining({ after: expect.objectContaining({ status: 'error' }) })
    );
    expect(fakeClient.release).toHaveBeenCalled();
  });
});
