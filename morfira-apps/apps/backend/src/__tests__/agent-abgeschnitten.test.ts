import { describe, it, expect, vi, beforeEach } from 'vitest';

const createMessageMock = vi.fn();
const queryMock = vi.fn();

vi.mock('../services/ai/llm-client.js', () => ({
  createMessage: createMessageMock,
  isAiConfigured: () => true,
}));
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
vi.mock('../services/ai/builder-validate.js', () => ({
  snapshotApp: vi.fn().mockResolvedValue(null),
  validateBuiltApp: vi.fn().mockResolvedValue([]),
  findBuildIssues: vi.fn().mockReturnValue([]),
  repairInstruction: vi.fn().mockReturnValue('repair'),
}));

const { runAgent, ABGESCHNITTEN_HINWEIS } = await import('../services/ai/agent.js');

function toolUseMsg(name: string, input: unknown, extra: Record<string, unknown> = {}) {
  return {
    text: '',
    toolCalls: [{ id: 't1', name, input }],
    raw: [{ type: 'tool_use', id: 't1', name, input }],
    ...extra,
  };
}
function textMsg(text: string) {
  return { text, toolCalls: [], raw: [{ type: 'text', text }] };
}

/**
 * ADR 0271, roofer demo D3: a turn that ended at the output limit let the run end silently with an
 * empty answer — without a change, without a reason. Now it is discarded, the agent gets
 * a hint, and only a second truncated turn in a row ends the run with a reason.
 */
describe('Abgeschnittene Züge', () => {
  beforeEach(() => {
    createMessageMock.mockReset();
    queryMock.mockReset();
    queryMock.mockResolvedValue({ rows: [], rowCount: 0 });
  });

  it('führt keinen Aufruf eines abgeschnittenen Zugs aus und gibt eine zweite Chance', async () => {
    // The history is a growing array — capture what the turn saw at the call.
    const gesehen: Array<Array<{ role: string; text?: string }>> = [];
    const antworten = [
      toolUseMsg('list_pages', { appId: 203 }, { truncated: true }),
      textMsg('fertig'),
    ];
    createMessageMock.mockImplementation((p: { messages: Array<{ role: string }> }) => {
      gesehen.push([...p.messages]);
      return Promise.resolve(antworten.shift());
    });

    const res = await runAgent([{ role: 'user', content: 'x' }], { appId: 203, username: 'admin' });

    expect(res.toolCalls).toHaveLength(0);
    expect(res.reply).toBe('fertig');
    expect(res.stopReason).toBeUndefined();
    // The second turn sees the hint — and not the discarded turn.
    const zweiter = gesehen[1] ?? [];
    expect(zweiter.at(-1)).toEqual({ role: 'user', text: ABGESCHNITTEN_HINWEIS });
    expect(zweiter.some((m) => m.role === 'assistant')).toBe(false);
  });

  it('endet nach zwei abgeschnittenen Zügen in Folge mit Grund statt leer', async () => {
    createMessageMock.mockResolvedValue(textMsg(''));
    createMessageMock
      .mockResolvedValueOnce({ ...textMsg(''), truncated: true })
      .mockResolvedValueOnce({ ...textMsg(''), truncated: true });

    const res = await runAgent([{ role: 'user', content: 'x' }], { appId: 203, username: 'admin' });

    expect(res.stopReason).toBe('output_limit');
    expect(res.reply).toContain('output limit');
    expect(res.reply).toContain('Nothing was changed');
    expect(createMessageMock).toHaveBeenCalledTimes(2);
  });

  it('zählt nur Folgen: ein normaler Zug dazwischen setzt zurück', async () => {
    createMessageMock
      .mockResolvedValueOnce({ ...textMsg(''), truncated: true })
      .mockResolvedValueOnce(toolUseMsg('list_pages', { appId: 203 }))
      .mockResolvedValueOnce({ ...textMsg(''), truncated: true })
      .mockResolvedValueOnce(textMsg('fertig'));

    const res = await runAgent([{ role: 'user', content: 'x' }], { appId: 203, username: 'admin' });

    expect(res.stopReason).toBeUndefined();
    expect(res.reply).toBe('fertig');
    expect(res.toolCalls.map((c) => c.name)).toEqual(['list_pages']);
  });
});
