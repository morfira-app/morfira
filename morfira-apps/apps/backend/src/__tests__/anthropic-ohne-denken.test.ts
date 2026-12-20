import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * ADR 0492 (model runs 2026-11-20, F2): the test bench's image verdict ran into its output limit with Claude Sonnet 5.5 in
 * 25 of 27 cases — the model thinks adaptively by default, and the thinking blocks
 * count toward `max_tokens`. Two promises of the driver:
 *
 * 1. `denken: 'aus'` sends, per model, the setting that really turns thinking off (Sonnet 5.5:
 *    `between_tools`, because `disabled` is a 400 there) — and without `denken` the request stays as it
 *    was.
 * 2. A response that ends at `max_tokens` reports itself as `truncated` instead of silently
 *    passing as text.
 */

const sdk = vi.hoisted(() => ({
  anfragen: [] as Array<Record<string, unknown>>,
  antwort: null as unknown,
}));

vi.mock('@anthropic-ai/sdk', () => ({
  default: class {
    messages = {
      create: (params: Record<string, unknown>) => {
        sdk.anfragen.push(params);
        return Promise.resolve(sdk.antwort);
      },
      stream: (params: Record<string, unknown>) => {
        sdk.anfragen.push(params);
        return { on: () => undefined, finalMessage: () => Promise.resolve(sdk.antwort) };
      },
    };
  },
}));

const { createAnthropicProvider, ohneDenken } =
  await import('../services/ai/providers/anthropic.js');

const antwort = (stop_reason: string) => ({
  content: [{ type: 'text', text: '{"pflicht":' }],
  stop_reason,
  usage: { input_tokens: 10, output_tokens: 3000 },
});

beforeEach(() => {
  sdk.anfragen = [];
  sdk.antwort = antwort('end_turn');
});

describe('ohneDenken — je Modell die Einstellung, die die API annimmt', () => {
  it.each([
    ['claude-sonnet-5-5', { thinking: { type: 'between_tools' } }],
    ['anthropic/claude-sonnet-5-5', { thinking: { type: 'between_tools' } }],
    ['claude-sonnet-5', { thinking: { type: 'disabled' } }],
    ['claude-opus-5', { thinking: { type: 'disabled' } }],
    ['claude-haiku-5-5', { thinking: { type: 'disabled' } }],
    // Thinking cannot be turned off here (disabled = 400): lowest effort.
    ['claude-opus-5-5', { output_config: { effort: 'low' } }],
    ['claude-fable-5-2', { output_config: { effort: 'low' } }],
    // Without a setting these do not think anyway — send nothing.
    ['claude-opus-4-8', {}],
    ['claude-haiku-4-5', {}],
    ['claude-3-7-sonnet-20250219', {}],
    ['ein-unbekanntes-modell', {}],
  ])('%s', (modell, erwartet) => {
    expect(ohneDenken(modell)).toEqual(erwartet);
  });
});

describe('createChatMessage', () => {
  it('mit `denken: aus` geht bei Sonnet 5.5 `between_tools` hinaus, ohne weiteres Feld im Objekt', async () => {
    const p = createAnthropicProvider({ apiKey: 'sk-test' });
    await p.createChatMessage({
      system: 's',
      messages: [{ role: 'user', content: 'x' }],
      maxTokens: 8000,
      model: 'claude-sonnet-5-5',
      denken: 'aus',
    });
    expect(sdk.anfragen[0]).toMatchObject({ max_tokens: 8000 });
    expect(sdk.anfragen[0]!['thinking']).toEqual({ type: 'between_tools' });
    // `between_tools` only up to effort `high` (default) — the driver sets nothing higher.
    expect(sdk.anfragen[0]).not.toHaveProperty('output_config');
  });

  it('ohne `denken` denkt ein Chat nicht (ADR 0496) — die Grenzen der Aufrufer rechnen ohne Denkblöcke', async () => {
    const p = createAnthropicProvider({ apiKey: 'sk-test' });
    await p.createChatMessage({
      system: 's',
      messages: [{ role: 'user', content: 'x' }],
      model: 'claude-sonnet-5-5',
    });
    expect(sdk.anfragen[0]!['thinking']).toEqual({ type: 'between_tools' });
    await p.createChatStream!(
      { system: 's', messages: [{ role: 'user', content: 'x' }], model: 'claude-haiku-5-5' },
      () => undefined
    );
    expect(sdk.anfragen[1]!['thinking']).toEqual({ type: 'disabled' });
    // A model up to 4.8 still gets nothing — it does not think without a setting anyway.
    await p.createChatMessage({
      system: 's',
      messages: [{ role: 'user', content: 'x' }],
      model: 'claude-opus-4-8',
    });
    expect(sdk.anfragen[2]).not.toHaveProperty('thinking');
    expect(sdk.anfragen[2]).not.toHaveProperty('output_config');
  });

  it('`denken: modell` lässt die Vorgabe des Modells (kein thinking, kein output_config)', async () => {
    const p = createAnthropicProvider({ apiKey: 'sk-test' });
    await p.createChatMessage({
      system: 's',
      messages: [{ role: 'user', content: 'x' }],
      model: 'claude-sonnet-5-5',
      denken: 'modell',
    });
    expect(sdk.anfragen[0]).not.toHaveProperty('thinking');
    expect(sdk.anfragen[0]).not.toHaveProperty('output_config');
  });

  it('eine Antwort, die an `max_tokens` endet, meldet sich als abgeschnitten', async () => {
    const p = createAnthropicProvider({ apiKey: 'sk-test' });
    sdk.antwort = antwort('max_tokens');
    const r = await p.createChatMessage({
      system: 's',
      messages: [{ role: 'user', content: 'x' }],
    });
    expect(r.truncated).toBe(true);
    sdk.antwort = antwort('end_turn');
    expect(
      (await p.createChatMessage({ system: 's', messages: [{ role: 'user', content: 'x' }] }))
        .truncated
    ).toBeUndefined();
  });

  it('der Strom meldet das Abschneiden ebenso', async () => {
    const p = createAnthropicProvider({ apiKey: 'sk-test' });
    sdk.antwort = antwort('max_tokens');
    const r = await p.createChatStream!(
      { system: 's', messages: [{ role: 'user', content: 'x' }], denken: 'aus' },
      () => undefined
    );
    expect(r.truncated).toBe(true);
  });
});
