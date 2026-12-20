import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const runJsTransform = vi.fn();
vi.mock('../services/skills/sandbox/js-runner.js', () => ({
  runJsTransform: (...args: unknown[]) => runJsTransform(...args),
}));

const {
  applyFunctionColumns,
  collectFunctionColumns,
  MAX_FUNCTION_COLUMNS,
  MAX_FUNCTION_COLUMN_ROWS,
} = await import('../services/table-function-columns.js');

/**
 * The promise of ADR 0073: a column may name a **stored** computation rule — and
 * a failure in it costs the column, never the list.
 *
 * The test is not the computing (the sandbox does that, checked in `js-runner.test.ts`),
 * but the mapping: a result of the wrong length would assign values to the wrong rows — a
 * silent corruption that would be worse than an empty column.
 */

const fnRow = { name: 'marge', code: 'function transform(rows){return []}', timeout_ms: 1000 };

/** A client that answers the rules query. */
function clientWith(rows: unknown[]) {
  return { query: vi.fn().mockResolvedValue({ rows, rowCount: rows.length }) } as never;
}

const config = {
  columns: [
    { field: 'nr', title: 'Nr' },
    { field: 'marge', title: 'Marge', computed: { op: 'function', fn: 'marge' } },
  ],
};

beforeEach(() => {
  runJsTransform.mockReset();
});

describe('collectFunctionColumns', () => {
  it('findet nur Spalten mit Vorschrift', () => {
    expect(collectFunctionColumns(config)).toEqual([{ field: 'marge', fn: 'marge' }]);
  });

  it('übergeht halbe Angaben und fremde Rechenarten', () => {
    expect(
      collectFunctionColumns({
        columns: [
          { field: 'a', computed: { op: 'function' } },
          { field: 'b', computed: { op: 'function', fn: '' } },
          { field: '', computed: { op: 'function', fn: 'x' } },
          { field: 'd', computed: { op: 'add', fields: ['x', 'y'] } },
        ],
      })
    ).toEqual([]);
  });

  it('deckelt die Zahl der Vorschriften je Element', () => {
    const many = {
      columns: Array.from({ length: MAX_FUNCTION_COLUMNS + 3 }, (_, i) => ({
        field: `f${i}`,
        computed: { op: 'function', fn: 'x' },
      })),
    };
    expect(collectFunctionColumns(many)).toHaveLength(MAX_FUNCTION_COLUMNS);
  });

  it('ist still bei fremden Konfigurationen', () => {
    expect(collectFunctionColumns(null)).toEqual([]);
    expect(collectFunctionColumns({ columns: 'keine Liste' })).toEqual([]);
  });
});

describe('applyFunctionColumns', () => {
  it('schreibt einen Wert je Zeile in die Zeilen', async () => {
    runJsTransform.mockResolvedValue({ ok: true, value: [10, 20], durationMs: 1 });
    const rows: Record<string, unknown>[] = [{ nr: 'A' }, { nr: 'B' }];

    await applyFunctionColumns(config, rows, 1, clientWith([fnRow]));

    expect(rows).toEqual([
      { nr: 'A', marge: 10 },
      { nr: 'B', marge: 20 },
    ]);
    // One run for all rows — not one per cell.
    expect(runJsTransform).toHaveBeenCalledTimes(1);
    expect(runJsTransform.mock.calls[0]?.[1]).toEqual(rows);
  });

  it('lässt die Spalte leer, wenn das Ergebnis nicht zur Zeilenzahl passt', async () => {
    runJsTransform.mockResolvedValue({ ok: true, value: [10], durationMs: 1 });
    const rows: Record<string, unknown>[] = [{ nr: 'A' }, { nr: 'B' }];

    await applyFunctionColumns(config, rows, 1, clientWith([fnRow]));

    expect(rows).toEqual([{ nr: 'A' }, { nr: 'B' }]);
  });

  it('lässt die Spalte leer, wenn die Vorschrift scheitert', async () => {
    runJsTransform.mockResolvedValue({ ok: false, error: 'TypeError: x', durationMs: 1 });
    const rows: Record<string, unknown>[] = [{ nr: 'A' }];

    await applyFunctionColumns(config, rows, 1, clientWith([fnRow]));

    expect(rows).toEqual([{ nr: 'A' }]);
  });

  it('rechnet gar nicht, wenn die Vorschrift fehlt oder deaktiviert ist', async () => {
    const rows: Record<string, unknown>[] = [{ nr: 'A' }];

    await applyFunctionColumns(config, rows, 1, clientWith([]));

    expect(runJsTransform).not.toHaveBeenCalled();
    expect(rows).toEqual([{ nr: 'A' }]);
  });

  it('rechnet oberhalb der Zeilengrenze nicht — der Satz reist als JSON in die Sandbox', async () => {
    const rows = Array.from({ length: MAX_FUNCTION_COLUMN_ROWS + 1 }, (_, i) => ({ nr: i }));

    await applyFunctionColumns(config, rows, 1, clientWith([fnRow]));

    expect(runJsTransform).not.toHaveBeenCalled();
  });

  it('fasst keine Datenbank an, wenn keine Spalte eine Vorschrift nennt', async () => {
    const client = clientWith([fnRow]);
    await applyFunctionColumns({ columns: [{ field: 'nr' }] }, [{ nr: 'A' }], 1, client);
    expect((client as unknown as { query: ReturnType<typeof vi.fn> }).query).not.toHaveBeenCalled();
  });
});
