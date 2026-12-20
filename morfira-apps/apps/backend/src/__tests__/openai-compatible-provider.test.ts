import { describe, it, expect, vi, beforeEach } from 'vitest';

const fetchMock = vi.fn();
vi.stubGlobal('fetch', fetchMock);

function okJson(payload: unknown) {
  return { ok: true, json: async () => payload, text: async () => '' };
}

const { createOpenAiCompatibleProvider, DEFAULT_AGENT_MAX_TOKENS } =
  await import('../services/ai/providers/openai-compatible.js');
const { AGENT_MAX_TOKENS } = await import('../services/ai/providers/anthropic.js');

// Since migration 108 the driver is a factory: the configuration belongs to the connection, not to the module.
const openAiCompatibleProvider = createOpenAiCompatibleProvider({
  baseUrl: 'http://kihub.test/v1',
});

describe('openai-compatible provider', () => {
  beforeEach(() => fetchMock.mockReset());

  it('is configured when a base URL is set', () => {
    expect(openAiCompatibleProvider.isConfigured()).toBe(true);
  });

  it('createChatMessage posts to {base}/chat/completions and returns the assistant text', async () => {
    fetchMock.mockResolvedValueOnce(
      okJson({ choices: [{ message: { role: 'assistant', content: 'Hallo aus Core' } }] })
    );

    const out = await openAiCompatibleProvider.createChatMessage({
      system: 'Du bist hilfreich.',
      messages: [{ role: 'user', content: 'Hi' }],
    });

    expect(out.text).toBe('Hallo aus Core');
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('http://kihub.test/v1/chat/completions');
    const body = JSON.parse((init as RequestInit).body as string);
    expect(body.messages[0]).toEqual({ role: 'system', content: 'Du bist hilfreich.' });
    expect(body.messages[1]).toEqual({ role: 'user', content: 'Hi' });
  });

  describe('Nachdenken abschalten (ADR 0550)', () => {
    const antwort = () => okJson({ choices: [{ message: { role: 'assistant', content: 'ok' } }] });
    const frage = { system: 's', messages: [{ role: 'user' as const, content: 'Hi' }] };
    const koerper = () =>
      JSON.parse((fetchMock.mock.calls[0]![1] as RequestInit).body as string) as Record<
        string,
        unknown
      >;

    it('ohne Angabe an der Verbindung geht kein Feld mit — ein fremder Dienst scheitert nicht daran', async () => {
      fetchMock.mockResolvedValueOnce(antwort());
      await openAiCompatibleProvider.createChatMessage(frage);
      expect(koerper()).not.toHaveProperty('reasoning_effort');
      expect(koerper()).not.toHaveProperty('chat_template_kwargs');
    });

    it('`reasoning_effort`: schickt "none" — ohne dass der Aufrufer etwas sagen muss', async () => {
      const p = createOpenAiCompatibleProvider({
        baseUrl: 'http://lokal.test/v1',
        denkenAus: 'reasoning_effort',
      });
      fetchMock.mockResolvedValueOnce(antwort());
      await p.createChatMessage(frage);
      expect(koerper()['reasoning_effort']).toBe('none');
      expect(koerper()).not.toHaveProperty('chat_template_kwargs');
    });

    it('`enable_thinking`: schickt das Feld der Vorlage', async () => {
      const p = createOpenAiCompatibleProvider({
        baseUrl: 'http://lokal.test/v1',
        denkenAus: 'enable_thinking',
      });
      fetchMock.mockResolvedValueOnce(antwort());
      await p.createChatMessage(frage);
      expect(koerper()['chat_template_kwargs']).toEqual({ enable_thinking: false });
      expect(koerper()).not.toHaveProperty('reasoning_effort');
    });

    it('wer ausdrücklich `denken: modell` verlangt, bekommt das Modell, wie es ist', async () => {
      const p = createOpenAiCompatibleProvider({
        baseUrl: 'http://lokal.test/v1',
        denkenAus: 'reasoning_effort',
      });
      fetchMock.mockResolvedValueOnce(antwort());
      await p.createChatMessage({ ...frage, denken: 'modell' });
      expect(koerper()).not.toHaveProperty('reasoning_effort');
    });

    it('der Agenten-Zug bleibt unberührt — dort entscheidet das Modell', async () => {
      const p = createOpenAiCompatibleProvider({
        baseUrl: 'http://lokal.test/v1',
        denkenAus: 'reasoning_effort',
      });
      fetchMock.mockResolvedValueOnce(antwort());
      await p.createAgentMessage({ system: 's', messages: [], tools: [] });
      expect(koerper()).not.toHaveProperty('reasoning_effort');
    });
  });

  it('createAgentMessage maps tool_calls and passes tools + raw assistant turn', async () => {
    fetchMock.mockResolvedValueOnce(
      okJson({
        choices: [
          {
            message: {
              role: 'assistant',
              content: null,
              tool_calls: [
                { id: 'c1', function: { name: 'list_pages', arguments: '{"appId":1}' } },
              ],
            },
          },
        ],
      })
    );

    const turn = await openAiCompatibleProvider.createAgentMessage({
      system: 's',
      tools: [{ name: 'list_pages', description: 'd', input_schema: { type: 'object' } }],
      messages: [{ role: 'user', text: 'list pages' }],
    });

    expect(turn.toolCalls).toEqual([{ id: 'c1', name: 'list_pages', input: { appId: 1 } }]);
    const body = JSON.parse((fetchMock.mock.calls[0]![1] as RequestInit).body as string);
    expect(body.tools[0]).toEqual({
      type: 'function',
      function: { name: 'list_pages', description: 'd', parameters: { type: 'object' } },
    });
    // The raw assistant turn is carried back verbatim for the tool round-trip.
    expect(turn.raw).toEqual({
      role: 'assistant',
      content: null,
      tool_calls: [{ id: 'c1', function: { name: 'list_pages', arguments: '{"appId":1}' } }],
    });
  });

  // ADR 0323: Via OpenRouter an agent turn got 4,096 tokens, directly at Anthropic 16,000 — the same
  // Claude turn fit on only one of the two paths (test bench R1, run 395).
  it('gibt einem Agenten-Zug ohne Angabe dieselbe Ausgabegrenze wie der Anthropic-Treiber', async () => {
    expect(DEFAULT_AGENT_MAX_TOKENS).toBe(AGENT_MAX_TOKENS);
    fetchMock.mockResolvedValueOnce(
      okJson({ choices: [{ message: { role: 'assistant', content: 'ok' } }] })
    );
    await openAiCompatibleProvider.createAgentMessage({
      system: 's',
      tools: [],
      messages: [{ role: 'user', text: 'x' }],
    });
    const body = JSON.parse((fetchMock.mock.calls[0]![1] as RequestInit).body as string);
    expect(body.max_tokens).toBe(AGENT_MAX_TOKENS);
  });

  it('nimmt die Ausgabegrenze der Verbindung, wo sie eine nennt', async () => {
    const lokal = createOpenAiCompatibleProvider({
      baseUrl: 'http://ollama.test/v1',
      agentMaxTokens: 2048,
    });
    fetchMock.mockResolvedValueOnce(
      okJson({ choices: [{ message: { role: 'assistant', content: 'ok' } }] })
    );
    await lokal.createAgentMessage({
      system: 's',
      tools: [],
      messages: [{ role: 'user', text: 'x' }],
    });
    const body = JSON.parse((fetchMock.mock.calls[0]![1] as RequestInit).body as string);
    expect(body.max_tokens).toBe(2048);
  });

  it('meldet eine an der Ausgabegrenze abgeschnittene Antwort (ADR 0271)', async () => {
    fetchMock.mockResolvedValueOnce(
      okJson({
        choices: [{ message: { role: 'assistant', content: 'halb' }, finish_reason: 'length' }],
      })
    );
    const turn = await openAiCompatibleProvider.createAgentMessage({
      system: 's',
      tools: [],
      messages: [{ role: 'user', text: 'x' }],
    });
    expect(turn.truncated).toBe(true);

    fetchMock.mockResolvedValueOnce(
      okJson({
        choices: [{ message: { role: 'assistant', content: 'ganz' }, finish_reason: 'stop' }],
      })
    );
    const ganz = await openAiCompatibleProvider.createAgentMessage({
      system: 's',
      tools: [],
      messages: [{ role: 'user', text: 'x' }],
    });
    expect(ganz).not.toHaveProperty('truncated');
  });

  it('expands toolResults into OpenAI tool messages and replays raw assistant turns', async () => {
    fetchMock.mockResolvedValueOnce(
      okJson({ choices: [{ message: { role: 'assistant', content: 'fertig' } }] })
    );

    await openAiCompatibleProvider.createAgentMessage({
      system: 's',
      tools: [],
      messages: [
        { role: 'user', text: 'go' },
        { role: 'assistant', raw: { role: 'assistant', content: null, tool_calls: [] } },
        { role: 'user', toolResults: [{ toolUseId: 'c1', content: 'result-json' }] },
      ],
    });

    const body = JSON.parse((fetchMock.mock.calls[0]![1] as RequestInit).body as string);
    // system + user + raw-assistant + tool message
    expect(body.messages).toHaveLength(4);
    expect(body.messages[3]).toEqual({ role: 'tool', tool_call_id: 'c1', content: 'result-json' });
  });

  it('throws an AppError when the provider responds non-ok', async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 500, text: async () => 'boom' });
    await expect(
      openAiCompatibleProvider.createChatMessage({
        system: 's',
        messages: [{ role: 'user', content: 'x' }],
      })
    ).rejects.toMatchObject({ statusCode: 502 });
  });

  it('gibt den Anbieterrumpf nur bereinigt weiter (ADR 0248)', async () => {
    // Verbatim the answer with which OpenRouter reported the monthly limit — including the admin link.
    const rumpf = JSON.stringify({
      error: {
        message:
          'Key limit exceeded (monthly limit). Manage it using https://openrouter.ai/workspaces/default/keys/3a40f7cd97478c899b5643f7c2916b83b3a06a67d51ffa0c29ee8016bf41135b',
        code: 403,
      },
    });
    fetchMock.mockResolvedValueOnce({ ok: false, status: 403, text: async () => rumpf });
    const fehler = await openAiCompatibleProvider
      .createChatMessage({ system: 's', messages: [{ role: 'user', content: 'x' }] })
      .catch((e) => e);
    expect(fehler).toMatchObject({ statusCode: 502, code: 'AI_PROVIDER_ERROR' });
    expect(fehler.message).toContain('Key limit exceeded (monthly limit)');
    expect(fehler.message).toContain('HTTP 403');
    expect(fehler.message).not.toMatch(/openrouter\.ai|3a40f7cd|workspaces/);
  });

  it('surfaces the gateway token usage as neutral LlmUsage', async () => {
    fetchMock.mockResolvedValueOnce(
      okJson({
        choices: [{ message: { role: 'assistant', content: 'hi' } }],
        usage: { prompt_tokens: 12, completion_tokens: 5 },
      })
    );

    const out = await openAiCompatibleProvider.createChatMessage({
      system: 's',
      messages: [{ role: 'user', content: 'x' }],
    });

    expect(out.usage).toEqual({ inputTokens: 12, outputTokens: 5 });
  });

  it('aborts with a 504 AI_TIMEOUT when the gateway does not respond in time', async () => {
    vi.useFakeTimers();
    try {
      // The mock never resolves on its own — it only rejects once the request is aborted, so the
      // request hangs until the timeout fires (the bug this guards against was an unbounded fetch).
      fetchMock.mockImplementationOnce(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) => {
            (init.signal as AbortSignal).addEventListener('abort', () =>
              reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))
            );
          })
      );
      const promise = openAiCompatibleProvider.createChatMessage({
        system: 's',
        messages: [{ role: 'user', content: 'x' }],
      });
      const assertion = expect(promise).rejects.toMatchObject({
        statusCode: 504,
        code: 'AI_TIMEOUT',
      });
      await vi.advanceTimersByTimeAsync(120_000); // AI_REQUEST_TIMEOUT_S default
      await assertion;
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('Prompt-Caching in Agenten-Schleifen (ADR 0250)', () => {
  beforeEach(() => fetchMock.mockReset());

  const verlauf = [
    { role: 'user' as const, text: 'Wie hoch war der Umsatz?' },
    {
      role: 'assistant' as const,
      raw: {
        role: 'assistant',
        content: null,
        tool_calls: [{ id: 'c1', function: { name: 'query_database', arguments: '{}' } }],
      },
    },
    { role: 'user' as const, toolResults: [{ toolUseId: 'c1', content: '{"rows":[]}' }] },
  ];

  async function gesendet(model: string, agent = true): Promise<Record<string, unknown>> {
    fetchMock.mockResolvedValueOnce(
      okJson({ choices: [{ message: { role: 'assistant', content: 'ok' } }] })
    );
    if (agent) {
      await openAiCompatibleProvider.createAgentMessage({
        model,
        system: 'Du baust Apps.',
        tools: [{ name: 't', input_schema: { type: 'object', properties: {} } }],
        messages: verlauf as never,
      });
    } else {
      await openAiCompatibleProvider.createChatMessage({
        model,
        system: 'Du bist hilfreich.',
        messages: [{ role: 'user', content: 'Hi' }],
      });
    }
    return JSON.parse((fetchMock.mock.calls[0]![1] as RequestInit).body as string);
  }

  it('markiert bei Anthropic-Modellen Systemprompt und letzte Nachricht', async () => {
    const body = await gesendet('anthropic/claude-sonnet-5');
    const msgs = body['messages'] as Array<Record<string, unknown>>;
    expect(msgs[0]).toEqual({
      role: 'system',
      content: [{ type: 'text', text: 'Du baust Apps.', cache_control: { type: 'ephemeral' } }],
    });
    expect(msgs[3]).toEqual({
      role: 'tool',
      tool_call_id: 'c1',
      content: [{ type: 'text', text: '{"rows":[]}', cache_control: { type: 'ephemeral' } }],
    });
    // In between everything stays as it was — the marker moves, it does not accumulate.
    expect(msgs[1]).toEqual({ role: 'user', content: 'Wie hoch war der Umsatz?' });
    expect(JSON.stringify(msgs.slice(1, 3))).not.toContain('cache_control');
  });

  it('lässt andere Modelle und Gateways unberührt', async () => {
    const body = await gesendet('openai/gpt-4o-mini');
    expect(JSON.stringify(body)).not.toContain('cache_control');
    fetchMock.mockReset();
    const core = await gesendet('claude-sonnet-5');
    expect(JSON.stringify(core)).not.toContain('cache_control');
  });

  it('markiert keine Einzelaufrufe — dort würde nur geschrieben, nie gelesen', async () => {
    const body = await gesendet('anthropic/claude-sonnet-5', false);
    expect(JSON.stringify(body)).not.toContain('cache_control');
  });

  it('meldet gelesene und geschriebene Cache-Tokens im Verbrauch', async () => {
    fetchMock.mockResolvedValueOnce(
      okJson({
        choices: [{ message: { role: 'assistant', content: 'ok' } }],
        usage: {
          prompt_tokens: 6828,
          completion_tokens: 5,
          cost: 0.0014372,
          prompt_tokens_details: { cached_tokens: 6816, cache_write_tokens: 0 },
        },
      })
    );
    const turn = await openAiCompatibleProvider.createAgentMessage({
      model: 'anthropic/claude-sonnet-5',
      system: 's',
      tools: [],
      messages: [{ role: 'user', text: 'x' }],
    });
    expect(turn.usage).toEqual({
      inputTokens: 6828,
      outputTokens: 5,
      cost: 0.0014372,
      currency: 'USD',
      cachedInputTokens: 6816,
    });
  });
});

describe('addUsage — Cache-Tokens über die Schritte', () => {
  it('summiert gelesene und geschriebene Cache-Tokens mit', async () => {
    const { addUsage } = await import('../services/ai/providers/usage.js');
    const summe = addUsage(
      { inputTokens: 100, outputTokens: 1, cacheWriteTokens: 90 },
      { inputTokens: 110, outputTokens: 2, cachedInputTokens: 90 }
    );
    expect(summe).toEqual({
      inputTokens: 210,
      outputTokens: 3,
      cachedInputTokens: 90,
      cacheWriteTokens: 90,
    });
  });
});
