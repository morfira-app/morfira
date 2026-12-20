import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * ADR 0460: a 429 from Core with `BUDGET_EXCEEDED` is the exhausted budget **in Core** — not
 * throttling by the provider. Before, Apps reported “Der KI-Anbieter drosselt gerade die Anfragen”
 * (the AI provider is currently throttling requests) and sent the admin to the wrong place.
 */
const fetchMock = vi.fn();
vi.stubGlobal('fetch', fetchMock);

const { createOpenAiCompatibleProvider } =
  await import('../services/ai/providers/openai-compatible.js');
const { anbieterFehler, coreBudgetCode } = await import('../services/ai/anbieter-fehler.js');
const { isAiBudgetExhausted } = await import('../services/ai/ai-budget.js');

/** This is how Core answers (`app/core/errors.py`): `{code, message}` at the top of the body. */
function coreAntwort(status: number, body: unknown) {
  const text = JSON.stringify(body);
  return { ok: false, status, json: async () => body, text: async () => text };
}

const core = createOpenAiCompatibleProvider({ baseUrl: 'http://core-backend:8000/v1' });
const SPERRE = {
  code: 'BUDGET_EXCEEDED',
  message: "Budget for global 'global' is exhausted (cost 5.1/5.0, tokens 900/None)",
};

describe('Core-Budget statt Anbieter-Drosselung', () => {
  beforeEach(() => fetchMock.mockReset());

  it('ein 429 mit BUDGET_EXCEEDED wird AI_CORE_BUDGET_EXHAUSTED mit dem Ort der Grenze', async () => {
    fetchMock.mockResolvedValueOnce(coreAntwort(429, SPERRE));
    const fehler = await core
      .createChatMessage({ system: 's', messages: [{ role: 'user', content: 'Hi' }] })
      .then(
        () => null,
        (e: unknown) => e
      );
    expect(fehler).toMatchObject({ statusCode: 429, code: 'AI_CORE_BUDGET_EXHAUSTED' });
    const text = (fehler as Error).message;
    expect(text).toContain('The AI budget in Core is used up');
    expect(text).toContain('Whole instance › Operations › Budgets in Core');
    expect(text).not.toContain('throttling');
    // The German path lives in the key's texts, not in a parameter.
    expect(
      (fehler as { messageParams?: Record<string, unknown> }).messageParams
    ).not.toHaveProperty('where');
    // Agents end their run cleanly on it, as with their own quota.
    expect(isAiBudgetExhausted(fehler)).toBe(true);
  });

  it('auch im Strom und für das Budget eines Core-Agenten', async () => {
    fetchMock.mockResolvedValueOnce(
      coreAntwort(429, { code: 'AGENT_BUDGET_EXCEEDED', message: 'Budget for agent x' })
    );
    await expect(
      core.createChatStream!({ system: 's', messages: [{ role: 'user', content: 'Hi' }] }, () => {})
    ).rejects.toMatchObject({ code: 'AI_CORE_BUDGET_EXHAUSTED' });
  });

  it('ein anderes 429 bleibt die Drosselung, ein anderer Status bleibt Anbieterfehler', () => {
    expect(anbieterFehler(429, '{"code":"RATE_LIMITED","message":"x"}', 't')).toMatchObject({
      statusCode: 502,
      code: 'AI_PROVIDER_ERROR',
    });
    expect(anbieterFehler(429, '{"error":{"message":"slow down"}}', 't').message).toContain(
      'throttling'
    );
    // The same code with a different status is not a budget.
    expect(anbieterFehler(500, JSON.stringify(SPERRE), 't').code).toBe('AI_PROVIDER_ERROR');
    expect(coreBudgetCode('kein json')).toBeNull();
    expect(coreBudgetCode('[1]')).toBeNull();
  });
});
