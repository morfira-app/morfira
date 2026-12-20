import { describe, it, expect, vi, beforeEach } from 'vitest';

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { measureSchemaImpact } = await import('../services/records/schema-impact.js');

/** Answers in order: total count, then one measurement per change. */
let antworten: Array<{ rows: unknown[] }> = [];

/** First answer = total count of records, then one measurement per change. */
function withTotal(total: number, ...results: Array<{ rows: unknown[] }>) {
  antworten.push({ rows: [{ n: String(total) }] }, ...results);
}

/** Row shape of the measuring queries: example key + window total count. */
function hits(total: number, ...keys: string[]) {
  return { rows: keys.map((record_key) => ({ record_key, total: String(total) })) };
}

const istAufloesung = (sql: unknown) => /JOIN app\.application_record_schema/.test(String(sql));
/** The queries on the table — without the resolution of the collection (ADR 0211). */
const messungen = () => queryMock.mock.calls.filter((c) => !istAufloesung(c[0]));

beforeEach(() => {
  antworten = [];
  queryMock.mockReset();
  queryMock.mockImplementation((sql: string, params: unknown[] = []) =>
    Promise.resolve(
      istAufloesung(sql)
        ? { rows: [{ db_schema: 'app1', collection: params[1], fields: [], key_field: null }] }
        : { ...(antworten.shift() ?? { rows: [] }), rowCount: 1 }
    )
  );
});

describe('measureSchemaImpact', () => {
  it('spart sich jede Messung, wenn die Sammlung leer ist', async () => {
    withTotal(0);

    const impact = await measureSchemaImpact(1, 'c', [
      { kind: 'required_added', field: 'titel', touchesData: true },
    ]);

    expect(impact.totalRecords).toBe(0);
    expect(impact.impacts[0]).toMatchObject({ affected: 0, backfillable: false });
    expect(messungen()).toHaveLength(1); // only the total count
  });

  it('misst in der Tabelle der App — die Auflösung ist app-scoped', async () => {
    withTotal(3);
    await measureSchemaImpact(1, 'c', [{ kind: 'field_added', field: 'neu', touchesData: false }]);
    expect(queryMock.mock.calls[0]![1]).toEqual([1, 'c']);
    expect(String(messungen()[0]![0])).toContain('FROM "app1"."c" x');
  });

  it('liest für eine unbekannte Collection nichts und meldet null', async () => {
    queryMock.mockImplementation(() => Promise.resolve({ rows: [] }));
    const impact = await measureSchemaImpact(1, 'gibtsnicht', [
      { kind: 'required_added', field: 'a', touchesData: true },
    ]);
    expect(impact.totalRecords).toBe(0);
    expect(queryMock).toHaveBeenCalledTimes(1);
  });

  it('zählt bei einer Umbenennung die Werte am ALTEN Spaltennamen (sie wandern mit)', async () => {
    withTotal(400, hits(120, 'r1', 'r2'));

    const impact = await measureSchemaImpact(1, 'c', [
      { kind: 'field_renamed', field: 'bezeichnung', previousName: 'titel', touchesData: true },
    ]);

    expect(impact.impacts[0]).toMatchObject({
      affected: 120,
      examples: ['r1', 'r2'],
      backfillable: true,
    });
    // The old name is asked for — the projection still knows the column that way.
    expect(messungen()[1]![1]).toEqual(['titel']);
  });

  it('zählt bei nachträglichem required die Datensätze ohne Wert', async () => {
    withTotal(412, hits(12, 'r9'));

    const impact = await measureSchemaImpact(1, 'c', [
      { kind: 'required_added', field: 'betrag', touchesData: true },
    ]);

    expect(impact).toMatchObject({ totalRecords: 412 });
    expect(impact.impacts[0]).toMatchObject({ affected: 12, backfillable: false });
    // `data` leaves out empty columns (jsonb_strip_nulls) — “no key” means NULL, exactly what
    // SET NOT NULL would fail on.
    expect(String(messungen()[1]![0])).toMatch(/NOT \(data \? \$1\)/);
    expect(messungen()[1]![1]).toEqual(['betrag']);
  });

  it('findet vor einem unique die bestehenden Dubletten', async () => {
    withTotal(50, hits(4, 'a', 'b'));

    const impact = await measureSchemaImpact(1, 'c', [
      { kind: 'unique_added', field: 'nummer', touchesData: true },
    ]);

    expect(impact.impacts[0]).toMatchObject({ affected: 4, backfillable: false });
    expect(String(messungen()[1]![0])).toMatch(/HAVING COUNT\(\*\) > 1/);
  });

  it('rechnet bei einem Typwechsel jede Lesart durch und nennt die Werte, die nicht passen', async () => {
    withTotal(200, {
      rows: [
        { v: '12,50', n: '7' },
        { v: 'x', n: '3' },
      ],
    });

    const impact = await measureSchemaImpact(1, 'c', [
      { kind: 'type_changed', field: 'betrag', from: 'text', to: 'number', touchesData: true },
    ]);

    // On the real column, counted per text (ADR 0267) — the same calculation as the type change.
    expect(String(messungen()[1]![0])).toContain('SELECT "betrag"::text AS v');
    expect(String(messungen()[1]![0])).toContain('GROUP BY 1');
    expect(impact.impacts[0]).toMatchObject({
      affected: 3,
      examples: ['x'],
      backfillable: false,
      conversion: { recommended: 'de', ambiguous: false },
    });
    const readings = impact.impacts[0]!.conversion!.readings;
    expect(readings.map((r) => [r.reading, r.lost])).toEqual([
      ['de', 3],
      ['en', 10],
    ]);
    expect(readings[0]!.samples).toEqual([{ value: '12,50', result: '12.50' }]);
    expect(readings[0]).not.toHaveProperty('mapping');
  });

  it('zählt bei einem entfernten Feld die Werte, die mit der Spalte gehen', async () => {
    withTotal(90, hits(40, 'q'));

    const impact = await measureSchemaImpact(1, 'c', [
      { kind: 'field_removed', field: 'notiz', touchesData: true },
    ]);

    expect(impact.impacts[0]).toMatchObject({ affected: 40, backfillable: false });
    expect(messungen()[1]![1]).toEqual(['notiz']);
  });

  it('in einen Text geht jeder Wert — es bleibt die Wahl des Formats', async () => {
    withTotal(200, { rows: [{ v: '1234.50', n: '2' }] });

    const impact = await measureSchemaImpact(1, 'c', [
      { kind: 'type_changed', field: 'betrag', from: 'number', to: 'text', touchesData: true },
    ]);

    expect(impact.impacts[0]!.affected).toBe(0);
    expect(impact.impacts[0]!.conversion).toMatchObject({ recommended: 'iso', ambiguous: false });
    expect(impact.impacts[0]!.conversion!.readings[1]!.samples).toEqual([
      { value: '1234.50', result: '1.234,50' },
    ]);
  });

  it('fragt nicht nach, wenn die Spalte gleich bleibt (Text → Auswahl)', async () => {
    withTotal(200);

    const impact = await measureSchemaImpact(1, 'c', [
      { kind: 'type_changed', field: 'status', from: 'text', to: 'select', touchesData: true },
    ]);

    expect(impact.impacts[0]!.affected).toBe(0);
    expect(messungen()).toHaveLength(1);
  });

  it('zählt Datensätze, die einen entfallenen Auswahlwert tragen', async () => {
    withTotal(80, hits(7, 'p'));

    const impact = await measureSchemaImpact(1, 'c', [
      {
        kind: 'option_removed',
        field: 'status',
        removedOptions: ['geprüft'],
        touchesData: true,
      },
    ]);

    expect(impact.impacts[0]!.affected).toBe(7);
    expect(messungen()[1]![1]).toEqual(['status', ['geprüft']]);
  });

  it('meldet folgenlose Änderungen ohne Datenbank-Frage', async () => {
    withTotal(99);

    const impact = await measureSchemaImpact(1, 'c', [
      { kind: 'field_added', field: 'neu', touchesData: false },
      { kind: 'key_field_changed', field: 'nummer', touchesData: false },
    ]);

    expect(impact.impacts.every((i) => i.affected === 0)).toBe(true);
    expect(messungen()).toHaveLength(1);
  });

  it('misst mehrere Änderungen nebeneinander', async () => {
    withTotal(300, hits(5, 'a'), hits(2, 'b'));

    const impact = await measureSchemaImpact(1, 'c', [
      { kind: 'field_renamed', field: 'neu', previousName: 'alt', touchesData: true },
      { kind: 'required_added', field: 'pflicht', touchesData: true },
    ]);

    expect(impact.impacts.map((i) => i.affected)).toEqual([5, 2]);
  });
});

// “Backfill” (updating values on rename, filling in a default) no longer exists since ADR 0212:
// renaming is RENAME COLUMN, a default is the column's DEFAULT — the DDL service checks
// both against real Postgres (acceptance), not a mock.
