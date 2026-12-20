import { describe, it, expect, vi, beforeEach } from 'vitest';

const createMessageMock = vi.fn();
const validateMock = vi.fn();
const queryMock = vi.fn();

vi.mock('../services/ai/llm-client.js', () => ({
  createMessage: createMessageMock,
  isAiConfigured: () => true,
}));
vi.mock('../services/ai/builder-validate.js', () => ({
  snapshotApp: vi.fn().mockResolvedValue(null),
  validateBuiltApp: validateMock,
  repairInstruction: (issues: Array<{ message: string }>) =>
    'FIX: ' + issues.map((i) => i.message).join('; '),
}));
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { runAgent } = await import('../services/ai/agent.js');

const toolUse = (name: string, id = 't1') => ({
  text: '',
  toolCalls: [{ id, name, input: {} }],
  raw: [{ type: 'tool_use', id, name, input: {} }],
});
const stop = (text: string) => ({ text, toolCalls: [], raw: [{ type: 'text', text }] });

beforeEach(() => {
  createMessageMock.mockReset();
  validateMock.mockReset();
  queryMock.mockReset();
  queryMock.mockResolvedValue({ rows: [], rowCount: 0 });
});

describe('runAgent self-repair (N4)', () => {
  it('validates after a mutating build and feeds issues back, then finishes clean', async () => {
    createMessageMock
      .mockResolvedValueOnce(toolUse('add_element')) // mutation
      .mockResolvedValueOnce(stop('done')) // 1st stop → validate → issue → repair
      .mockResolvedValueOnce(stop('fixed')); // 2nd stop → validate → clean
    validateMock
      .mockResolvedValueOnce([
        { kind: 'empty_page', page: 'home', message: 'leer', messageKey: 'k' },
      ])
      .mockResolvedValueOnce([]);

    const result = await runAgent(
      [{ role: 'user', content: 'build it' }],
      { appId: 1, username: 'admin' },
      undefined,
      { selfRepair: true }
    );

    expect(validateMock).toHaveBeenCalledTimes(2);
    expect(result.repairRounds).toBe(1);
    expect(result.unresolvedIssues).toEqual([]);
    expect(result.toolCalls.map((c) => c.name)).toContain('add_element');
  });

  it('stops after MAX_REPAIR_ROUNDS and returns the remaining issues', async () => {
    createMessageMock
      .mockResolvedValueOnce(toolUse('add_element'))
      .mockResolvedValueOnce(stop('a'))
      .mockResolvedValueOnce(stop('b'))
      .mockResolvedValueOnce(stop('c'));
    validateMock.mockResolvedValue([{ kind: 'dangling_ref', page: 'home', message: 'kaputt' }]);

    const result = await runAgent(
      [{ role: 'user', content: 'build' }],
      { appId: 1, username: 'admin' },
      undefined,
      { selfRepair: true }
    );

    expect(result.repairRounds).toBe(2); // MAX_REPAIR_ROUNDS
    expect(result.unresolvedIssues).toHaveLength(1);
  });

  it('does not validate when selfRepair is off (default) — regression guard', async () => {
    createMessageMock
      .mockResolvedValueOnce(toolUse('add_element'))
      .mockResolvedValueOnce(stop('ok'));
    const result = await runAgent([{ role: 'user', content: 'x' }], {
      appId: 1,
      username: 'admin',
    });
    expect(validateMock).not.toHaveBeenCalled();
    expect(result.repairRounds).toBeUndefined();
  });

  it('does not validate a non-mutating (read-only) chat', async () => {
    createMessageMock
      .mockResolvedValueOnce(toolUse('list_pages'))
      .mockResolvedValueOnce(stop('here'));
    const result = await runAgent(
      [{ role: 'user', content: 'list' }],
      { appId: 1, username: 'admin' },
      undefined,
      { selfRepair: true }
    );
    expect(validateMock).not.toHaveBeenCalled();
    expect(result.unresolvedIssues).toEqual([]);
  });
});
