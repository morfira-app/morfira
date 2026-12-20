import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ContextTree } from '@morfira/types';

const queryMock = vi.fn();

vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

// Importing both registers the core (`set_variable`) and the generic `macro` handler.
await import('../services/actions/steps.js');
const { clearMacroCache } = await import('../services/actions/macro-steps.js');
const { getStepHandler } = await import('../services/actions/registry.js');

function makeCtx(): {
  context: ContextTree;
  vars: Record<string, unknown>;
  isAdmin: boolean;
  dryRun: boolean;
  signal: AbortSignal;
  client: { query: ReturnType<typeof vi.fn> };
  events: unknown[];
  notifications: unknown[];
  artifacts: unknown[];
  invokeStack: number[];
} {
  const vars: Record<string, unknown> = {};
  return {
    context: {
      params: {},
      page: { PAGE_ID: 0, elements: {} },
      user: {},
      app: { APP_ID: 1, APP_NAME: '' },
      flow: {},
      sys: {},
      vars,
    } as unknown as ContextTree,
    vars,
    isAdmin: false,
    dryRun: false,
    signal: new AbortController().signal,
    client: { query: vi.fn() },
    events: [],
    notifications: [],
    artifacts: [],
    invokeStack: [1],
  };
}

beforeEach(() => {
  queryMock.mockReset();
  clearMacroCache();
});

describe('macro runtime step (G7 v2)', () => {
  it('exposes params as vars and runs the body core steps linearly', async () => {
    // Manifest: declares a `greeting` param, body sets vars.x = ${vars.greeting}.
    queryMock.mockResolvedValueOnce({
      rows: [
        {
          type_key: 'greet',
          params: [{ key: 'greeting', label: 'Greeting' }],
          body: [{ type: 'set_variable', key: 'x', value: '${vars.greeting}' }],
        },
      ],
    });

    const handler = getStepHandler('macro');
    expect(handler).toBeDefined();
    const ctx = makeCtx();
    await handler!(
      { type: 'macro', macroType: 'greet', params: { greeting: 'hi' }, onError: 'abort' } as never,
      ctx as never
    );

    expect(ctx.vars['greeting']).toBe('hi');
    expect(ctx.vars['x']).toBe('hi');
  });

  it('throws for an unknown macro type', async () => {
    queryMock.mockResolvedValueOnce({ rows: [] });
    const handler = getStepHandler('macro');
    const ctx = makeCtx();
    await expect(
      handler!(
        { type: 'macro', macroType: 'nope', params: {}, onError: 'abort' } as never,
        ctx as never
      )
    ).rejects.toThrow(/unknown macro/);
  });
});

describe('macro capability enforcement (Skill, AL3)', () => {
  /** Route loadManifests vs. loadSkillGrants by SQL so the order doesn't matter. */
  function primeSkillMacro(body: unknown[], grants: string[]) {
    queryMock.mockImplementation(async (sql: string) => {
      if (sql.includes('action_step_type_manifest')) {
        return {
          rows: [
            {
              type_key: 'archive',
              params: [{ key: 'id', label: 'ID' }],
              body,
              created_by: 'skill:demo', // skill-owned ⇒ capability-gated
            },
          ],
        };
      }
      if (sql.includes('skill_grant')) {
        return { rows: grants.map((capability) => ({ key: 'demo', capability })) };
      }
      return { rows: [] };
    });
  }

  it('a skill-owned macro step without the matching grant fails (status:error path)', async () => {
    primeSkillMacro(
      [{ type: 'upsert_record', collection: 'customers', data: { archived: true } }],
      ['seam:register:action-step-macro'] // no data:write:customers
    );
    const handler = getStepHandler('macro');
    await expect(
      handler!(
        { type: 'macro', macroType: 'archive', params: { id: '7' }, onError: 'abort' } as never,
        makeCtx() as never
      )
    ).rejects.toThrow(/lacks capability/);
  });

  it('runs a skill-owned macro whose body stays within its grants', async () => {
    primeSkillMacro(
      [{ type: 'set_variable', key: 'x', value: '${vars.id}' }], // needs no capability
      ['seam:register:action-step-macro']
    );
    const ctx = makeCtx();
    await getStepHandler('macro')!(
      { type: 'macro', macroType: 'archive', params: { id: '7' }, onError: 'abort' } as never,
      ctx as never
    );
    expect(ctx.vars['x']).toBe('7');
  });
});
