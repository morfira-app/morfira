import { describe, it, expect, vi, beforeEach } from 'vitest';

const query = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query, connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { AGENT_TOOLS } = await import('../services/ai/tools.js');
const addElement = AGENT_TOOLS.find((t) => t.definition.name === 'add_element')!;
const ctx = { appId: 203, username: 'admin' };

/** The known types, as they would come from the database. */
const TYPEN = [{ typ: 'detail-card' }, { typ: 'dialog' }, { typ: 'table' }];

/**
 * ADR 0124 — the fourth and fifth levels of the same class of error. From run 18:
 *   `data_source: { filter: "record_key = …" }` — there is no `filter`, valid are
 *   `filters`/`where`. Zod is not `strict`, so it silently discarded it and reported success;
 *   the original was stored, and the source never filtered.
 *   `config.children: [{ ref: "detail_card_3" }]` — element IDs are expected; the dialog
 *   stayed empty.
 */
describe('Unbekannte Felder in der Datenquelle', () => {
  beforeEach(() => {
    query.mockReset();
    query.mockResolvedValue({ rows: TYPEN });
  });

  it('lehnt `filter` ab — genau der Fall aus Lauf 18', async () => {
    await expect(
      addElement.handler(
        {
          pageId: 1,
          elementType: 'detail-card',
          dataSource: { type: 'record', collection: 'filme', filter: 'record_key = x' },
        },
        ctx
      )
    ).rejects.toThrow(/unknown field\(s\): filter/);
  });

  it('schlägt das gültige Feld vor', async () => {
    await expect(
      addElement.handler(
        {
          pageId: 1,
          elementType: 'detail-card',
          dataSource: { type: 'record', collection: 'x', filter: 'y' },
        },
        ctx
      )
    ).rejects.toThrow(/Did you mean: filters/);
  });

  it('nennt die gültigen Felder', async () => {
    await expect(
      addElement.handler(
        { pageId: 1, elementType: 'detail-card', dataSource: { type: 'record', quatsch: 1 } },
        ctx
      )
    ).rejects.toThrow(/Valid fields:.*collection.*/);
  });

  it('lässt eine gültige Quelle durch', async () => {
    query
      .mockResolvedValueOnce({ rows: TYPEN }) // types
      .mockResolvedValueOnce({ rows: [{ id: 1 }], rowCount: 1 }) // page belongs to the app
      .mockResolvedValueOnce({ rows: [{ app_slug: 'filme', schema: [] }] }) // corrections (ADR 0500)
      .mockResolvedValueOnce({ rows: [{ n: '0' }] }) // count
      .mockResolvedValueOnce({ rows: [{ id: 99 }] }) // insert
      .mockResolvedValueOnce({ rows: [] }) // no layout
      .mockResolvedValueOnce({ rows: [] }) // insert layout
      .mockResolvedValueOnce({ rows: [] }); // audit
    const out = await addElement.handler(
      {
        pageId: 1,
        elementType: 'detail-card',
        dataSource: { type: 'record', collection: 'filme', filters: { record_key: '${params.x}' } },
      },
      ctx
    );
    expect(out).toContain('"elementId":99');
  });
});

describe('config.children muss Element-IDs enthalten', () => {
  beforeEach(() => {
    query.mockReset();
    query.mockResolvedValue({ rows: TYPEN });
  });

  it('lehnt Objekte mit `ref` ab — genau der Fall aus Lauf 18', async () => {
    await expect(
      addElement.handler(
        { pageId: 1, elementType: 'dialog', config: { children: [{ ref: 'detail_card_3' }] } },
        ctx
      )
    ).rejects.toThrow(/children must be an array of element IDs/);
  });

  it('lehnt auch Ref-Namen als Zeichenketten ab', async () => {
    await expect(
      addElement.handler(
        { pageId: 1, elementType: 'dialog', config: { children: ['sammlung'] } },
        ctx
      )
    ).rejects.toThrow(/element IDs/);
  });

  it('verweist auf das Werkzeug, das die IDs liefert', async () => {
    await expect(
      addElement.handler({ pageId: 1, elementType: 'dialog', config: { children: ['x'] } }, ctx)
    ).rejects.toThrow(/list_page_elements/);
  });

  it('lässt eine leere Liste und echte IDs durch', async () => {
    for (const children of [[], [42, 43]]) {
      query.mockReset();
      query
        .mockResolvedValueOnce({ rows: TYPEN })
        .mockResolvedValueOnce({ rows: [{ id: 1 }], rowCount: 1 })
        .mockResolvedValueOnce({ rows: [{ app_slug: 'x', schema: [] }] })
        .mockResolvedValueOnce({ rows: [{ n: '0' }] })
        .mockResolvedValueOnce({ rows: [{ id: 99 }] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] });
      await expect(
        addElement.handler({ pageId: 1, elementType: 'dialog', config: { children } }, ctx)
      ).resolves.toContain('"elementId":99');
    }
  });

  it('ohne children passiert nichts — die meisten Elemente haben keine', async () => {
    query.mockReset();
    query
      .mockResolvedValueOnce({ rows: TYPEN })
      .mockResolvedValueOnce({ rows: [{ id: 1 }], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [{ app_slug: 'x', schema: [] }] })
      .mockResolvedValueOnce({ rows: [{ n: '0' }] })
      .mockResolvedValueOnce({ rows: [{ id: 99 }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });
    await expect(
      addElement.handler({ pageId: 1, elementType: 'table', config: {} }, ctx)
    ).resolves.toContain('"elementId":99');
  });
});
