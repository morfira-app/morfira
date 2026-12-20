import { describe, it, expect, vi, beforeEach } from 'vitest';

const query = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: (...args: unknown[]) => query(...args), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const {
  clearElementLayout,
  loadElementLayout,
  loadElementLayouts,
  mergeElementLayout,
  saveElementLayout,
  LayoutTooLargeError,
  MAX_LAYOUT_BYTES,
} = await import('../services/element-layout-service.js');

/**
 * The commitment of ADR 0075: the personal layout is stored per (element, user) in the database.
 *
 * Two design decisions are recorded here: the state is **replaced**, not merged (otherwise a
 * deleted filter could not be told apart from “unchanged”), and the page load fetches all layouts
 * in **one** query instead of one per element.
 */

beforeEach(() => query.mockReset());

describe('loadElementLayouts', () => {
  it('holt alle Elemente in einer Abfrage', async () => {
    query.mockResolvedValue({
      rows: [
        { element_id: 7, state: { hiddenFields: ['a'] } },
        { element_id: 9, state: { sorting: [] } },
      ],
    });
    const out = await loadElementLayouts([7, 8, 9], 'erika');

    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0]?.[1]).toEqual([[7, 8, 9], 'erika']);
    expect(out).toEqual({ 7: { hiddenFields: ['a'] }, 9: { sorting: [] } });
  });

  it('fasst ohne Elemente gar keine Datenbank an', async () => {
    expect(await loadElementLayouts([], 'erika')).toEqual({});
    expect(query).not.toHaveBeenCalled();
  });
});

describe('loadElementLayout', () => {
  it('gibt null zurück, wenn nichts gespeichert ist', async () => {
    query.mockResolvedValue({ rows: [] });
    expect(await loadElementLayout(7, 'erika')).toBeNull();
  });
});

describe('saveElementLayout', () => {
  it('ersetzt den Zustand statt ihn zu mergen', async () => {
    query.mockResolvedValue({ rows: [] });
    await saveElementLayout(1, 7, 'erika', { hiddenFields: ['a'] });

    const [sql, values] = query.mock.calls[0] ?? [];
    expect(String(sql)).toContain('ON CONFLICT (element_id, username)');
    expect(String(sql)).toContain('SET state = EXCLUDED.state');
    expect(values).toEqual([1, 7, 'erika', '{"hiddenFields":["a"]}']);
  });

  it('weist einen überlangen Zustand ab, statt ihn zu speichern', async () => {
    const riesig = { daten: 'x'.repeat(MAX_LAYOUT_BYTES) };
    await expect(saveElementLayout(1, 7, 'erika', riesig)).rejects.toBeInstanceOf(
      LayoutTooLargeError
    );
    expect(query).not.toHaveBeenCalled();
  });
});

describe('mergeElementLayout (ADR 0535)', () => {
  it('führt die Schlüssel in einer Anweisung ein, mit der Größengrenze am Stand der Zeile', async () => {
    query.mockResolvedValue({ rows: [], rowCount: 1 });
    await mergeElementLayout(1, 7, 'erika', { recent: ['a'] });

    const [sql, values] = query.mock.calls[0] ?? [];
    expect(String(sql)).toContain('state || EXCLUDED.state');
    expect(String(sql)).toMatch(
      /WHERE length\(\(app\.application_element_layout\.state \|\| EXCLUDED\.state\)::text\) <= \$5/
    );
    expect(values).toEqual([1, 7, 'erika', '{"recent":["a"]}', MAX_LAYOUT_BYTES]);
  });

  it('wird es zusammen zu groß, schreibt die Datenbank nichts — und das ist ein Fehler', async () => {
    query.mockResolvedValue({ rows: [], rowCount: 0 });
    await expect(mergeElementLayout(1, 7, 'erika', { a: 1 })).rejects.toBeInstanceOf(
      LayoutTooLargeError
    );
  });

  it('ein überlanges Stück erreicht die Datenbank gar nicht', async () => {
    await expect(
      mergeElementLayout(1, 7, 'erika', { daten: 'x'.repeat(MAX_LAYOUT_BYTES) })
    ).rejects.toBeInstanceOf(LayoutTooLargeError);
    expect(query).not.toHaveBeenCalled();
  });
});

describe('clearElementLayout', () => {
  it('löscht genau den eigenen Eintrag', async () => {
    query.mockResolvedValue({ rows: [] });
    await clearElementLayout(7, 'erika');
    expect(query.mock.calls[0]?.[1]).toEqual([7, 'erika']);
  });
});
