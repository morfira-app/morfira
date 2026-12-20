import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  AI_USAGE_KINDS,
  sichtUrteilAnfrageSchema,
  SICHT_BILD_MAX_BASE64,
} from '@morfira/zod-schemas';

const createChatMessage = vi.fn();
const effectiveModelRef = vi.fn();
const resolveLlmTarget = vi.fn();
const kostenErmitteln = vi.fn();
vi.mock('../services/ai/llm-client.js', () => ({
  createChatMessage: (...a: unknown[]) => createChatMessage(...a),
  effectiveModelRef: (...a: unknown[]) => effectiveModelRef(...a),
}));
vi.mock('../services/ai/llm-connections.js', async (orig) => ({
  ...(await orig<typeof import('../services/ai/llm-connections.js')>()),
  resolveLlmTarget: (...a: unknown[]) => resolveLlmTarget(...a),
}));
vi.mock('../services/ai/ai-cost.js', () => ({
  kostenErmitteln: (...a: unknown[]) => kostenErmitteln(...a),
}));
// The facade's approval check — by default the real one; individual tests have it blocked.
const freigabeSperrt = { an: false };
vi.mock('../services/ai/llm-grants.js', async (orig) => {
  const echt = await orig<typeof import('../services/ai/llm-grants.js')>();
  const { AppError: Fehler } = await import('../middleware/error-handler.js');
  return {
    ...echt,
    assertLlmUsable: async (...a: Parameters<typeof echt.assertLlmUsable>) => {
      if (freigabeSperrt.an)
        throw new Fehler(403, 'LLM_NOT_GRANTED', 'Für diese App nicht freigegeben.');
      return echt.assertLlmUsable(...a);
    },
  };
});

const { sichtUrteil, sichtStatus, sichtSystem, AUSGABE_EINZEL, BILD_HINWEIS } =
  await import('../services/ai/sicht-urteil.js');
const { AppError } = await import('../middleware/error-handler.js');

/**
 * ADR 0481 — the test bench's image verdict in the backend. Two promises must hold:
 *
 * 1. **If the connection's PII protection is on, no image leaves the process** (E4): no call to the
 *    LLM facade, but `422 AI_FILES_BLOCKED` with the reason. The same if the connection accepts no
 *    files.
 * 2. **If it is off, the verdict goes the same way as every model call** — through the facade (the
 *    counting point writes the usage row), with the kind `sicht` and the build assistant's model.
 */

const BILD = Buffer.alloc(300, 7).toString('base64');
const anfrage = {
  bilder: [{ mediaType: 'image/png' as const, base64: BILD }],
  anweisung: 'Prüfliste '.repeat(10),
  appId: 12,
};

function verbindung(config: Record<string, unknown>) {
  return {
    connection: {
      id: 3,
      appId: null,
      name: 'Anthropic',
      slug: 'anthropic',
      provider: 'anthropic',
      config,
      secretRef: 's',
      isActive: true,
    },
    model: 'claude-sonnet-5.5',
  };
}

beforeEach(() => {
  freigabeSperrt.an = false;
  createChatMessage.mockReset();
  effectiveModelRef.mockReset();
  resolveLlmTarget.mockReset();
  kostenErmitteln.mockReset();
  effectiveModelRef.mockResolvedValue('@anthropic/claude-sonnet-5.5');
  kostenErmitteln.mockResolvedValue({ cost: 0.012, currency: 'USD', source: 'list' });
  createChatMessage.mockResolvedValue({
    text: '{"pflicht":{}}',
    usage: { inputTokens: 1900, outputTokens: 700 },
  });
});

describe('PII-Schutz an ⇒ kein Bild hinaus', () => {
  it.each([
    [
      'extern, PII-Schutz als Vorgabe (pseudonymisieren)',
      { dataLocation: 'external', fileAction: 'allow' },
      /PII protection/,
    ],
    [
      'extern, PII-Schutz „messen“',
      { dataLocation: 'external', piiAction: 'measure', fileAction: 'allow' },
      /PII protection/,
    ],
    [
      'extern, PII aus, aber Dateien gesperrt (Vorgabe)',
      { dataLocation: 'external', piiAction: 'off' },
      /accepts no images/,
    ],
  ])('%s: kein Aufruf, 422 mit Grund', async (_name, config, grund) => {
    resolveLlmTarget.mockResolvedValue(verbindung(config));
    const fehler = await sichtUrteil(anfrage).catch((e: unknown) => e);
    expect(fehler).toBeInstanceOf(AppError);
    expect(fehler).toMatchObject({ statusCode: 422, code: 'AI_FILES_BLOCKED' });
    expect((fehler as Error).message).toMatch(grund);
    expect(createChatMessage).not.toHaveBeenCalled();
    const status = await sichtStatus(undefined, 12);
    expect(status.bilderErlaubt).toBe(false);
    expect(status.grund).toMatch(grund);
  });

  it('ohne KI-Verbindung meldet der Status das, statt zu werfen', async () => {
    resolveLlmTarget.mockRejectedValue(new AppError(503, 'AI_NOT_CONFIGURED', 'none'));
    expect(await sichtStatus()).toMatchObject({
      bilderErlaubt: false,
      grund: 'Keine KI-Verbindung eingerichtet.',
    });
  });
});

describe('PII-Schutz aus ⇒ das Urteil geht über die Fassade', () => {
  it.each([
    [
      'extern, PII aus, Dateien erlaubt',
      { dataLocation: 'external', piiAction: 'off', fileAction: 'allow' },
    ],
    ['lokal (verlässt das Haus nicht)', { dataLocation: 'local' }],
  ])('%s', async (_name, config) => {
    resolveLlmTarget.mockResolvedValue(verbindung(config));
    const r = await sichtUrteil(anfrage);
    expect(createChatMessage).toHaveBeenCalledTimes(1);
    const [params, fnKey, scope] = createChatMessage.mock.calls[0]!;
    expect(fnKey).toBe('agent');
    expect(scope).toEqual({ kind: 'sicht', appId: 12 });
    expect(params.model).toBe('@anthropic/claude-sonnet-5.5');
    // The checklist is in the system text that carries the cache marker; behind the image only one sentence
    // (ADR 0496) — a prefix with an image would never hit the cache.
    expect(params.system).toBe(sichtSystem(anfrage.anweisung));
    expect(params.system.endsWith(anfrage.anweisung)).toBe(true);
    expect(params.messages[0].content).toEqual([
      { type: 'image', mediaType: 'image/png', base64: BILD },
      { type: 'text', text: BILD_HINWEIS },
    ]);
    expect(r).toMatchObject({
      text: '{"pflicht":{}}',
      modell: 'claude-sonnet-5.5',
      verbindung: 'anthropic',
      usage: { inputTokens: 1900, outputTokens: 700 },
      kosten: { cost: 0.012, currency: 'USD' },
    });
    expect(kostenErmitteln).toHaveBeenCalledWith(
      { inputTokens: 1900, outputTokens: 700 },
      'anthropic',
      'claude-sonnet-5.5',
      'anthropic'
    );
  });

  it('ohne genanntes Modell urteilt das Standardmodell des Bau-Assistenten (Funktion `agent`)', async () => {
    resolveLlmTarget.mockResolvedValue(verbindung({ dataLocation: 'local' }));
    await sichtUrteil({ ...anfrage, model: undefined } as never);
    expect(effectiveModelRef).toHaveBeenCalledWith({}, 'agent', 12);
    await sichtUrteil({ ...anfrage, model: '@lokal/qwen-vl' });
    expect(effectiveModelRef).toHaveBeenLastCalledWith({ model: '@lokal/qwen-vl' }, 'agent', 12);
  });

  it('ein Paar bekommt beide Bilder in Reihenfolge und eine kleinere Ausgabegrenze', async () => {
    resolveLlmTarget.mockResolvedValue(verbindung({ dataLocation: 'local' }));
    const zweites = Buffer.alloc(300, 9).toString('base64');
    await sichtUrteil({
      ...anfrage,
      bilder: [...anfrage.bilder, { mediaType: 'image/jpeg', base64: zweites }],
    });
    const [params] = createChatMessage.mock.calls[0]!;
    expect(
      params.messages[0].content.map((b: { type: string; base64?: string }) => b.base64 ?? b.type)
    ).toEqual([BILD, zweites, 'text']);
    // Same checklist, same system text: the cache hits on the second pair (ADR 0496).
    await sichtUrteil({
      ...anfrage,
      bilder: [{ mediaType: 'image/jpeg', base64: zweites }, ...anfrage.bilder],
    });
    expect(createChatMessage.mock.calls[1]![0].system).toBe(params.system);
    expect(params.maxTokens).toBeLessThan(AUSGABE_EINZEL);
  });
});

describe('ADR 0492 — Status und Urteil entscheiden gleich; das Urteil wird nicht abgeschnitten', () => {
  it('sperrt die Freigabe, sagt der Status es — und das Urteil ruft kein Modell (403)', async () => {
    resolveLlmTarget.mockResolvedValue(verbindung({ dataLocation: 'local' }));
    freigabeSperrt.an = true;
    const status = await sichtStatus(undefined, 12);
    expect(status).toMatchObject({ bilderErlaubt: false, sperre: 'freigabe' });
    expect(status.grund).toMatch(/nicht freigegeben/);
    const fehler = await sichtUrteil(anfrage).catch((e: unknown) => e);
    expect(fehler).toMatchObject({ statusCode: 403, code: 'LLM_NOT_GRANTED' });
    expect(createChatMessage).not.toHaveBeenCalled();
  });

  it('eine globale Verbindung ohne App-Freigabe: Status „erlaubt“ und das Urteil läuft (Art `sicht`)', async () => {
    // The real check: `sicht` needs no approval as an admin measuring instrument (like `builder`).
    resolveLlmTarget.mockResolvedValue(verbindung({ dataLocation: 'local' }));
    expect(await sichtStatus(undefined, 12)).toMatchObject({ bilderErlaubt: true });
    await sichtUrteil(anfrage);
    expect(createChatMessage).toHaveBeenCalledTimes(1);
  });

  it('das Urteil denkt nicht und hat Luft über der gemessenen Länge (≈ 2 900 Tokens)', async () => {
    resolveLlmTarget.mockResolvedValue(verbindung({ dataLocation: 'local' }));
    await sichtUrteil(anfrage);
    const [params] = createChatMessage.mock.calls[0]!;
    expect(params.denken).toBe('aus');
    expect(params.maxTokens).toBeGreaterThanOrEqual(2 * 2900);
  });

  it('eine Antwort an der Ausgabegrenze kommt als `ausgabegrenze` beim Prüfstand an', async () => {
    resolveLlmTarget.mockResolvedValue(verbindung({ dataLocation: 'local' }));
    createChatMessage.mockResolvedValue({
      text: '{"pflicht":{"K1":',
      usage: { inputTokens: 1900, outputTokens: 8000 },
      truncated: true,
    });
    expect(await sichtUrteil(anfrage)).toMatchObject({ ausgabegrenze: true });
    createChatMessage.mockResolvedValue({ text: '{}', usage: { inputTokens: 1, outputTokens: 1 } });
    expect(await sichtUrteil(anfrage)).toMatchObject({ ausgabegrenze: false });
  });
});

describe('Die Anfrage ist eng begrenzt', () => {
  it('ein oder zwei Bilder, base64, gedeckelt; keine fremden Felder', () => {
    expect(sichtUrteilAnfrageSchema.safeParse(anfrage).success).toBe(true);
    const bild = anfrage.bilder[0]!;
    expect(sichtUrteilAnfrageSchema.safeParse({ ...anfrage, bilder: [] }).success).toBe(false);
    expect(
      sichtUrteilAnfrageSchema.safeParse({ ...anfrage, bilder: [bild, bild, bild] }).success
    ).toBe(false);
    expect(
      sichtUrteilAnfrageSchema.safeParse({
        ...anfrage,
        bilder: [{ ...bild, base64: 'kein base64!'.repeat(20) }],
      }).success
    ).toBe(false);
    expect(
      sichtUrteilAnfrageSchema.safeParse({
        ...anfrage,
        bilder: [{ ...bild, base64: 'A'.repeat(SICHT_BILD_MAX_BASE64 + 4) }],
      }).success
    ).toBe(false);
    expect(
      sichtUrteilAnfrageSchema.safeParse({
        ...anfrage,
        bilder: [{ ...bild, mediaType: 'image/svg+xml' }],
      }).success
    ).toBe(false);
    expect(sichtUrteilAnfrageSchema.safeParse({ ...anfrage, system: 'anderes' }).success).toBe(
      false
    );
    // Two images at the cap, including the instruction, fit under the API's body limit (1 MB).
    expect(2 * SICHT_BILD_MAX_BASE64 + 30_000 + 1000).toBeLessThan(1024 * 1024);
  });

  it('die Art `sicht` steht in der Verbrauchserfassung und hat deutsche und englische Namen', () => {
    expect(AI_USAGE_KINDS).toContain('sicht');
    for (const sprache of ['de', 'en']) {
      const texte = JSON.parse(
        readFileSync(
          resolve(import.meta.dirname, `../../../frontend/src/locales/${sprache}.json`),
          'utf8'
        )
      ) as { aiUsage: Record<string, string> };
      for (const art of AI_USAGE_KINDS)
        expect(texte.aiUsage[`kind_${art}`], `${sprache}: kind_${art}`).toBeTruthy();
    }
  });
});
