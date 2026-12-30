import { describe, it, expect, vi, beforeEach } from 'vitest';

const query = vi.fn();
const clientQuery = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: {
    query,
    connect: vi.fn(async () => ({ query: clientQuery, release: vi.fn() })),
    on: vi.fn(),
  },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { AGENT_TOOLS } = await import('../services/ai/tools.js');
const { bestaetigungsCode } = await import('../services/ai/bestaetigung.js');
type Anfrage = import('../services/ai/bestaetigung.js').Bestaetigungsanfrage;

const deleteElement = AGENT_TOOLS.find((t) => t.definition.name === 'delete_element')!;
const deletePage = AGENT_TOOLS.find((t) => t.definition.name === 'delete_page')!;
const basis = { appId: 7, username: 'a' };

/** Elements of app 7 — what the app-scoped SELECT finds. */
const ELEMENTE = [
  { id: 4, page_id: 10, element_type: 'kpi', ref_name: 'umsatz' },
  { id: 5, page_id: 10, element_type: 'table', ref_name: null },
  { id: 9, page_id: 11, element_type: 'chart', ref_name: 'verlauf' },
];
const SEITEN = [
  { id: 3, slug: 'alt', title: 'Alt' },
  { id: 6, slug: 'leer', title: 'Leer' },
];

function datenbank(): void {
  query.mockImplementation((sql: unknown, params?: unknown[]) => {
    const s = String(sql);
    const ids = Array.isArray(params?.[0]) ? (params[0] as number[]) : [];
    if (s.includes('WHERE e.id = ANY')) {
      return Promise.resolve({ rows: ELEMENTE.filter((e) => ids.includes(e.id)) });
    }
    if (s.includes('FROM app.application_page WHERE id = ANY')) {
      return Promise.resolve({ rows: SEITEN.filter((p) => ids.includes(p.id)) });
    }
    if (s.includes('parent_id = ANY')) {
      return Promise.resolve({ rows: [{ parent_id: 3, count: '2' }] });
    }
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
  clientQuery.mockImplementation((sql: unknown) => {
    if (String(sql).includes('SELECT id, layout')) {
      return Promise.resolve({
        rows: [
          { id: 1, layout: { items: [{ elementId: 4 }, { elementId: 5 }, { elementId: 7 }] } },
          { id: 2, layout: { items: [{ elementId: 9 }] } },
        ],
      });
    }
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
}

const geloescht = (): string[] =>
  [...query.mock.calls, ...clientQuery.mock.calls]
    .map((c) => String(c[0]))
    .filter((s) => /^\s*DELETE/i.test(s));

beforeEach(() => {
  query.mockReset();
  clientQuery.mockReset();
  datenbank();
});

/**
 * BA21: tidying a page cost one code per element — eight deletions, eight codes, eight turns.
 * Now one call takes the whole list, and one code covers exactly that set.
 */
describe('delete_element: ein Code für mehrere Elemente', () => {
  it('fragt einmal für die ganze Menge und nennt jedes Element', async () => {
    const confirmations: Anfrage[] = [];
    const out = JSON.parse(
      await deleteElement.handler({ elementIds: [9, 4, 5] }, { ...basis, confirmations })
    ) as { executed: boolean };

    expect(out.executed).toBe(false);
    expect(geloescht()).toEqual([]);
    expect(confirmations).toHaveLength(1);
    const anfrage = confirmations[0]!;
    // The target is the sorted id list — the order of the call does not matter.
    expect(anfrage.code).toBe(bestaetigungsCode(basis, 7, 'delete_element', '4,5,9'));
    for (const teil of ['kpi #4', 'umsatz', 'table #5', 'chart #9', 'verlauf', '#10', '#11']) {
      expect(anfrage.beschreibung).toContain(teil);
    }
    expect(anfrage.beschreibung).toMatch(/^Delete 3 elements:|^3 Elemente löschen:/);
  });

  it('löscht mit dem Code der Menge alles in einer Transaktion und räumt die Layouts', async () => {
    const code = bestaetigungsCode(basis, 7, 'delete_element', '4,5,9');
    const out = JSON.parse(
      await deleteElement.handler(
        { elementIds: [4, 5, 9] },
        { ...basis, humanMessage: `LÖSCHEN ${code}` }
      )
    ) as { deleted: boolean; elementIds: number[] };

    expect(out).toMatchObject({ deleted: true, elementIds: [4, 5, 9] });
    const imClient = clientQuery.mock.calls.map((c) => String(c[0]));
    expect(imClient[0]).toBe('BEGIN');
    expect(imClient.at(-1)).toBe('COMMIT');
    const loeschen = clientQuery.mock.calls.find((c) =>
      String(c[0]).includes('DELETE FROM app.application_page_element')
    )!;
    expect(loeschen[1]).toEqual([[4, 5, 9]]);
    const layouts = clientQuery.mock.calls
      .filter((c) => String(c[0]).includes('UPDATE app.application_page_layout'))
      .map((c) => [c[1]![1], JSON.parse(c[1]![0] as string)]);
    expect(layouts).toEqual([
      [1, { items: [{ elementId: 7 }] }],
      [2, { items: [] }],
    ]);
  });

  it('der Code einer anderen Menge bestätigt nicht', async () => {
    const andererCode = bestaetigungsCode(basis, 7, 'delete_element', '4,5');
    const confirmations: Anfrage[] = [];
    const out = JSON.parse(
      await deleteElement.handler(
        { elementIds: [4, 5, 9] },
        { ...basis, humanMessage: `LÖSCHEN ${andererCode}`, confirmations }
      )
    ) as { executed: boolean };

    expect(out.executed).toBe(false);
    expect(geloescht()).toEqual([]);
    expect(confirmations[0]!.code).not.toBe(andererCode);
  });

  it('weist die ganze Menge ab, wenn ein Element nicht zur App gehört', async () => {
    const code = bestaetigungsCode(basis, 7, 'delete_element', '4,77');
    await expect(
      deleteElement.handler({ elementIds: [4, 77] }, { ...basis, humanMessage: code })
    ).rejects.toMatchObject({ statusCode: 404, message: expect.stringContaining('77') });
    expect(geloescht()).toEqual([]);
  });

  it('elementId allein verhält sich wie bisher — derselbe Code, dieselbe Antwort', async () => {
    const confirmations: Anfrage[] = [];
    await deleteElement.handler({ elementId: 4 }, { ...basis, confirmations });
    expect(confirmations[0]!.code).toBe(bestaetigungsCode(basis, 7, 'delete_element', '4'));
    expect(confirmations[0]!.beschreibung).toMatch(/kpi #4 \(.umsatz.\)/);

    const code = bestaetigungsCode(basis, 7, 'delete_element', '4');
    const out = JSON.parse(
      await deleteElement.handler({ elementId: 4 }, { ...basis, humanMessage: `LÖSCHEN ${code}` })
    ) as Record<string, unknown>;
    expect(out).toMatchObject({ deleted: true, elementId: 4 });
    expect(out['elementIds']).toBeUndefined();
  });

  it('lehnt leere, zu lange oder nicht-numerische Listen ab', async () => {
    for (const elementIds of [[], ['4'], Array.from({ length: 26 }, (_, i) => i + 1)]) {
      await expect(deleteElement.handler({ elementIds }, basis)).rejects.toMatchObject({
        statusCode: 400,
      });
    }
    await expect(deleteElement.handler({}, basis)).rejects.toMatchObject({ statusCode: 400 });
  });
});

describe('delete_page: ein Code für mehrere Seiten', () => {
  it('fragt einmal, nennt jede Seite samt Unterseiten und löscht mit einer Anweisung', async () => {
    const confirmations: Anfrage[] = [];
    await deletePage.handler({ pageIds: [6, 3] }, { ...basis, confirmations });
    expect(confirmations).toHaveLength(1);
    expect(confirmations[0]!.code).toBe(bestaetigungsCode(basis, 7, 'delete_page', '3,6'));
    expect(confirmations[0]!.beschreibung).toMatch(/\/alt\) (with|samt) 2/);
    expect(confirmations[0]!.beschreibung).toContain('/leer');
    expect(geloescht()).toEqual([]);

    const code = confirmations[0]!.code;
    const out = JSON.parse(
      await deletePage.handler({ pageIds: [3, 6] }, { ...basis, humanMessage: code })
    ) as { pages: unknown[] };
    expect(out.pages).toEqual([
      { pageId: 3, slug: 'alt', subpagesDeleted: 2 },
      { pageId: 6, slug: 'leer', subpagesDeleted: 0 },
    ]);
    expect(geloescht()).toHaveLength(1);
  });

  it('weist teilweise fremde Seiten ab', async () => {
    await expect(deletePage.handler({ pageIds: [3, 99] }, basis)).rejects.toMatchObject({
      statusCode: 404,
    });
  });
});
