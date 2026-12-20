import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { PoolClient } from 'pg';
import {
  aiClassifyStepSchema,
  aiExtractStepSchema,
  aiSummarizeStepSchema,
} from '@morfira/zod-schemas';

const createChatMessageMock = vi.fn();

vi.mock('../services/ai/llm-client.js', () => ({
  createChatMessage: createChatMessageMock,
  isAiConfigured: () => true,
  AI_MODEL: 'test',
}));
vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn(), connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

await import('../services/actions/steps-ai.js'); // registers the handlers
const { getStepHandler } = await import('../services/actions/registry.js');
const { buildSystemContextTree } = await import('../services/context.js');
type StepContext = import('../services/actions/types.js').StepContext;

function makeCtx(vars: Record<string, unknown>, dryRun = false): StepContext {
  const context = buildSystemContextTree({ appId: 1, username: 'tester' });
  context.vars = vars;
  return {
    context,
    vars,
    isAdmin: false,
    dryRun,
    signal: new AbortController().signal,
    client: undefined as unknown as PoolClient,
    events: [],
    notifications: [],
    artifacts: [],
    invokeStack: [1],
  };
}

/** Build a provider-neutral chat result (G2 facade contract). */
const reply = (text: string) => ({ text });

beforeEach(() => createChatMessageMock.mockReset());

describe('ai_classify (R2)', () => {
  it('merges the model categories into the rows', async () => {
    createChatMessageMock.mockResolvedValueOnce(
      reply('[{ "index": 0, "category": "Bug" }, { "index": 1, "category": "Feature" }]')
    );
    const ctx = makeCtx({ rows: [{ text: 'crash' }, { text: 'please add' }] });
    const step = aiClassifyStepSchema.parse({
      type: 'ai_classify',
      sourceKey: 'rows',
      resultKey: 'rows',
      textColumn: 'text',
      categories: ['Bug', 'Feature'],
    });
    const out = (await getStepHandler('ai_classify')!(step, ctx)).output as Array<
      Record<string, unknown>
    >;
    expect(out[0]).toEqual({ text: 'crash', category: 'Bug' });
    expect(out[1]).toEqual({ text: 'please add', category: 'Feature' });
  });

  it('tolerates a fenced JSON reply', async () => {
    createChatMessageMock.mockResolvedValueOnce(
      reply('```json\n[{ "index": 0, "category": "X" }]\n```')
    );
    const ctx = makeCtx({ rows: [{ text: 'a' }] });
    const step = aiClassifyStepSchema.parse({
      type: 'ai_classify',
      sourceKey: 'rows',
      resultKey: 'rows',
      textColumn: 'text',
      categories: ['X'],
      resultColumn: 'cat',
    });
    const out = (await getStepHandler('ai_classify')!(step, ctx)).output as Array<
      Record<string, unknown>
    >;
    expect(out[0]!['cat']).toBe('X');
  });

  it('does not call the LLM in dry-run', async () => {
    const ctx = makeCtx({ rows: [{ text: 'a' }] }, true);
    const step = aiClassifyStepSchema.parse({
      type: 'ai_classify',
      sourceKey: 'rows',
      resultKey: 'rows',
      textColumn: 'text',
      categories: ['X'],
    });
    const out = (await getStepHandler('ai_classify')!(step, ctx)).output as { would: string };
    expect(createChatMessageMock).not.toHaveBeenCalled();
    expect(out.would).toBe('ai_classify');
  });

  it('forwards the per-step model to the LLM facade (per-function model choice)', async () => {
    createChatMessageMock.mockResolvedValueOnce(reply('[{ "index": 0, "category": "Bug" }]'));
    const ctx = makeCtx({ rows: [{ text: 'crash' }] });
    const step = aiClassifyStepSchema.parse({
      type: 'ai_classify',
      sourceKey: 'rows',
      resultKey: 'rows',
      textColumn: 'text',
      categories: ['Bug'],
      model: 'mistral-local',
    });
    await getStepHandler('ai_classify')!(step, ctx);
    // The per-step model passes through; the function key ('classify') is passed as the 2nd arg,
    // the run's app as the 3rd — it also selects the LLM connection (migration 108).
    expect(createChatMessageMock).toHaveBeenCalledWith(
      expect.objectContaining({ model: 'mistral-local' }),
      'classify',
      expect.anything()
    );
  });
});

describe('ai_extract (R2)', () => {
  it('merges extracted fields into each row', async () => {
    createChatMessageMock.mockResolvedValueOnce(
      reply('[{ "index": 0, "fields": { "amount": 10, "due": "2026-01-01" } }]')
    );
    const ctx = makeCtx({ rows: [{ text: 'pay 10 by jan 1' }] });
    const step = aiExtractStepSchema.parse({
      type: 'ai_extract',
      sourceKey: 'rows',
      resultKey: 'rows',
      textColumn: 'text',
      schema: { amount: 'number', due: 'date' },
    });
    const out = (await getStepHandler('ai_extract')!(step, ctx)).output as Array<
      Record<string, unknown>
    >;
    expect(out[0]).toEqual({ text: 'pay 10 by jan 1', amount: 10, due: '2026-01-01' });
  });
});

describe('ai_summarize (R2)', () => {
  it('returns the model text as the output', async () => {
    createChatMessageMock.mockResolvedValueOnce(reply('Drei offene Tickets.'));
    const ctx = makeCtx({ rows: [{ id: 1 }, { id: 2 }, { id: 3 }] });
    const step = aiSummarizeStepSchema.parse({
      type: 'ai_summarize',
      sourceKey: 'rows',
      resultKey: 'summary',
      promptTemplate: 'Fasse zusammen',
    });
    const out = (await getStepHandler('ai_summarize')!(step, ctx)).output as string;
    expect(out).toBe('Drei offene Tickets.');
  });
});

describe('the answer language follows the person (Mehrsprachigkeit AP9)', () => {
  function ctxIn(locale: string, vars: Record<string, unknown> = {}): StepContext {
    const ctx = makeCtx(vars);
    ctx.context.sys.LOCALE = locale;
    return ctx;
  }
  const systemSent = () => (createChatMessageMock.mock.calls[0]![0] as { system: string }).system;

  it('ai_generate: the default system prompt is English and names the language of the run', async () => {
    createChatMessageMock.mockResolvedValueOnce(reply('Hallo'));
    await getStepHandler('ai_generate')!(
      { type: 'ai_generate', prompt: 'Greet', resultKey: 'r' } as never,
      ctxIn('de')
    );
    expect(systemSent()).toBe('You are a helpful assistant inside an action. Answer in German.');

    createChatMessageMock.mockReset();
    createChatMessageMock.mockResolvedValueOnce(reply('Hello'));
    await getStepHandler('ai_generate')!(
      { type: 'ai_generate', prompt: 'Greet', resultKey: 'r' } as never,
      ctxIn('en')
    );
    expect(systemSent()).toMatch(/Answer in English\.$/);
  });

  it('ai_generate: an authored system prompt stays the author’s word', async () => {
    createChatMessageMock.mockResolvedValueOnce(reply('x'));
    await getStepHandler('ai_generate')!(
      {
        type: 'ai_generate',
        prompt: 'p',
        systemPrompt: 'Schreib förmlich.',
        resultKey: 'r',
      } as never,
      ctxIn('en')
    );
    expect(systemSent()).toBe('Schreib förmlich.');
  });

  it('ai_summarize: the summary is written in the language of the run', async () => {
    createChatMessageMock.mockResolvedValueOnce(reply('Zusammenfassung'));
    const step = aiSummarizeStepSchema.parse({
      type: 'ai_summarize',
      sourceKey: 'rows',
      resultKey: 's',
      promptTemplate: 'Summarize',
    });
    await getStepHandler('ai_summarize')!(step, ctxIn('de', { rows: [{ a: 1 }] }));
    expect(systemSent()).toMatch(/^You summarize .*Answer in German\.$/);
  });
});
