import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ContextTree } from '@morfira/types';

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const runSkillMacroMock = vi.fn();
vi.mock('../services/ai/skill-runtime.js', () => ({ runSkillMacro: runSkillMacroMock }));

const { macroToToolDef, macroToTool, listSkillMacros } = await import('../services/ai/skill-tools.js');
type SkillMacroRow = import('../services/ai/skill-tools.js').SkillMacroRow;
type RuntimeAgentContext = import('../services/ai/skill-tools.js').RuntimeAgentContext;

beforeEach(() => {
  queryMock.mockReset();
  runSkillMacroMock.mockReset();
});

const macro: SkillMacroRow = {
  typeKey: 'geocode_address',
  label: 'Geocode',
  description: 'Resolve an address to coordinates',
  params: [
    { key: 'address', label: 'Address' },
    { key: 'limit', label: 'Max results', default: '1' },
  ],
  skillKey: 'geocode-plugin',
};

describe('macroToToolDef (AL8)', () => {
  it('derives a string-typed JSON schema; only params without a default are required', () => {
    const def = macroToToolDef(macro);
    expect(def.name).toBe('geocode_address');
    expect(def.description).toContain('Resolve an address');
    expect(def.description).toContain('(Skill: geocode-plugin)');
    expect(def.input_schema.properties).toEqual({
      address: { type: 'string', description: 'Address' },
      limit: { type: 'string', description: 'Max results' },
    });
    expect((def.input_schema as { required?: string[] }).required).toEqual(['address']);
  });

  it('omits `required` entirely when every param has a default', () => {
    const def = macroToToolDef({ ...macro, params: [{ key: 'x', label: 'X', default: '0' }] });
    expect((def.input_schema as { required?: string[] }).required).toBeUndefined();
  });
});

describe('macroToTool handler (AL8)', () => {
  it('coerces tool inputs to string macro params and delegates to runSkillMacro', async () => {
    runSkillMacroMock.mockResolvedValue({ status: 'success', output: { lat: 1 }, vars: {} });
    const tool = macroToTool(macro);
    const ctx: RuntimeAgentContext = {
      appId: 7,
      username: 'editor',
      isAdmin: false,
      context: {} as ContextTree,
      dryRun: true,
    };
    const out = await tool.handler({ address: 'Berlin', limit: 5 }, ctx);

    expect(runSkillMacroMock).toHaveBeenCalledWith(
      expect.objectContaining({
        appId: 7,
        macroType: 'geocode_address',
        params: { address: 'Berlin', limit: '5' }, // numbers coerced to strings
        username: 'editor',
        isAdmin: false,
        dryRun: true,
      })
    );
    expect(JSON.parse(out)).toMatchObject({ status: 'success' });
  });

  it('skips undefined inputs (optional params)', async () => {
    runSkillMacroMock.mockResolvedValue({ status: 'success', vars: {} });
    const tool = macroToTool(macro);
    await tool.handler({ address: 'Berlin' }, {
      appId: 1,
      username: 'u',
      isAdmin: false,
      context: {} as ContextTree,
    });
    expect(runSkillMacroMock.mock.calls[0]![0].params).toEqual({ address: 'Berlin' });
  });
});

describe('listSkillMacros (AL8)', () => {
  it('only loads macros from active skills (created_by = skill:<key>) and maps the rows', async () => {
    queryMock.mockResolvedValue({
      rows: [
        {
          type_key: 'geocode_address',
          label: 'Geocode',
          description: null,
          params: [{ key: 'address', label: 'Address' }],
          skill_key: 'geocode-plugin',
        },
      ],
      rowCount: 1,
    });
    const macros = await listSkillMacros();
    const sql = queryMock.mock.calls[0]![0] as string;
    expect(sql).toContain("s.status = 'active'");
    expect(sql).toContain("'skill:' || s.key");
    expect(macros).toEqual([
      {
        typeKey: 'geocode_address',
        label: 'Geocode',
        description: null,
        params: [{ key: 'address', label: 'Address' }],
        skillKey: 'geocode-plugin',
      },
    ]);
  });
});
