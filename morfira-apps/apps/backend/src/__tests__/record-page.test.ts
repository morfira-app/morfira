import { describe, it, expect } from 'vitest';

import {
  buildRecordGroupSql,
  MAX_GROUPS,
  buildRecordPageSql,
  buildRecordAggregateSql,
  buildRecordWhereClause,
} from '../services/records/record-page.js';

/**
 * Server-side paging over the record store (ADR 0078) — the pure SQL builders.
 *
 * The most dangerous error would not be a wrong LIMIT, but a **lost filter layer**:
 * the data source brings its own, often token-resolved filters (`${user.TENANT}`), and a
 * paging path that skips them shows page by page data that the read path would never have released.
 */

const BASE = { allowedFields: ['name', 'ort'], limit: 25, offset: 0 };

/** The read projection of a collection table (ADR 0211) — app and collection are in it. */
const SRC = '(SELECT x.record_key, … FROM "crm"."kunden" x)';

describe('buildRecordPageSql', () => {
  it('liest aus der Projektion der Tabelle und zählt über dieselbe Bedingung wie es liest', () => {
    const b = buildRecordPageSql(SRC, BASE);

    // Since ADR 0211 the source itself binds app and collection (one table per collection in the
    // app's schema) — no more app_id/collection filter that one could get beyond.
    expect(b.rowsSql).toContain(`FROM ${SRC} r`);
    expect(b.countSql).toContain(`FROM ${SRC} r`);
    // Rows and count must carry the same WHERE condition — otherwise the table shows a
    // page count that does not match its rows.
    const where = (sql: string) => sql.slice(sql.indexOf('WHERE')).split(/ ORDER BY/)[0];
    expect(where(b.rowsSql)).toBe(where(b.countSql));
  });

  it('trägt die Filter der Datenquelle mit — beide Schichten, nicht nur die der Tabelle', () => {
    const b = buildRecordPageSql(SRC, {
      ...BASE,
      baseFilters: { mandant: 'acme' },
      filters: [{ field: 'name', value: 'ada' }],
    });

    // The source's tenant filter is a visibility boundary. If it were dropped here, the
    // user would see, by paging, records that the normal read path denies them.
    expect(b.rowsValues).toContain('acme');
    expect(b.rowsValues).toContain('%ada%');
    // …and the count likewise, otherwise the total alone would betray the foreign data.
    expect(b.countValues).toContain('acme');
  });

  it('übergeht einen Header-Filter auf einem Feld außerhalb der Spalten-Whitelist', () => {
    const b = buildRecordPageSql(SRC, {
      ...BASE,
      filters: [{ field: 'gehalt', value: '5000' }],
    });

    expect(b.rowsValues).not.toContain('%5000%');
  });

  it('sortiert nur nach einem Feld der Whitelist — sonst bleibt es bei updated_at DESC', () => {
    const erlaubt = buildRecordPageSql(SRC, {
      ...BASE,
      sort: { field: 'name', dir: 'desc' },
    });
    // By the JSON value (`data->`), not by text — numbers sort numerically (ADR 0211).
    expect(erlaubt.rowsSql).toContain('ORDER BY data->$');
    expect(erlaubt.rowsSql).toContain('DESC');
    expect(erlaubt.rowsValues).toContain('name');

    const fremd = buildRecordPageSql(SRC, {
      ...BASE,
      sort: { field: 'gehalt', dir: 'asc' },
    });
    expect(fremd.rowsSql).toContain('ORDER BY updated_at DESC');
    expect(fremd.rowsValues).not.toContain('gehalt');
  });

  it('behält ohne Sortierwunsch die Vorgabe des Lesepfads', () => {
    // An element that is switched to server mode must not suddenly show a different
    // order.
    expect(buildRecordPageSql(SRC, BASE).rowsSql).toContain('ORDER BY updated_at DESC');
  });

  it('bindet Limit und Offset als Parameter, nicht als Text', () => {
    const b = buildRecordPageSql(SRC, { ...BASE, limit: 50, offset: 100 });
    expect(b.rowsSql).toMatch(/LIMIT \$\d+ OFFSET \$\d+/);
    expect(b.rowsValues).toContain(50);
    expect(b.rowsValues).toContain(100);
  });

  it('bindet auch Feldnamen — ein Anführungszeichen im Feld bleibt Wert, nicht SQL', () => {
    const b = buildRecordPageSql(SRC, {
      ...BASE,
      allowedFields: ["na'me"],
      sort: { field: "na'me", dir: 'asc' },
    });
    // `data->>$n` is a value access, not an identifier — that is why binding is possible here at all.
    expect(b.rowsSql).not.toContain("na'me");
    expect(b.rowsValues).toContain("na'me");
  });
});

describe('buildRecordWhereClause', () => {
  it('lässt die Operator-Filter der Quelle durch (where-Liste, nicht nur Gleichheit)', () => {
    const values: unknown[] = [];
    const clause = buildRecordWhereClause(
      { ...BASE, baseWhere: [{ field: 'betrag', op: 'gt', value: 100 }] },
      values
    );
    expect(clause).toContain('>');
    expect(values).toContain(100);
  });
});

describe('Operator-Filter des Aufrufers (ADR 0249)', () => {
  it('hängt Zeitraum und Ausschluss an und rechnet die Kennzahl über dieselbe Menge', () => {
    const opts = {
      allowedFields: ['datum', 'betrag', 'st'],
      limit: 10,
      offset: 0,
      where: [
        { field: 'datum', op: 'gte' as const, value: '2026-01-01' },
        { field: 'datum', op: 'lte' as const, value: '2026-12-31' },
        { field: 'st', op: 'ne' as const, value: 'S' },
      ],
      aggregates: [{ field: 'betrag', kind: 'sum' as const }],
    };
    const values: unknown[] = [];
    const clause = buildRecordWhereClause(opts, values);
    expect(clause).toBe(
      'TRUE AND data->>$1 >= $2 AND data->>$3 <= $4 AND data->>$5 IS DISTINCT FROM $6'
    );
    expect(values).toEqual(['datum', '2026-01-01', 'datum', '2026-12-31', 'st', 'S']);
    const agg = buildRecordAggregateSql(SRC, opts);
    expect(agg?.sql).toContain('data->>$5 IS DISTINCT FROM $6');
  });

  it('übergeht einen Operator-Filter außerhalb der Whitelist', () => {
    const values: unknown[] = [];
    const clause = buildRecordWhereClause(
      { ...BASE, where: [{ field: 'gehalt', op: 'gt', value: 1 }] },
      values
    );
    expect(clause).toBe('TRUE');
    expect(values).toEqual([]);
  });
});

describe('buildRecordAggregateSql', () => {
  it('rechnet über die gefilterte Gesamtmenge, nicht über die Seite', () => {
    const built = buildRecordAggregateSql(SRC, {
      ...BASE,
      allowedFields: ['betrag'],
      aggregates: [{ field: 'betrag', kind: 'sum' }],
      baseFilters: { mandant: 'acme' },
    });

    expect(built).not.toBeNull();
    // No LIMIT: the footer shows the sum of the whole data, not that of the 25 visible rows.
    expect(built?.sql).not.toContain('LIMIT');
    expect(built?.values).toContain('acme');
  });

  it('count ohne Feld zählt Zeilen — ohne Feldgrenze, ohne gebundenen Wert (B15)', () => {
    const built = buildRecordAggregateSql(SRC, {
      ...BASE,
      allowedFields: [],
      aggregates: [{ field: '*', kind: 'count' }],
    });
    expect(built?.sql).toContain('count(*) AS a0');
    expect(built?.values).not.toContain('*');
    const gruppe = buildRecordGroupSql(
      SRC,
      { ...BASE, allowedFields: ['kd'], aggregates: [{ field: '*', kind: 'count' }] },
      { field: 'kd' }
    );
    expect(gruppe?.sql).toContain('count(*) AS a0');
  });

  it('ein Feld namens * zählt nur bei count — sum über * fällt weg', () => {
    const built = buildRecordAggregateSql(SRC, {
      ...BASE,
      allowedFields: [],
      aggregates: [{ field: '*', kind: 'sum' }],
    });
    expect(built).toBeNull();
  });

  it('lässt ein Aggregat auf einem fremden Feld fallen', () => {
    const built = buildRecordAggregateSql(SRC, {
      ...BASE,
      aggregates: [{ field: 'gehalt', kind: 'sum' }],
    });
    expect(built).toBeNull();
  });

  it('castet nur castbare Zellen — eine Textspalte kippt die Abfrage nicht', () => {
    const built = buildRecordAggregateSql(SRC, {
      ...BASE,
      allowedFields: ['betrag'],
      aggregates: [{ field: 'betrag', kind: 'sum' }],
    });
    expect(built?.sql).toContain('CASE WHEN');
    expect(built?.sql).toContain('::numeric');
  });
});

describe('buildRecordGroupSql (ADR 0429)', () => {
  const opts = {
    allowedFields: ['kd', 'st', 'betrag', 'datum'],
    limit: 10,
    offset: 0,
    where: [{ field: 'st', op: 'in' as const, value: ['O', 'M'] }],
    aggregates: [{ field: 'betrag', kind: 'sum' as const }],
  };

  it('gruppiert nach einem gebundenen Feld, sortiert nach der ersten Kennzahl, kappt bei 50', () => {
    const b = buildRecordGroupSql(SRC, opts, { field: 'kd' })!;
    expect(b.sql).toMatch(/SELECT \(data->>\$\d+\) AS g, count\(\*\) AS n, sum\(/);
    expect(b.sql).toContain('count(*) OVER () AS gruppen');
    expect(b.sql).toContain('GROUP BY 1 ORDER BY a0 DESC NULLS LAST, g LIMIT');
    // Field names are bound values, never part of the SQL text.
    expect(b.sql).not.toContain("'kd'");
    expect(b.values).toContain('kd');
    expect(b.values.at(-1)).toBe(MAX_GROUPS);
  });

  it('ohne Kennzahl nach der Anzahl; Datumsfeld je Monat, Quartal oder Jahr', () => {
    const ohne = buildRecordGroupSql(SRC, { ...opts, aggregates: [] }, { field: 'kd' })!;
    expect(ohne.sql).toContain('ORDER BY n DESC, g');
    expect(buildRecordGroupSql(SRC, opts, { field: 'datum', bucket: 'month' })!.sql).toContain(
      "'YYYY-MM'"
    );
    expect(buildRecordGroupSql(SRC, opts, { field: 'datum', bucket: 'quarter' })!.sql).toContain(
      `'YYYY-"Q"Q'`
    );
  });

  it('ein Feld außerhalb der Whitelist wird nicht gruppiert', () => {
    expect(buildRecordGroupSql(SRC, opts, { field: 'geheim' })).toBeNull();
  });
});

describe('Formel-Kennzahlen (ADR 0430)', () => {
  it('übersetzt die Formel mit gebundenen Feldnamen und Zahl-Schutz', () => {
    const b = buildRecordAggregateSql(SRC, {
      allowedFields: ['betrag', 'ust'],
      limit: 1,
      offset: 0,
      aggregates: [{ field: 'brutto', kind: 'sum', formel: 'betrag * (1 + ust / 100)' }],
      formelFelder: new Map([
        ['betrag', 'zahl'],
        ['ust', 'zahl'],
      ]),
    })!;
    expect(b.sql).toMatch(/^SELECT sum\(/);
    // Every field is safely cast to a number — not just the literals (`1::numeric`).
    expect(b.sql).toMatch(/CASE WHEN data->>\$\d+ ~ '[^']+' THEN \(data->>\$\d+\)::numeric END/);
    expect(b.sql).not.toContain("'betrag'");
    expect(b.values).toEqual(expect.arrayContaining(['betrag', 'ust']));
  });
});

describe('the metric kind is one of five words (ADR 0623)', () => {
  // What a viewer could send as `aggregates[].kind` until now: the kind was written into the
  // statement as it came, so a subquery read any table the runtime role can read.
  const INJECTED = 'count(*) * 0 + (SELECT count(*) FROM app.user_account) + count';
  const opts = {
    allowedFields: ['kd', 'betrag'],
    limit: 10,
    offset: 0,
    aggregates: [
      { field: 'betrag', kind: INJECTED as never },
      { field: 'betrag', kind: 'sum' as const },
    ],
  };

  it('drops an unknown kind from the footer metrics and keeps the known one', () => {
    const b = buildRecordAggregateSql(SRC, opts)!;
    expect(b.sql).not.toContain('user_account');
    expect(b.sql).not.toContain('SELECT count(*) FROM');
    expect(b.aggregates).toEqual([{ field: 'betrag', kind: 'sum' }]);
  });

  it('builds no statement at all if every kind is unknown', () => {
    expect(buildRecordAggregateSql(SRC, { ...opts, aggregates: [opts.aggregates[0]!] })).toBeNull();
  });

  it('drops an unknown kind from the groups as well', () => {
    const b = buildRecordGroupSql(SRC, opts, { field: 'kd' })!;
    expect(b.sql).not.toContain('user_account');
    expect(b.aggregates).toEqual([{ field: 'betrag', kind: 'sum' }]);
  });

  it('drops an unknown kind of a formula metric, where the kind wraps the formula', () => {
    const b = buildRecordAggregateSql(SRC, {
      ...opts,
      formelFelder: new Map([['betrag', 'zahl' as const]]),
      aggregates: [{ field: 'brutto', kind: INJECTED as never, formel: 'betrag * 2' }],
    });
    expect(b).toBeNull();
  });

  it.each(['SUM', 'sum ', 'sum(1)+sum', 'pg_sleep', '', 'count(*)'])(
    'does not take %j for a kind',
    (kind) => {
      expect(
        buildRecordAggregateSql(SRC, { ...opts, aggregates: [{ field: 'betrag', kind: kind as never }] })
      ).toBeNull();
    }
  );
});
