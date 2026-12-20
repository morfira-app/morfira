import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn(), connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
vi.mock('../services/connectors/index.js', () => ({ queryConnector: vi.fn() }));

import { pool, queryReadOnly } from '../db/pool.js';
import { queryConnector } from '../services/connectors/index.js';
import '../services/data-sources/sources/record.js';
import '../services/data-sources/sources/sql.js';
import { getDataSourceHandler } from '../services/data-sources/registry.js';
import { visibleRangeFor, wrapSqlInRange } from '../services/data-sources/visible-range.js';
import { reportsTruncation } from '../services/data-sources/truncation.js';
import { buildRangeCondition } from '../services/records/record-query.js';
import type { ContextTree, ElementValue } from '@morfira/types';

/**
 * ADR 0307 — the calendar loads only its visible period, and a truncated source makes itself known
 * all the way to the user. Here: the calculation (which period, which filter) and the wiring in the
 * sources; what Postgres makes of it is checked by `kalender-zeitraum-pg.test.ts`.
 */

function ctx(elements: Record<string, ElementValue> = {}): ContextTree {
  return {
    app: { APP_ID: 1 },
    page: { elements },
    params: {},
    user: {},
    sys: {},
    flow: {},
  } as unknown as ContextTree;
}

const kalender = (config: Record<string, unknown>) => ({
  element_type: 'calendar',
  ref_name: 'plan',
  config: { dateColumn: 'beginn', endColumn: 'ende', loadVisibleRange: true, ...config },
});

describe('welcher Zeitraum geladen wird', () => {
  it('ohne loadVisibleRange keiner — und nur beim Kalender', () => {
    expect(
      visibleRangeFor(kalender({ loadVisibleRange: false }), ctx(), '2026-10-19')
    ).toBeUndefined();
    expect(
      visibleRangeFor({ ...kalender({}), element_type: 'table' }, ctx(), '2026-10-19')
    ).toBeUndefined();
  });

  it('beim ersten Laden der Monat um heute, eine Woche Puffer zu beiden Seiten', () => {
    // October 2026: grid Mon 09/28 – Sun 11/08.
    expect(visibleRangeFor(kalender({}), ctx(), '2026-10-19')).toEqual({
      start: 'beginn',
      end: 'ende',
      from: '2026-09-21',
      to: '2026-11-15',
    });
  });

  it('Woche und Ressourcen: Montag bis Sonntag, Ressourcen nur mit Ressourcenspalte', () => {
    const woche = { from: '2026-10-12', to: '2026-11-01' };
    expect(visibleRangeFor(kalender({ view: 'week' }), ctx(), '2026-10-19')).toMatchObject(woche);
    expect(
      visibleRangeFor(
        kalender({ view: 'resources', resourceColumn: 'kolonne' }),
        ctx(),
        '2026-10-25'
      )
    ).toMatchObject(woche);
    // without a resource column the calendar opens in month view
    expect(visibleRangeFor(kalender({ view: 'resources' }), ctx(), '2026-10-19')).toMatchObject({
      from: '2026-09-21',
    });
  });

  it('der vom Browser gemeldete Zeitraum gilt; Unlesbares fällt auf die Vorgabe zurück', () => {
    const gemeldet = ctx({
      plan: { value: null, _type: 'calendar', from: '2027-03-01', to: '2027-03-07' },
    });
    expect(visibleRangeFor(kalender({}), gemeldet, '2026-10-19')).toMatchObject({
      from: '2027-02-22',
      to: '2027-03-14',
    });
    for (const [from, to] of [
      ['2027-02-30', '2027-03-07'],
      ['2027-03-07', '2027-03-01'],
      ['${page.elements.x.from}', '2027-03-07'],
    ] as const) {
      const kaputt = ctx({ plan: { value: null, _type: 'calendar', from, to } });
      expect(visibleRangeFor(kalender({}), kaputt, '2026-10-19')).toMatchObject({
        from: '2026-09-21',
      });
    }
  });

  it('ohne Endspalte nur der Beginn; ohne Datumsspalte die Vorgabe `date`', () => {
    expect(
      visibleRangeFor({ ...kalender({}), config: { loadVisibleRange: true } }, ctx(), '2026-10-19')
    ).toMatchObject({ start: 'date', end: null });
  });
});

describe('der Filter', () => {
  it('record: Beginn ≤ bis und (Ende, sonst Beginn) ≥ von, als Kalendertag, alles gebunden', () => {
    const werte: unknown[] = [];
    const sql = buildRangeCondition(
      { start: 'beginn', end: 'ende', from: '2026-10-12', to: '2026-11-01' },
      werte
    );
    expect(sql).toBe(
      "(left(data->>$1, 10) <= $4 AND left(coalesce(nullif(data->>$2, ''), data->>$3), 10) >= $5)"
    );
    expect(werte).toEqual(['beginn', 'ende', 'beginn', '2026-11-01', '2026-10-12']);
  });

  it('SQL: in eine Unterabfrage gelegt, Semikolon weg, Kommentar endet vor der Klammer', () => {
    const r = wrapSqlInRange(
      'SELECT * FROM auftraege WHERE kunde = $1 -- nur offene\n;  ',
      ['K1'],
      { start: 'datum', end: 'en"de', from: '2026-10-12', to: '2026-11-01' }
    );
    expect(r.text).toBe(
      'SELECT * FROM (\nSELECT * FROM auftraege WHERE kunde = $1 -- nur offene\n) AS kalender_zeitraum ' +
        'WHERE left(CAST(kalender_zeitraum."datum" AS text), 10) <= $2 AND ' +
        'left(coalesce(nullif(CAST(kalender_zeitraum."en""de" AS text), \'\'), ' +
        'CAST(kalender_zeitraum."datum" AS text)), 10) >= $3'
    );
    expect(r.values).toEqual(['K1', '2026-11-01', '2026-10-12']);
  });
});

describe('in den Quellen', () => {
  const queryMock = vi.mocked(pool.query);
  const readOnlyMock = vi.mocked(queryReadOnly);
  const connectorMock = vi.mocked(queryConnector);
  const zeitraum = { start: 'beginn', end: 'ende', from: '2026-10-12', to: '2026-11-01' };
  const optionen = {
    context: ctx(),
    isAdmin: false,
    collectDebug: false,
    enforceReadOnly: true,
    bypassCache: false,
  };

  beforeEach(() => {
    queryMock.mockReset();
    readOnlyMock.mockReset();
    connectorMock.mockReset();
  });

  /** Existing data of the collection `auftraege`: first the table resolution, then `n` rows. */
  function bestand(n: number) {
    queryMock.mockImplementation(((sql: string) =>
      Promise.resolve(
        /JOIN app\.application_record_schema/.test(sql)
          ? { rows: [{ db_schema: 'app1', collection: 'auftraege', fields: [], key_field: null }] }
          : {
              rows: Array.from({ length: n }, (_, i) => ({
                record_key: `k${i}`,
                data: {},
                created_at: new Date(0),
                updated_at: new Date(0),
              })),
            }
      )) as never);
  }
  const datensatzAbfrage = () =>
    queryMock.mock.calls.find((c) => String(c[0]).includes('FROM "app1"."auftraege"'));

  it('record hängt die Bedingung an — ohne Zeitraum nicht', async () => {
    bestand(2);
    const record = getDataSourceHandler('record')!;
    await record(
      { type: 'record', collection: 'auftraege' },
      { ...optionen, visibleRange: zeitraum }
    );
    const [sql, werte] = datensatzAbfrage()!;
    expect(String(sql)).toContain('left(coalesce(nullif(data->>');
    expect(werte).toEqual(expect.arrayContaining(['2026-10-12', '2026-11-01']));
    queryMock.mockClear();
    bestand(2);
    await record({ type: 'record', collection: 'auftraege' }, optionen);
    expect(String(datensatzAbfrage()![0])).not.toContain('left(');
  });

  it('record meldet die Kappung bis zum Anwender — nicht bei ausdrücklichem limit', async () => {
    const record = getDataSourceHandler('record')!;
    bestand(1001);
    const ohne = await record({ type: 'record', collection: 'auftraege' }, optionen);
    expect(ohne.rows).toHaveLength(1000);
    expect(ohne.truncatedAt).toBe(1000);
    expect(ohne.debug).toBeUndefined();
    bestand(51);
    const mit = await record({ type: 'record', collection: 'auftraege', limit: 50 }, optionen);
    expect(mit.rows).toHaveLength(50);
    expect(mit.truncatedAt).toBeUndefined();
    bestand(1000);
    expect((await record({ type: 'record', collection: 'auftraege' }, optionen)).truncatedAt).toBe(
      undefined
    );
  });

  it('SQL auf der eigenen Datenbank wird gehüllt, über eine Verbindung nicht', async () => {
    readOnlyMock.mockResolvedValue({ rows: [] } as never);
    connectorMock.mockResolvedValue([] as never);
    const sql = getDataSourceHandler('sql')!;
    await sql(
      { type: 'sql', query: 'SELECT * FROM auftraege' },
      { ...optionen, visibleRange: zeitraum }
    );
    const [text, werte] = readOnlyMock.mock.calls[0]!;
    expect(text).toMatch(
      /^SELECT \* FROM \(\nSELECT \* FROM auftraege\n\) AS kalender_zeitraum WHERE/
    );
    expect(werte).toEqual(['2026-11-01', '2026-10-12']);

    await sql(
      { type: 'sql', query: 'SELECT * FROM auftraege', connectionId: 3 },
      { ...optionen, visibleRange: zeitraum }
    );
    expect(connectorMock.mock.calls[0]![2]).toBe('SELECT * FROM auftraege');
  });

  it('die Lese-Prüfung sieht die Abfrage der Quelle, nicht erst die Hülle', async () => {
    const sql = getDataSourceHandler('sql')!;
    await expect(
      sql({ type: 'sql', query: 'DELETE FROM auftraege' }, { ...optionen, visibleRange: zeitraum })
    ).rejects.toThrow();
    expect(readOnlyMock).not.toHaveBeenCalled();
  });
});

describe('wer die Kappung meldet', () => {
  it('jedes Element außer der Tabelle mit serverseitigem Blättern', () => {
    expect(reportsTruncation({ element_type: 'calendar', config: {} })).toBe(true);
    expect(reportsTruncation({ element_type: 'table', config: { options: {} } })).toBe(true);
    expect(reportsTruncation({ element_type: 'table', config: null })).toBe(true);
    expect(
      reportsTruncation({ element_type: 'table', config: { options: { serverMode: true } } })
    ).toBe(false);
  });
});
