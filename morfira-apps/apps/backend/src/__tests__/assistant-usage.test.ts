import { describe, it, expect, vi, beforeEach } from 'vitest';

const poolQuery = vi.fn();
const auditFn = vi.fn();

vi.mock('../db/pool.js', () => ({
  pool: { query: (...a: unknown[]) => poolQuery(...a) },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
vi.mock('../services/audit-service.js', () => ({ audit: (...a: unknown[]) => auditFn(...a) }));

import {
  ASSISTANT_AUDIT_ACTION,
  assistantUsage,
  recordAssistantTurn,
} from '../services/assistant/usage.js';

/**
 * Record of the assistant (ADR 0102). The tests pin down the decision that must not later be
 * reversed by accident: **what** is logged (only unanswered questions, verbatim).
 * Since ADR 0183 the daily budget is a rule of the AI quota and is guarded there
 * (`assistent-kontingent.test.ts`).
 */

beforeEach(() => {
  poolQuery.mockReset();
  auditFn.mockReset();
  poolQuery.mockResolvedValue({ rows: [] });
});

describe('recordAssistantTurn — was im Protokoll steht', () => {
  const basis = {
    appId: 1,
    username: 'tester',
    question: 'Wie viele offene Rechnungen habe ich?',
    iterations: 3,
    durationMs: 4200,
    conversationId: 9,
  };

  it('protokolliert Ansichten, Verbrauch und Dauer — aber nicht die beantwortete Frage', async () => {
    await recordAssistantTurn({
      ...basis,
      calls: [{ name: 'query_view', view: 'rechnungen.offene', rows: 5, total: 12 }],
      usage: { inputTokens: 3400, outputTokens: 300 },
    });
    const eintrag = auditFn.mock.calls[0]?.[0] as {
      action: string;
      after: Record<string, unknown>;
    };
    expect(eintrag.action).toBe(ASSISTANT_AUDIT_ACTION);
    expect(eintrag.after['answered']).toBe(true);
    expect(eintrag.after['question']).toBeUndefined();
    expect(eintrag.after['views']).toEqual([{ view: 'rechnungen.offene', rows: 5, total: 12 }]);
    expect(eintrag.after['usage']).toEqual({ inputTokens: 3400, outputTokens: 300 });
    expect(eintrag.after['durationMs']).toBe(4200);
  });

  it('protokolliert die Frage im Wortlaut, wenn sie nicht beantwortet werden konnte', async () => {
    await recordAssistantTurn({ ...basis, calls: [] });
    const eintrag = auditFn.mock.calls[0]?.[0] as { after: Record<string, unknown> };
    expect(eintrag.after['answered']).toBe(false);
    expect(eintrag.after['question']).toBe('Wie viele offene Rechnungen habe ich?');
  });

  it('wertet einen fehlgeschlagenen Werkzeug-Aufruf nicht als Antwort', async () => {
    await recordAssistantTurn({
      ...basis,
      calls: [{ name: 'query_view', view: 'x.y', error: 'field-unknown' }],
    });
    const eintrag = auditFn.mock.calls[0]?.[0] as { after: Record<string, unknown> };
    expect(eintrag.after['answered']).toBe(false);
    expect(eintrag.after['question']).toBeDefined();
  });

  it('kappt eine überlange Frage', async () => {
    await recordAssistantTurn({ ...basis, question: 'x'.repeat(900), calls: [] });
    const eintrag = auditFn.mock.calls[0]?.[0] as { after: { question: string } };
    expect(eintrag.after.question).toHaveLength(500);
  });
});

describe('assistantUsage — Nachweis und Backlog-Signal', () => {
  it('liefert Kennzahlen, meistgelesene Ansichten und offene Fragen', async () => {
    poolQuery
      .mockResolvedValueOnce({
        rows: [
          {
            turns: '10',
            answered: '7',
            input_tokens: '5000',
            output_tokens: '600',
            avg_duration: '3200.4',
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [{ view: 'rechnungen.offene', count: '6' }] })
      .mockResolvedValueOnce({
        rows: [
          { question: 'Wie hoch war der Umsatz?', username: 'tester', created_at: new Date(0) },
        ],
      });
    const r = await assistantUsage(1, 30);
    expect(r).toMatchObject({
      turns: 10,
      answered: 7,
      unanswered: 3,
      inputTokens: 5000,
      outputTokens: 600,
      avgDurationMs: 3200,
    });
    expect(r.topViews).toEqual([{ view: 'rechnungen.offene', count: 6 }]);
    expect(r.unansweredQuestions[0]?.question).toBe('Wie hoch war der Umsatz?');
  });

  it('begrenzt den Zeitraum auf einen sinnvollen Bereich', async () => {
    poolQuery.mockResolvedValue({ rows: [{ turns: '0', answered: '0' }] });
    await assistantUsage(1, 9999);
    expect((poolQuery.mock.calls[0] as [string, unknown[]])[1][2]).toBe('365 days');
    poolQuery.mockClear();
    await assistantUsage(1, -5);
    expect((poolQuery.mock.calls[0] as [string, unknown[]])[1][2]).toBe('1 days');
  });
});

describe('Hilfe-Antworten zählen als beantwortet (ADR 0104)', () => {
  const basis = {
    appId: 1,
    username: 'tester',
    question: 'Wie trage ich einen Urlaubstag ein?',
    iterations: 2,
    durationMs: 900,
  };

  it('protokolliert eine per Hilfe beantwortete Frage nicht im Wortlaut', async () => {
    await recordAssistantTurn({ ...basis, calls: [{ name: 'search_help', rows: 2 }] });
    const eintrag = auditFn.mock.calls[0]?.[0] as { after: Record<string, unknown> };
    expect(eintrag.after['answered']).toBe(true);
    expect(eintrag.after['fromHelp']).toBe(true);
    expect(eintrag.after['question']).toBeUndefined();
  });

  it('bleibt unbeantwortet, wenn auch die Hilfe nichts fand', async () => {
    await recordAssistantTurn({ ...basis, calls: [{ name: 'search_help', rows: 0 }] });
    const eintrag = auditFn.mock.calls[0]?.[0] as { after: Record<string, unknown> };
    expect(eintrag.after['answered']).toBe(false);
    expect(eintrag.after['question']).toBe('Wie trage ich einen Urlaubstag ein?');
  });
});
