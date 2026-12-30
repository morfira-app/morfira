import { describe, it, expect, vi, beforeEach } from 'vitest';

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

// Registers the Anthropic driver together with list prices (side-effect import as in the server).
const { toUsage, ANTHROPIC_LIST_PRICES } = await import('../services/ai/providers/anthropic.js');
const { kostenErmitteln, kostenAusPreis, listenpreisFuer } =
  await import('../services/ai/ai-cost.js');

/**
 * ADR 0275 (roofer demo D31): a freshly added Anthropic connection counted 16 million input tokens
 * but $0.19 — without a maintained price there were no costs, and cost limits did not see them. In
 * addition the driver did not count the cache tokens at all (`input_tokens` is only the uncached
 * remainder with Anthropic).
 */
describe('Anthropic-Zählung', () => {
  it('zählt gelesene und geschriebene Cache-Tokens in die Eingabe und weist sie aus', () => {
    expect(
      toUsage({
        input_tokens: 1_000,
        output_tokens: 500,
        cache_read_input_tokens: 20_000,
        cache_creation_input_tokens: 3_000,
      } as never)
    ).toEqual({
      inputTokens: 24_000,
      outputTokens: 500,
      cachedInputTokens: 20_000,
      cacheWriteTokens: 3_000,
    });
  });

  it('ohne Cache bleibt es bei den gemeldeten Zahlen', () => {
    expect(toUsage({ input_tokens: 10, output_tokens: 5 } as never)).toEqual({
      inputTokens: 10,
      outputTokens: 5,
    });
  });
});

describe('Listenpreis je Modell', () => {
  it('findet die exakte ID und datierte Fassungen über ihren Anfang', () => {
    expect(listenpreisFuer('anthropic', 'claude-sonnet-5-5')).toBe(
      ANTHROPIC_LIST_PRICES['claude-sonnet-5-5']
    );
    expect(listenpreisFuer('anthropic', 'claude-haiku-4-5-20251001')).toBe(
      ANTHROPIC_LIST_PRICES['claude-haiku-4-5']
    );
  });

  it('der längste Anfang gewinnt — Opus 5.5 ist nicht Opus 5', () => {
    expect(listenpreisFuer('anthropic', 'claude-opus-5-5-20270101')).toBe(
      ANTHROPIC_LIST_PRICES['claude-opus-5-5']
    );
  });

  it('rät nicht: unbekanntes Modell oder Anbieter ohne Liste ⇒ kein Preis', () => {
    expect(listenpreisFuer('anthropic', 'claude-opus-4-5-20251101')).toBeNull();
    expect(listenpreisFuer('openai-compatible', 'claude-sonnet-5-5')).toBeNull();
    expect(listenpreisFuer(undefined, 'claude-sonnet-5-5')).toBeNull();
  });
});

describe('Kosten mit Cache', () => {
  it('rechnet gelesene und geschriebene Cache-Tokens zu ihren Preisen', () => {
    const preis = ANTHROPIC_LIST_PRICES['claude-sonnet-5-5']!;
    // 10,000 full × $2 + 80,000 read × $0.10 + 10,000 written × $2.50 + 2,000 out × $10
    const kosten = kostenAusPreis(preis, 100_000, 2_000, { gelesen: 80_000, geschrieben: 10_000 });
    expect(kosten).toBeCloseTo(0.073, 6);
  });

  it('ein Preis ohne Cache-Angaben rechnet alles als Eingabe (vorsichtige Seite)', () => {
    const kosten = kostenAusPreis({ inputPerMillion: 2, outputPerMillion: 10 }, 100_000, 0, {
      gelesen: 80_000,
    });
    expect(kosten).toBeCloseTo(0.2, 6);
  });
});

describe('Kostenermittlung an der Zählstelle', () => {
  beforeEach(() => queryMock.mockReset());

  const usage = {
    inputTokens: 100_000,
    outputTokens: 2_000,
    cachedInputTokens: 80_000,
    cacheWriteTokens: 10_000,
  };

  it('ohne gepflegten Preis greift der Listenpreis des Anbieters', async () => {
    queryMock.mockResolvedValue({ rows: [], rowCount: 0 });
    const k = await kostenErmitteln(usage, 'anthropic-api', 'claude-sonnet-5-5', 'anthropic');
    expect(k.source).toBe('price_list');
    expect(k.currency).toBe('USD');
    expect(k.cost).toBeCloseTo(0.073, 6);
  });

  // Haiku 5.5 is priced by prompt length: all input of the request (cache included) above 100,000
  // tokens ⇒ every price five times as high, output too.
  it('Haiku 5.5 bis 100 000 Prompt-Tokens zum Grundpreis', async () => {
    queryMock.mockResolvedValue({ rows: [], rowCount: 0 });
    const k = await kostenErmitteln(usage, 'anthropic-api', 'claude-haiku-5-5', 'anthropic');
    // 10,000 × $0.10 + 80,000 × $0.01 + 10,000 × $0.125 + 2,000 × $0.50
    expect(k.cost).toBeCloseTo(0.00405, 8);
  });

  it('Haiku 5.5 über 100 000 Prompt-Tokens zahlt die ganze Anfrage zum höheren Preis', async () => {
    queryMock.mockResolvedValue({ rows: [], rowCount: 0 });
    const lang = { ...usage, inputTokens: 120_000, cachedInputTokens: 100_000 };
    const k = await kostenErmitteln(lang, 'anthropic-api', 'claude-haiku-5-5', 'anthropic');
    // 10,000 × $0.50 + 100,000 × $0.05 + 10,000 × $0.625 + 2,000 × $2.50
    expect(k.cost).toBeCloseTo(0.02125, 8);
  });

  it('ein gepflegter Preis hat Vorrang vor dem Listenpreis', async () => {
    queryMock.mockResolvedValue({
      rows: [
        {
          id: 1,
          connection_slug: 'anthropic-api',
          model: 'claude-sonnet-5-5',
          input_per_million: '1',
          output_per_million: '1',
          currency: 'EUR',
          note: null,
          updated_at: null,
          updated_by: null,
        },
      ],
      rowCount: 1,
    });
    const k = await kostenErmitteln(usage, 'anthropic-api', 'claude-sonnet-5-5', 'anthropic');
    expect(k.currency).toBe('EUR');
    expect(k.cost).toBeCloseTo(0.102, 6);
  });

  it('ohne Liste und ohne Preis bleibt es „ohne Preis"', async () => {
    queryMock.mockResolvedValue({ rows: [], rowCount: 0 });
    const k = await kostenErmitteln(usage, 'ollama', 'llama3', 'openai-compatible');
    expect(k).toEqual({ cost: null, currency: null, source: 'none' });
  });
});
