import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const createChatMessage = vi.fn();
const createMessage = vi.fn();
vi.mock('../services/ai/llm-client.js', async (orig) => ({
  ...(await orig<typeof import('../services/ai/llm-client.js')>()),
  createChatMessage: (...a: unknown[]) => createChatMessage(...a),
  createMessage: (...a: unknown[]) => createMessage(...a),
}));
vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn(async () => ({ rows: [], rowCount: 0 })), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { verlangeGanzeAntwort } = await import('../services/ai/ausgabegrenze.js');
const { classifyRows, extractRows, klassifiziereGrenze, extrahiereGrenze } =
  await import('../services/ai/data-enrich.js');
const { kiEntscheidung, KI_BEDINGUNG_MAX_TOKENS } = await import('../services/workflows/steps.js');
const { getWorkflowStepHandler } = await import('../services/workflows/registry.js');
const { runChat } = await import('../services/ai/chat.js');
const { runSkillAgent } = await import('../services/ai/runtime-agent.js');

/**
 * ADR 0496 (follow-up App-Optik C6): an answer cut off at the output limit is never silently
 * used. The drivers have reported `truncated` since ADR 0492 — only the image verdict read it.
 */

const kontext = () =>
  ({ params: {}, page: { elements: {} }, user: {}, app: {}, flow: {}, sys: {}, vars: {} }) as never;

beforeEach(() => createChatMessage.mockReset());

describe('verlangeGanzeAntwort', () => {
  it('lässt eine ganze Antwort durch und wirft bei einer abgeschnittenen — mit Grenze und Abhilfe', () => {
    expect(verlangeGanzeAntwort({ text: 'ok' }, 'x').text).toBe('ok');
    try {
      verlangeGanzeAntwort({ text: '{"a":', truncated: true }, 'ai_extract', 512);
      expect.unreachable();
    } catch (err) {
      const e = err as {
        statusCode: number;
        code: string;
        message: string;
        messageKey?: string;
        details: unknown;
      };
      expect(e.code).toBe('AI_REPLY_UNREADABLE');
      expect(e.message).toMatch(/^ai_extract: .*output limit \(512 tokens\).*Raise the limit/);
      expect(e.messageKey).toBe('serverErrors.ausgabegrenze.limitTokens');
      expect(e.details).toEqual({ ausgabegrenze: true, maxTokens: 512 });
    }
  });
});

describe('Workflow-Schritt ai_condition', () => {
  const handler = getWorkflowStepHandler('ai_condition')!;
  const lauf = (antwort: { text: string; truncated?: boolean }) => {
    createChatMessage.mockResolvedValue(antwort);
    return handler(
      { type: 'ai_condition', id: 'n', question: 'Gut?' } as never,
      {
        vars: {},
        context: kontext(),
      } as never
    );
  };

  it('leer an der Grenze ist keine Entscheidung — kein stilles NEIN', async () => {
    await expect(lauf({ text: '', truncated: true })).rejects.toMatchObject({
      code: 'AI_REPLY_UNREADABLE',
    });
  });

  it('wer vorher rechnet, entscheidet am Schluss — das letzte JA/NEIN zählt', async () => {
    expect(
      await lauf({ text: 'Berechnung: 17 × 68,50 = 1.164,50 … Zahlbetrag 2.885 €. NEIN.' })
    ).toMatchObject({
      branch: 'false',
    });
    expect(await lauf({ text: 'Die Antwort lautet: JA' })).toMatchObject({ branch: 'true' });
    // “NEINS”/“JAHR” are not a decision.
    expect(kiEntscheidung('Im JAHR 2026')).toBeNull();
    // The limit leaves room for computing — 10 tokens were not enough (test copy, ADR 0496).
    expect(createChatMessage.mock.calls.at(-1)![0]).toMatchObject({
      maxTokens: KI_BEDINGUNG_MAX_TOKENS,
    });
  });

  it('ein klares JA/NEIN gilt auch, wenn danach die Grenze kam', async () => {
    expect(await lauf({ text: 'JA, weil die', truncated: true })).toMatchObject({ branch: 'true' });
    expect(await lauf({ text: 'NEIN', truncated: true })).toMatchObject({ branch: 'false' });
    expect(await lauf({ text: 'Nein.' })).toMatchObject({ branch: 'false' });
  });
});

describe('Workflow-Schritt ai_completion', () => {
  it('ein abgeschnittener Text geht nicht in die Variable', async () => {
    createChatMessage.mockResolvedValue({ text: 'Sehr geehrte', truncated: true });
    const vars: Record<string, unknown> = {};
    await expect(
      getWorkflowStepHandler('ai_completion')!(
        {
          type: 'ai_completion',
          id: 'n',
          prompt: 'Schreib',
          resultKey: 'mail',
          maxTokens: 50,
        } as never,
        { vars, context: kontext() } as never
      )
    ).rejects.toThrow(/ai_completion: .*\(50 tokens\)/);
    expect(vars['mail']).toBeUndefined();
  });
});

describe('Anreicherung: Grenze nach Stapelgröße, abgeschnitten laut', () => {
  const zeilen = Array.from({ length: 50 }, (_, i) => ({ t: `Zeile ${i}` }));

  it('classify schickt eine Grenze, die mit dem Stapel wächst (vorher die Vorgabe 1 024)', async () => {
    createChatMessage.mockResolvedValue({ text: '[]' });
    await classifyRows(zeilen, { textColumn: 't', categories: ['A', 'B'], resultColumn: 'k' });
    expect(createChatMessage.mock.calls[0]![0]).toMatchObject({
      maxTokens: klassifiziereGrenze(50),
    });
    expect(klassifiziereGrenze(50)).toBeGreaterThan(1024);
    expect(klassifiziereGrenze(10_000)).toBe(16_000);
  });

  it('extract wirft bei abgeschnittenem JSON statt jede Zeile mit null zu füllen', async () => {
    createChatMessage.mockResolvedValue({
      text: '[{"index":0,"fields":{"betrag":',
      truncated: true,
    });
    await expect(
      extractRows(zeilen, { textColumn: 't', schema: { betrag: 'number', datum: 'date' } })
    ).rejects.toThrow(new RegExp(`ai_extract: .*\\(${extrahiereGrenze(50, 2)} tokens\\)`));
  });
});

describe('Wo ein Mensch liest: stehen lassen und markieren', () => {
  it('runChat reicht truncated durch (Route: data.truncated, Lauf-Protokoll output_limit)', async () => {
    createChatMessage.mockResolvedValue({ text: 'Die Antwort ist', truncated: true });
    const r = await runChat({
      messages: [{ role: 'user', content: 'Frage' }],
      context: { ...(kontext() as object), app: { APP_ID: 3 } } as never,
    });
    expect(r).toMatchObject({ reply: 'Die Antwort ist', truncated: true });
    createChatMessage.mockResolvedValue({ text: 'Ganz.' });
    expect(
      await runChat({ messages: [{ role: 'user', content: 'F' }], context: kontext() })
    ).not.toHaveProperty('truncated');
  });

  it('der Skill-Agent sagt es unter der Antwort und meldet output_limit', async () => {
    createMessage.mockResolvedValue({ text: 'Halb', toolCalls: [], raw: [], truncated: true });
    const r = await runSkillAgent([{ role: 'user', content: 'x' }], [], {} as never);
    expect(r.stopReason).toBe('output_limit');
    expect(r.reply).toMatch(/^Halb\n\n\(The answer reached the model's output limit/);
  });
});

/**
 * Guard: every file that calls `createChatMessage`/`createChatStream` reads `truncated` — through
 * `verlangeGanzeAntwort` or itself. A new caller that forgets it stands out here.
 */
describe('Inventur: kein Chat-Aufrufer übergeht truncated', () => {
  const SRC = fileURLToPath(new URL('..', import.meta.url));
  /** Exceptions with a reason. */
  const AUSNAHMEN: Record<string, string> = {
    // The facade itself and its connection test: eight tokens, only reachability is checked.
    'services/ai/llm-client.ts': 'Fassade und Verbindungstest',
  };

  function dateien(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) return name === '__tests__' ? [] : dateien(p);
      return p.endsWith('.ts') ? [p] : [];
    });
  }

  it('jeder Aufrufer behandelt das Abschneiden', () => {
    const aufrufer = dateien(SRC).filter((p) => {
      const s = readFileSync(p, 'utf8');
      return /\bcreateChat(Message|Stream)\(/.test(s) && !p.includes('/providers/');
    });
    // Without a find the guard would have checked nothing.
    expect(aufrufer.length).toBeGreaterThanOrEqual(10);
    const ohne = aufrufer
      .map((p) => relative(SRC, p))
      .filter((rel) => !(rel in AUSNAHMEN))
      .filter((rel) => {
        const s = readFileSync(join(SRC, rel), 'utf8');
        return !/verlangeGanzeAntwort|\.truncated\b|\btruncated\b\s*[,}]/.test(s);
      });
    expect(ohne).toEqual([]);
  });
});
