import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The Anthropic connection lists its models. Without `listModels` the model selection offered only the
 * connection's default model, while OpenRouter showed all of them besides. A rejected fetch
 * goes out sanitized (ADR 0248) — the connection test calls the list first.
 */

const sdk = vi.hoisted(() => ({
  pages: [] as string[][],
  error: null as unknown,
  limits: [] as unknown[],
  antwort: null as unknown,
  anfragen: [] as Array<Record<string, unknown>>,
}));

vi.mock('@anthropic-ai/sdk', () => ({
  default: class {
    messages = {
      create: (params: Record<string, unknown>) => {
        sdk.anfragen.push(params);
        return Promise.resolve(sdk.antwort);
      },
    };
    models = {
      list: (params: { limit?: number }) => {
        sdk.limits.push(params.limit);
        return (async function* () {
          if (sdk.error) throw sdk.error;
          for (const page of sdk.pages) for (const id of page) yield { id, type: 'model' };
        })();
      },
    };
  },
}));

const { createAnthropicProvider, AGENT_MAX_TOKENS } =
  await import('../services/ai/providers/anthropic.js');
const { getLlmProviderMeta } = await import('../services/ai/providers/registry.js');

describe('Anthropic-Modellliste', () => {
  beforeEach(() => {
    sdk.pages = [];
    sdk.error = null;
    sdk.limits = [];
  });

  it('liefert alle Modelle aller Seiten in der Reihenfolge des Anbieters', async () => {
    sdk.pages = [['claude-opus-5-5', 'claude-sonnet-5-5'], ['claude-haiku-5-5']];
    const provider = createAnthropicProvider({ apiKey: 'sk-test' });
    await expect(provider.listModels!()).resolves.toEqual([
      { id: 'claude-opus-5-5', kind: 'model' },
      { id: 'claude-sonnet-5-5', kind: 'model' },
      { id: 'claude-haiku-5-5', kind: 'model' },
    ]);
    expect(sdk.limits).toEqual([100]);
  });

  it('meldet sich als auflistbar', () => {
    expect(getLlmProviderMeta('anthropic')?.canListModels).toBe(true);
  });

  it('ein abgelehnter Abruf wird zum bereinigten Anbieterfehler', async () => {
    sdk.error = Object.assign(new Error('401 invalid x-api-key sk-ant-geheim'), { status: 401 });
    const provider = createAnthropicProvider({ apiKey: 'sk-test' });
    const err = await provider.listModels!().catch((e: unknown) => e);
    expect(err).toMatchObject({ statusCode: 502, code: 'AI_PROVIDER_ERROR' });
    expect(String((err as Error).message)).not.toContain('sk-ant-geheim');
  });

  it('ohne Schlüssel gibt es nichts zu listen', async () => {
    const provider = createAnthropicProvider({});
    await expect(provider.listModels!()).rejects.toMatchObject({ code: 'AI_NOT_CONFIGURED' });
  });
});

/**
 * ADR 0271 (roofer demo D3): a turn that ends at `max_tokens` silently lost its tool calls
 * — the run ended with an empty answer. The driver now reports it as truncated.
 */
describe('Anthropic-Agentenzug an der Ausgabegrenze', () => {
  beforeEach(() => {
    sdk.anfragen = [];
  });

  it('meldet stop_reason max_tokens als abgeschnitten', async () => {
    sdk.antwort = {
      stop_reason: 'max_tokens',
      content: [{ type: 'tool_use', id: 't1', name: 'update_element', input: {} }],
      usage: { input_tokens: 10, output_tokens: 16000 },
    };
    const provider = createAnthropicProvider({ apiKey: 'sk-test' });
    const turn = await provider.createAgentMessage({ system: 's', tools: [], messages: [] });
    expect(turn.truncated).toBe(true);
    expect(turn.toolCalls).toEqual([]);
  });

  it('lässt einen normalen Zug unmarkiert und fragt mit der angehobenen Grenze', async () => {
    sdk.antwort = { stop_reason: 'end_turn', content: [{ type: 'text', text: 'fertig' }] };
    const provider = createAnthropicProvider({ apiKey: 'sk-test' });
    const turn = await provider.createAgentMessage({ system: 's', tools: [], messages: [] });
    expect(turn).not.toHaveProperty('truncated');
    expect(sdk.anfragen[0]?.['max_tokens']).toBe(AGENT_MAX_TOKENS);
    expect(AGENT_MAX_TOKENS).toBeGreaterThan(8000);
  });
});
