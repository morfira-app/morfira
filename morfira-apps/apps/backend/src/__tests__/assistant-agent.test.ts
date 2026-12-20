import { describe, it, expect, vi, beforeEach } from 'vitest';

const createMessage = vi.fn();
const listReleasedViews = vi.fn();
const queryView = vi.fn();

vi.mock('../services/ai/llm-client.js', () => ({
  createMessage: (...a: unknown[]) => createMessage(...a),
}));
vi.mock('../services/assistant/view-registry.js', () => ({
  listReleasedViews: (...a: unknown[]) => listReleasedViews(...a),
}));
vi.mock('../services/assistant/query-view.js', async () => {
  const actual = await vi.importActual<typeof import('../services/assistant/query-view.js')>(
    '../services/assistant/query-view.js'
  );
  return { ...actual, queryView: (...a: unknown[]) => queryView(...a) };
});

import type { ContextTree } from '@morfira/types';
import {
  runAssistant,
  ASSISTANT_SYSTEM_PROMPT,
  ausgabegrenzeHinweis,
  datumsZeile,
} from '../services/assistant/agent.js';
import { QueryViewError } from '../services/assistant/query-view.js';

const ctx = (sprache = 'de') =>
  ({
    sys: { LOCALE: sprache },
    user: { USERNAME: 'tester' },
    page: { elements: {} },
  }) as unknown as ContextTree;
const frage = [{ role: 'user' as const, content: 'Wie viele offene Rechnungen?' }];

/** A turn without a tool call ends the loop. */
const antwort = (text: string) => ({ text, toolCalls: [], raw: {}, usage: undefined });
/** A turn that calls a tool. */
const werkzeug = (name: string, input: unknown) => ({
  text: '',
  toolCalls: [{ id: 't1', name, input }],
  raw: {},
  usage: { inputTokens: 100, outputTokens: 10 },
});

beforeEach(() => {
  createMessage.mockReset();
  listReleasedViews.mockReset();
  queryView.mockReset();
});

describe('runAssistant — der lesende Loop', () => {
  it('gibt die Antwort zurück, wenn kein Werkzeug nötig ist', async () => {
    createMessage.mockResolvedValueOnce(antwort('Dazu habe ich keine Ansicht.'));
    const r = await runAssistant(frage, 1, ctx(), 'alle');
    expect(r.reply).toBe('Dazu habe ich keine Ansicht.');
    expect(r.calls).toEqual([]);
    expect(r.iterations).toBe(1);
  });

  it('eine Antwort, die an der Ausgabegrenze endete, sagt es und meldet output_limit (ADR 0496)', async () => {
    createMessage.mockResolvedValueOnce({ ...antwort('Es sind 12 offene'), truncated: true });
    const r = await runAssistant(frage, 1, ctx(), 'alle');
    expect(r.reply).toBe(`Es sind 12 offene\n\n${ausgabegrenzeHinweis('de')}`);
    expect(r.reply).toContain('Ausgabegrenze');
    expect(r.stopReason).toBe('output_limit');
  });

  it('reicht das Ergebnis von query_view weiter und weist es als Beleg aus', async () => {
    queryView.mockResolvedValue({
      view: 'rechnungen.offene',
      page: { slug: 'rechnungen' },
      total: 12,
      rows: [{ kunde: 'Meier' }],
      truncated: false,
    });
    createMessage
      .mockResolvedValueOnce(werkzeug('query_view', { view: 'rechnungen.offene' }))
      .mockResolvedValueOnce(antwort('Es sind 12 offene Rechnungen. (Ansicht: rechnungen.offene)'));

    const r = await runAssistant(frage, 1, ctx(), 'alle');
    expect(r.reply).toContain('12');
    expect(r.calls).toEqual([
      { name: 'query_view', view: 'rechnungen.offene', rows: 1, total: 12 },
    ]);
  });

  it('nennt im Beleg die Zahl der Gruppen, wenn gruppiert wurde (ADR 0429)', async () => {
    queryView.mockResolvedValue({
      view: 'rechnungen.offene',
      page: { slug: 'rechnungen' },
      total: 32,
      rows: [],
      truncated: true,
      groups: [
        { key: '2026-09', count: 7 },
        { key: '2026-05', count: 5 },
      ],
      groupCount: 8,
    });
    createMessage
      .mockResolvedValueOnce(
        werkzeug('query_view', { view: 'rechnungen.offene', groupBy: { field: 'datum' } })
      )
      .mockResolvedValueOnce(antwort('September. Ergebnis: 2026-09'));
    const r = await runAssistant(frage, 1, ctx(), 'alle');
    expect(r.calls[0]).toMatchObject({ name: 'query_view', groups: 2 });
    // The tool result goes back into the conversation as a tool result, not as user text.
    const zweiterTurn = createMessage.mock.calls[1]?.[0] as { messages: unknown[] };
    expect(JSON.stringify(zweiterTurn.messages)).toContain('toolResults');
  });

  it('meldet einen Werkzeug-Fehler dem Modell, statt den Lauf abzubrechen', async () => {
    queryView.mockRejectedValue(
      new QueryViewError('Feld(er) gehalt sind nicht abfragbar. Abfragbar: kunde.', 'field-unknown')
    );
    createMessage
      .mockResolvedValueOnce(
        werkzeug('query_view', { view: 'rechnungen.offene', filters: [{ field: 'gehalt' }] })
      )
      .mockResolvedValueOnce(antwort('Das Feld gibt es dort nicht.'));

    const r = await runAssistant(frage, 1, ctx(), 'alle');
    expect(r.calls[0]).toMatchObject({ error: 'field-unknown' });
    const zweiterTurn = createMessage.mock.calls[1]?.[0] as { messages: unknown[] };
    const roh = JSON.stringify(zweiterTurn.messages);
    expect(roh).toContain('field-unknown');
    expect(roh).toContain('isError');
    expect(r.reply).toBe('Das Feld gibt es dort nicht.');
  });

  it('beantwortet list_views aus dem Register', async () => {
    listReleasedViews.mockResolvedValue([
      { key: 'rechnungen.offene', purpose: 'Offene Rechnungen.' },
    ]);
    createMessage
      .mockResolvedValueOnce(werkzeug('list_views', {}))
      .mockResolvedValueOnce(antwort('Es gibt eine Ansicht.'));

    const r = await runAssistant(frage, 1, ctx(), 'alle');
    expect(listReleasedViews).toHaveBeenCalledWith(1, 'alle');
    expect(r.calls[0]).toMatchObject({ name: 'list_views', rows: 1 });
  });

  it('lehnt ein unbekanntes Werkzeug ab, ohne es auszuführen', async () => {
    createMessage
      .mockResolvedValueOnce(werkzeug('delete_everything', {}))
      .mockResolvedValueOnce(antwort('Das kann ich nicht.'));
    const r = await runAssistant(frage, 1, ctx(), 'alle');
    expect(r.calls[0]).toMatchObject({ name: 'delete_everything', error: 'unknown-tool' });
  });

  it('summiert den Verbrauch über alle Turns', async () => {
    queryView.mockResolvedValue({
      view: 'v',
      page: { slug: 'p' },
      total: 0,
      rows: [],
      truncated: false,
    });
    createMessage
      .mockResolvedValueOnce(werkzeug('query_view', { view: 'v' }))
      .mockResolvedValueOnce({
        ...antwort('fertig'),
        usage: { inputTokens: 200, outputTokens: 20 },
      });
    const r = await runAssistant(frage, 1, ctx(), 'alle');
    expect(r.usage).toEqual({ inputTokens: 300, outputTokens: 30 });
  });

  it('bricht nach der Iterationsgrenze ab, statt endlos zu laufen', async () => {
    queryView.mockResolvedValue({
      view: 'v',
      page: { slug: 'p' },
      total: 0,
      rows: [],
      truncated: false,
    });
    createMessage.mockResolvedValue(werkzeug('query_view', { view: 'v' }));
    const r = await runAssistant(frage, 1, ctx(), 'alle');
    expect(r.iterations).toBe(6);
    expect(r.reply).toContain('nicht abschließen');
  });
});

describe('Der System-Prompt hält seine Zusagen fest', () => {
  it('sagt, dass nur gelesen wird', () => {
    expect(ASSISTANT_SYSTEM_PROMPT).toContain('ONLY read');
  });

  it('verlangt den Beleg und verbietet Zahlen aus Zeilentext', () => {
    expect(ASSISTANT_SYSTEM_PROMPT).toContain('evidence');
    expect(ASSISTANT_SYSTEM_PROMPT).toContain('"total"');
  });

  it('erlaubt ausdrücklich „weiß ich nicht"', () => {
    expect(ASSISTANT_SYSTEM_PROMPT).toContain('That is a good answer');
  });
});

describe('Das heutige Datum (ADR 0276)', () => {
  it('steht im Prompt jedes Laufs, hinter dem festen Wortlaut', async () => {
    createMessage.mockResolvedValueOnce(antwort('ok'));
    await runAssistant(frage, 1, ctx(), 'alle');
    const { system } = createMessage.mock.calls[0]?.[0] as { system: string };
    expect(system.startsWith(ASSISTANT_SYSTEM_PROMPT)).toBe(true);
    expect(system).toMatch(/Today is .+ \(\d{4}-\d{2}-\d{2}\)/);
  });

  it('rechnet in Ortszeit: 0:30 Uhr hier ist in UTC noch gestern', () => {
    const zeile = datumsZeile(new Date('2026-09-30T22:30:00Z'));
    expect(zeile).toContain('(2026-10-01)');
    expect(zeile).toContain('Thursday, 1 October 2026');
  });

  it('sagt, wie Zeitangaben ohne Jahr zu lesen sind', () => {
    expect(datumsZeile(new Date('2026-10-14T10:00:00Z'))).toContain('the most recent such period');
  });
});

describe('The answer language follows the person (Mehrsprachigkeit AP9)', () => {
  it('the English prompt names the language of the person who asks', async () => {
    createMessage.mockResolvedValue(antwort('ok'));
    await runAssistant(frage, 1, ctx('de'), 'alle');
    await runAssistant(
      [{ role: 'user', content: 'How many open invoices?' }],
      1,
      ctx('en'),
      'alle'
    );
    const system = (i: number) => (createMessage.mock.calls[i]?.[0] as { system: string }).system;
    expect(system(0).endsWith('Answer in German.')).toBe(true);
    expect(system(1).endsWith('Answer in English.')).toBe(true);
    // No more "in the language of the question" — a short question does not tell the language.
    expect(ASSISTANT_SYSTEM_PROMPT).not.toMatch(/Sprache der Frage|language of the question/);
  });

  it("the server's own sentences under the answer are in the person's language", async () => {
    createMessage.mockResolvedValueOnce({ ...antwort('There are 12 open'), truncated: true });
    const r = await runAssistant(frage, 1, ctx('en'), 'alle');
    expect(r.reply).toBe(`There are 12 open\n\n${ausgabegrenzeHinweis('en')}`);
    expect(r.reply).toContain('output limit');
  });
});
