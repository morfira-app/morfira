import { describe, expect, it, vi } from 'vitest';

vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { evidenceFrom, rowsFingerprint, EVIDENCE_MAX } =
  await import('../services/heute/lauf-spur.js');
const { changedSince, describeQuery, isEvidence, rowKeys, viewColumns } =
  await import('../services/assistant-evidence.js');

/**
 * Evidence below an answer (ADR 0600): what the thread keeps of a
 * reading, and how the reading looks when it is opened again — the pure parts.
 */

const row = (tool: string, args: Record<string, unknown>, total: number | null = 3) => ({
  tool,
  args,
  total,
  abdruck: 'f'.repeat(16),
  day: '2026-12-11',
});

describe('evidenceFrom', () => {
  it('keeps every distinct reading of the run, in the order of the calls (spike V3)', () => {
    const offen = { app: 'dach', view: 'rechnungen.liste', filters: [{ field: 'status' }] };
    const faellig = { app: 'dach', view: 'rechnungen.liste', filters: [{ field: 'faellig_am' }] };
    const out = evidenceFrom([
      row('apps_query_view', offen, 7),
      row('apps_list_views', { app: 'dach' }),
      row('apps_query_records', { app: 'dach', collection: 'kunden' }, 2),
      // The same view with another filter is another reading — not a correction to drop.
      row('apps_query_view', faellig, 17),
      // A word-for-word repetition collapses; the later one counts.
      row('apps_query_view', offen, 8),
    ]);
    expect(out.map((e) => [e.tool, e.total])).toEqual([
      ['apps_query_records', 2],
      ['apps_query_view', 17],
      ['apps_query_view', 8],
    ]);
    expect(out[2]).toEqual({
      tool: 'apps_query_view',
      args: offen,
      total: 8,
      fingerprint: 'f'.repeat(16),
      day: '2026-12-11',
    });
  });

  it('drops an empty attempt the run corrected, keeps an empty answer (spike V1)', () => {
    const rechnungen = (filters: unknown, total: number) =>
      row('apps_query_records', { app: 'dach', collection: 'rechnungen', filters }, total);
    const out = evidenceFrom([
      rechnungen({ status: 'offen' }, 0),
      rechnungen({ status: 'Offen' }, 0),
      rechnungen({}, 18),
      // Another target without hits and without a follow-up: “none” is the answer.
      row('apps_query_records', { app: 'dach', collection: 'mahnungen' }, 0),
    ]);
    expect(out.map((e) => [e.args['collection'], e.total])).toEqual([
      ['rechnungen', 18],
      ['mahnungen', 0],
    ]);
  });

  it('caps at as many pieces of evidence as a trace has steps', () => {
    const many = Array.from({ length: EVIDENCE_MAX + 3 }, (_, i) =>
      row('apps_query_view', { app: 'dach', view: `v${i}` })
    );
    const out = evidenceFrom(many);
    expect(out).toHaveLength(EVIDENCE_MAX);
    expect(out.at(-1)?.args['view']).toBe(`v${EVIDENCE_MAX + 2}`);
  });

  it('skips arguments that are no object (a broken trace row)', () => {
    expect(evidenceFrom([{ ...row('apps_query_view', {}), args: '[1]' }])).toEqual([]);
  });
});

describe('rowsFingerprint', () => {
  it('does not depend on the order of the rows, but on their content', () => {
    const a = [
      { nr: 1, betrag: 10 },
      { nr: 2, betrag: 20 },
    ];
    expect(rowsFingerprint(a)).toBe(rowsFingerprint([a[1], a[0]]));
    expect(rowsFingerprint(a)).not.toBe(rowsFingerprint([{ nr: 1, betrag: 11 }, a[1]]));
    expect(rowsFingerprint(a)).toMatch(/^[0-9a-f]{16}$/);
  });
});

describe('changedSince', () => {
  const rows = [{ nr: 1 }, { nr: 2 }];
  const then = { total: 2, fingerprint: rowsFingerprint(rows) };

  it('is unchanged with the same count and rows, in whatever order', () => {
    expect(changedSince(then, { total: 2, rows: [{ nr: 2 }, { nr: 1 }] })).toBe(false);
  });

  it('notices a different count and different rows with the same count', () => {
    expect(changedSince(then, { total: 3, rows })).toBe(true);
    expect(changedSince(then, { total: 2, rows: [{ nr: 1 }, { nr: 3 }] })).toBe(true);
  });

  it('compares no fingerprint of a capped reading — other rows of the same set are no change', () => {
    expect(changedSince({ total: 3, fingerprint: 'x' }, { total: 3, rows: [{ nr: 9 }] })).toBe(
      false
    );
    expect(changedSince({ total: 3, fingerprint: 'x' }, { total: 4, rows: [{ nr: 9 }] })).toBe(
      true
    );
  });

  it('claims nothing for a trace from before ADR 0600', () => {
    expect(changedSince({ total: null, fingerprint: null }, { total: 5, rows })).toBe(false);
  });
});

describe('isEvidence', () => {
  const good = {
    tool: 'apps_query_view',
    args: {},
    total: 1,
    fingerprint: null,
    day: '2026-12-11',
  };

  it('accepts what evidenceFrom writes and nothing else', () => {
    expect(isEvidence(good)).toBe(true);
    expect(isEvidence({ ...good, tool: 'apps_run_action' })).toBe(false);
    expect(isEvidence({ ...good, args: [] })).toBe(false);
    expect(isEvidence({ ...good, day: 'today' })).toBe(false);
    expect(isEvidence({ ...good, total: '7' })).toBe(false);
    expect(isEvidence(null)).toBe(false);
  });
});

describe('viewColumns (E4)', () => {
  const fieldInfo = {
    nr: { type: 'text', label: 'Rechnung' },
    brutto: { type: 'number', label: 'Brutto', unit: '€' },
    status: { type: 'text', label: 'Status' },
  };

  it('takes the visible, released columns of the table on the page, in their order', () => {
    const cols = viewColumns({
      fields: ['nr', 'brutto', 'status'],
      fieldInfo,
      elementType: 'table',
      config: {
        columns: [
          { field: 'brutto', title: 'Betrag', align: 'right', formatter: { type: 'money' } },
          { field: 'nr', title: 'Nr.' },
          { field: 'status', title: 'Status', visible: false },
          { field: 'intern', title: 'Nicht freigegeben' },
        ],
      },
      rowKeys: [],
    });
    expect(cols).toEqual([
      {
        field: 'brutto',
        title: 'Betrag',
        type: 'number',
        unit: '€',
        align: 'right',
        formatter: { type: 'money' },
      },
      { field: 'nr', title: 'Nr.', type: 'text' },
    ]);
  });

  it('falls back to the released fields with their labels if the view is no table', () => {
    const cols = viewColumns({
      fields: ['nr', 'brutto'],
      fieldInfo,
      elementType: 'detail-card',
      config: null,
      rowKeys: [],
    });
    expect(cols.map((c) => c.title)).toEqual(['Rechnung', 'Brutto']);
  });

  it('falls back to the keys of the rows without anything else', () => {
    const cols = viewColumns({
      fields: [],
      elementType: 'chart',
      config: null,
      rowKeys: ['a', 'b'],
    });
    expect(cols).toEqual([
      { field: 'a', title: 'a' },
      { field: 'b', title: 'b' },
    ]);
  });
});

describe('rowKeys', () => {
  it('leaves out internal markers', () => {
    expect(
      rowKeys([
        { nr: 1, _freitext: ['x'] },
        { nr: 2, kunde: 'K' },
      ])
    ).toEqual(['nr', 'kunde']);
  });
});

describe('describeQuery (L7)', () => {
  const columns = [
    { field: 'status', title: 'Status' },
    { field: 'faellig_am', title: 'Fällig' },
  ];

  it('names the conditions of a view with the column titles and the sort', () => {
    const q = describeQuery(
      {
        tool: 'apps_query_view',
        day: '2026-12-11',
        args: {
          view: 'rechnungen.liste',
          filters: [
            { field: 'status', op: 'ne', value: 'Bezahlt' },
            { field: 'faellig_am', op: 'lt', value: 'today' },
          ],
          sort: { field: 'faellig_am' },
        },
      },
      columns
    );
    expect(q.filters).toEqual([
      { field: 'status', title: 'Status', op: 'ne', value: 'Bezahlt' },
      // Relative date values resolved against the day of the answer, not of today.
      { field: 'faellig_am', title: 'Fällig', op: 'lt', value: '2026-12-11' },
    ]);
    expect(q.sort).toEqual({ field: 'faellig_am', title: 'Fällig', dir: 'asc' });
  });

  it('names the operator and equality filters of a table', () => {
    const q = describeQuery(
      {
        tool: 'apps_query_records',
        day: '2026-12-11',
        args: {
          collection: 'rechnungen',
          filters: { status: 'Offen' },
          where: [{ field: 'faellig_am', op: 'between', values: ['month_start', 'today'] }],
          sort: { field: 'nr', dir: 'desc' },
        },
      },
      columns
    );
    expect(q.filters).toEqual([
      {
        field: 'faellig_am',
        title: 'Fällig',
        op: 'between',
        values: ['2026-12-01', '2026-12-11'],
      },
      { field: 'status', title: 'Status', op: 'eq', value: 'Offen' },
    ]);
    expect(q.sort).toEqual({ field: 'nr', title: 'nr', dir: 'desc' });
  });
});
