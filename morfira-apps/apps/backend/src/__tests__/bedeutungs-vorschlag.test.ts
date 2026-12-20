import { describe, it, expect, vi, beforeEach } from 'vitest';

const query = vi.fn();
const createChatMessage = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: (...a: unknown[]) => query(...a) },
  ddlPool: { connect: vi.fn() },
  queryReadOnly: vi.fn(),
}));
vi.mock('../services/ai/llm-client.js', () => ({
  createChatMessage: (...a: unknown[]) => createChatMessage(...a),
}));
vi.mock('../services/records/collection-table.js', async (orig) => ({
  ...(await orig<typeof import('../services/records/collection-table.js')>()),
  resolveCollectionTable: vi.fn(async () => ({ ident: '"el"."auftraege"' })),
}));

const { schlageBedeutungVor, ausgabeGrenze } =
  await import('../services/records/bedeutung-vorschlag.js');

/**
 * ADR 0246 — the suggestion service. The two promises that must hold here: it **writes
 * nothing**, and the model sees **no records** (E8) — only schema, description and counts.
 */
describe('schlageBedeutungVor', () => {
  beforeEach(() => {
    query.mockReset();
    createChatMessage.mockReset();
    query.mockImplementation(async (sql: string) => {
      const s = String(sql);
      if (s.includes('FROM app.application WHERE id'))
        return {
          rows: [
            {
              name: 'Elektro',
              description: 'Beträge netto.\nAuftragsstatus (auftraege.status): X = storniert.',
            },
          ],
        };
      if (s.includes('FROM app.application_record_schema'))
        return {
          rows: [{ collection: 'kunden', fields: [{ name: 'name', type: 'text' }], meta: {} }],
        };
      if (s.includes('count("status") AS c0')) return { rows: [{ c0: '52' }] };
      if (s.includes('GROUP BY 1'))
        return {
          rows: [
            { v: 'E', n: '40' },
            { v: 'X', n: '3' },
          ],
        };
      return { rows: [] };
    });
    createChatMessage.mockResolvedValue({
      text: '```json\n{"fields":{"status":{"valueMeanings":{"X":"storniert","E":"Entwurf"}}}}\n```',
    });
  });

  it('gibt Schema und Profil, keine Datensätze, und liest die Antwort', async () => {
    const v = await schlageBedeutungVor(7, 'auftraege', {
      fields: [{ name: 'status', type: 'select', options: ['E', 'X'] }],
    });
    expect(v.fields).toEqual({ status: { valueMeanings: { X: 'storniert', E: 'Entwurf' } } });
    // ADR 0247: only what the app description explains for exactly this field is evidenced.
    expect(v.belegt).toEqual({ status: ['X'] });

    const [params, fnKey, scope] = createChatMessage.mock.calls[0]!;
    // ADR 0247 (F1): own function — without a setting it inherits the assistant's model.
    expect(fnKey).toBe('meaning');
    expect(scope).toEqual({ appId: 7, kind: 'meaning' });
    const eingabe = JSON.parse(
      (params as { messages: Array<{ content: string }> }).messages[0]!.content
    );
    expect(eingabe.app.description).toContain('Beträge netto.');
    expect(eingabe.table.profile).toEqual({ status: { filled: 52, values: { E: 40, X: 3 } } });
    expect(eingabe.otherTables).toEqual([{ name: 'kunden', fields: ['name'] }]);

    const sql = query.mock.calls.map(([q]) => String(q));
    // No rows read, nothing written.
    expect(sql.some((q) => /SELECT data FROM|record_key/.test(q))).toBe(false);
    expect(sql.some((q) => /^\s*(INSERT|UPDATE|DELETE)/i.test(q))).toBe(false);
  });

  it('the prompt is English; the descriptions follow the language of the person (AP9)', async () => {
    const fields = [{ name: 'status', type: 'select' as const, options: ['E', 'X'] }];
    await schlageBedeutungVor(7, 'auftraege', { fields }, 'en');
    await schlageBedeutungVor(7, 'auftraege', { fields }, 'de');
    const [[en], [de]] = createChatMessage.mock.calls as [
      [{ system: string }],
      [{ system: string }],
    ];
    expect(en.system).toContain('Answer only as JSON in this form');
    expect(en.system).toContain('value meanings in English;');
    expect(de.system).toContain('value meanings in German;');
  });
});

/**
 * Seen live after F1: for eight fields the stronger model wrote more than the 1024 tokens that
 * chat calls otherwise get. The truncated JSON arrived as an empty suggestion — “nothing
 * to suggest” instead of an error.
 */
describe('schlageBedeutungVor — Länge und unlesbare Antworten', () => {
  beforeEach(() => {
    query.mockReset();
    createChatMessage.mockReset();
    query.mockResolvedValue({ rows: [] });
  });

  it('gibt der Antwort Platz nach Feldzahl', async () => {
    createChatMessage.mockResolvedValue({ text: '{"fields":{}}' });
    const fields = Array.from({ length: 8 }, (_, i) => ({ name: `f${i}`, type: 'text' }));
    await schlageBedeutungVor(7, 'auftraege', { fields });
    const [params] = createChatMessage.mock.calls[0]!;
    expect((params as { maxTokens: number }).maxTokens).toBe(ausgabeGrenze(8));
    expect(ausgabeGrenze(8)).toBeGreaterThan(1024 * 2);
    expect(ausgabeGrenze(200)).toBe(8000);
  });

  it('meldet eine abgeschnittene Antwort als Fehler statt als leeren Vorschlag', async () => {
    createChatMessage.mockResolvedValue({
      text: '```json\n{"table":{"description":"Aufträge"},"fields":{"auf_nr":{"descr',
    });
    await expect(
      schlageBedeutungVor(7, 'auftraege', { fields: [{ name: 'auf_nr', type: 'text' }] })
    ).rejects.toMatchObject({ statusCode: 502, code: 'AI_REPLY_UNREADABLE' });
  });
});
