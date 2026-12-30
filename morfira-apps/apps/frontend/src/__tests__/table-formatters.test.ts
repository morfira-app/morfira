// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  formatCell,
  formatDatetime,
  formatMoney,
  isTruthyCell,
  resolveRowTemplate,
  safeHexColor,
  sanitizeUrl,
  trafficBucket,
} from '../features/elements/table/formatters.js';
import { computeValue } from '../features/elements/table/computed.js';
import { aggregate } from '../features/elements/table/aggregates.js';

const ctx = { locale: 'de-DE', row: {}, rowIndex: 0 };

describe('sanitizeUrl', () => {
  it('allows http(s), mailto and relative URLs', () => {
    expect(sanitizeUrl('https://example.com/a')).toBe('https://example.com/a');
    expect(sanitizeUrl('http://example.com')).toBe('http://example.com');
    expect(sanitizeUrl('mailto:a@b.de')).toBe('mailto:a@b.de');
    expect(sanitizeUrl('/api/download/4')).toBe('/api/download/4');
    expect(sanitizeUrl('files/report.pdf')).toBe('files/report.pdf');
  });

  it('rejects javascript: and other schemes', () => {
    expect(sanitizeUrl('javascript:alert(1)')).toBeNull();
    expect(sanitizeUrl('JavaScript:alert(1)')).toBeNull();
    expect(sanitizeUrl('data:text/html,x')).toBeNull();
    expect(sanitizeUrl('  ')).toBeNull();
  });
});

describe('resolveRowTemplate', () => {
  it('replaces ${row.field} placeholders', () => {
    expect(resolveRowTemplate('/dl/${row.id}/${row.name}', { id: 7, name: 'a.pdf' })).toBe(
      '/dl/7/a.pdf'
    );
  });

  it('renders missing fields as empty string', () => {
    expect(resolveRowTemplate('x-${row.nope}-y', {})).toBe('x--y');
  });
});

describe('isTruthyCell', () => {
  it('accepts booleans, numbers and common spellings', () => {
    expect(isTruthyCell(true)).toBe(true);
    expect(isTruthyCell(1)).toBe(true);
    expect(isTruthyCell('Ja')).toBe(true);
    expect(isTruthyCell('true')).toBe(true);
    expect(isTruthyCell(0)).toBe(false);
    expect(isTruthyCell('nein')).toBe(false);
    expect(isTruthyCell(null)).toBe(false);
  });
});

describe('trafficBucket', () => {
  const params = { green: ['aktiv', 'OK'], yellow: ['wartend'], red: ['fehler'] };

  it('maps values case-insensitively', () => {
    expect(trafficBucket('AKTIV', params)).toBe('green');
    expect(trafficBucket('wartend', params)).toBe('yellow');
    expect(trafficBucket('Fehler', params)).toBe('red');
  });

  it('returns null for unmapped values', () => {
    expect(trafficBucket('unbekannt', params)).toBeNull();
    expect(trafficBucket('x', undefined)).toBeNull();
  });
});

describe('safeHexColor', () => {
  it('accepts #rgb and #rrggbb', () => {
    expect(safeHexColor('#fff')).toBe('#fff');
    expect(safeHexColor('#89B4FA')).toBe('#89B4FA');
  });

  it('rejects everything else', () => {
    expect(safeHexColor('red')).toBeNull();
    expect(safeHexColor('#12345')).toBeNull();
    expect(safeHexColor('url(x)')).toBeNull();
  });
});

describe('formatMoney', () => {
  it('formats via Intl with the given locale and currency', () => {
    expect(formatMoney(1234.5, undefined, 'de-DE')).toContain('€');
    expect(formatMoney(1234.5, { currency: 'USD' }, 'en-US')).toContain('$');
  });

  it('honors precision and passes through non-numeric values', () => {
    expect(formatMoney(1.005, { precision: 0 }, 'de-DE')).not.toContain(',');
    expect(formatMoney('n/a', undefined, 'de-DE')).toBe('n/a');
  });
});

describe('formatDatetime', () => {
  it('formats ISO values via Intl', () => {
    expect(formatDatetime('2026-06-12T10:00:00Z', undefined, 'de-DE')).toContain('2026');
  });

  it('zeigt einen reinen Kalendertag als diesen Tag — auch westlich von Greenwich (ADR 0262)', () => {
    // `new Date('2022-03-15')` is UTC midnight; in New York that is 14 March, 7 p.m.
    const vorher = process.env['TZ'];
    process.env['TZ'] = 'America/New_York';
    try {
      expect(formatDatetime('2022-03-15', { dateStyle: 'medium' }, 'de-DE')).toBe('15.03.2022');
    } finally {
      if (vorher === undefined) delete process.env['TZ'];
      else process.env['TZ'] = vorher;
    }
  });

  it('uses the invalid placeholder and keeps empty values empty', () => {
    expect(formatDatetime('kein datum', { invalidPlaceholder: '–' }, 'de-DE')).toBe('–');
    expect(formatDatetime('', undefined, 'de-DE')).toBe('');
    expect(formatDatetime(null, undefined, 'de-DE')).toBe('');
  });
});

describe('formatCell', () => {
  it('falls back to string rendering without a formatter', () => {
    expect(formatCell('abc', undefined, ctx)).toBe('abc');
    expect(formatCell(null, undefined, ctx)).toBe('');
  });

  it('tickCross handles truthy spellings and allowEmpty', () => {
    expect(formatCell('ja', { type: 'tickCross' }, ctx)).toBe('✓');
    expect(formatCell(0, { type: 'tickCross' }, ctx)).toBe('✗');
    expect(formatCell('', { type: 'tickCross', params: { allowEmpty: true } }, ctx)).toBe('');
  });

  it('badge zeigt die Bezeichnung zum Wert, sonst den Wert selbst', () => {
    // A remote system delivers identifiers (`stale`); the human should read “Überfällig” (overdue).
    const badge = { type: 'badge', params: { labels: { stale: 'Überfällig' } } };
    const text = (v: string) => {
      const node = formatCell(v, badge, ctx) as { props: { children: unknown } };
      return node.props.children;
    };
    expect(text('stale')).toBe('Überfällig');
    expect(text('orphan')).toBe('orphan');
  });

  it('badge ohne Wert zeichnet nichts, ein benannter leerer Wert zeigt seinen Namen (ADR 0639)', () => {
    for (const generation of [1, 2] as const) {
      const show = (v: unknown, params?: Record<string, unknown>) =>
        formatCell(v, { type: 'badge', ...(params ? { params } : {}) }, { ...ctx, generation });
      for (const empty of [null, undefined, '']) {
        expect(show(empty)).toBe('');
        expect(show(empty, { colors: { 30: 'info' }, labels: { 30: '30 % reduziert' } })).toBe('');
        expect(show(empty, { labels: { '': 'nicht reduziert' } })).toMatchObject({
          props: { children: 'nicht reduziert' },
        });
      }
      // Zero is a value.
      expect(show(0)).toMatchObject({ props: { children: '0' } });
    }
  });

  it('badge nimmt als Farbe ein benanntes Preset — dieselben Klassen wie die bedingte Formatierung', () => {
    const badge = { type: 'badge', params: { colors: { stale: 'yellow', alt: 'bg-x' } } };
    const cls = (v: string) =>
      (formatCell(v, badge, ctx) as { props: { className: string } }).props.className;
    expect(cls('stale')).toContain('bg-amber-50');
    // Bestand: freie Klassen bleiben, was sie waren.
    expect(cls('alt')).toContain('bg-x');
  });

  it('rownum renders the 1-based display index', () => {
    expect(formatCell(null, { type: 'rownum' }, { ...ctx, rowIndex: 41 })).toBe('42');
  });

  it('downloadLink resolves row templates and drops unsafe URLs', () => {
    const row = { file_id: 9, filename: 'a.pdf' };
    const node = formatCell(
      null,
      {
        type: 'downloadLink',
        params: { urlTemplate: '/api/dl/${row.file_id}', labelTemplate: '${row.filename}' },
      },
      { ...ctx, row }
    );
    expect(node).toMatchObject({ type: 'a', props: { href: '/api/dl/9' } });

    const unsafe = formatCell(
      null,
      {
        type: 'downloadLink',
        params: { urlTemplate: 'javascript:alert(1)', labelTemplate: '${row.filename}' },
      },
      { ...ctx, row }
    );
    expect(unsafe).toBe('a.pdf');
  });

  it('link reads url/label from other row fields', () => {
    const node = formatCell(
      'ignored',
      { type: 'link', params: { urlField: 'url', labelField: 'text' } },
      { ...ctx, row: { url: 'https://x.de', text: 'Klick' } }
    );
    expect(node).toMatchObject({ type: 'a', props: { href: 'https://x.de', children: 'Klick' } });
  });

  it('unknown formatter types degrade to plain text', () => {
    expect(formatCell('x', { type: 'does-not-exist' }, ctx)).toBe('x');
  });
});

describe('computeValue', () => {
  const row = { menge: 4, preis: 2.5, vor: 'Max', nach: 'Frisch', leer: null };

  it('evaluates numeric ops left to right', () => {
    expect(computeValue({ op: 'multiply', fields: ['menge', 'preis'] }, row)).toBe(10);
    expect(computeValue({ op: 'add', fields: ['menge', 'preis'] }, row)).toBe(6.5);
    expect(computeValue({ op: 'subtract', fields: ['menge', 'preis'] }, row)).toBe(1.5);
    expect(computeValue({ op: 'divide', fields: ['menge', 'preis'] }, row)).toBe(1.6);
  });

  it('percent computes part of total with precision', () => {
    expect(computeValue({ op: 'percent', fields: ['preis', 'menge'], precision: 1 }, row)).toBe(
      62.5
    );
  });

  it('returns null for missing operands or division by zero', () => {
    expect(computeValue({ op: 'add', fields: ['menge', 'leer'] }, row)).toBeNull();
    expect(computeValue({ op: 'add', fields: ['menge', 'fehlt'] }, row)).toBeNull();
    expect(computeValue({ op: 'divide', fields: ['menge', 'null'] }, { menge: 1, null: 0 })).toBe(
      null
    );
    expect(computeValue({ op: 'percent', fields: ['preis', 'leer'] }, row)).toBeNull();
  });

  it('parses numeric strings', () => {
    expect(computeValue({ op: 'multiply', fields: ['a', 'b'] }, { a: '3', b: '2' })).toBe(6);
  });

  it('concat joins non-empty values with the separator', () => {
    expect(computeValue({ op: 'concat', fields: ['vor', 'nach'] }, row)).toBe('Max Frisch');
    expect(
      computeValue({ op: 'concat', fields: ['vor', 'leer', 'nach'], separator: ', ' }, row)
    ).toBe('Max, Frisch');
  });
});

describe('aggregate', () => {
  const values = [10, '5', 'abc', null, 3];

  it('ignores non-numeric values for numeric kinds', () => {
    expect(aggregate(values, 'sum')).toBe(18);
    expect(aggregate(values, 'avg')).toBe(6);
    expect(aggregate(values, 'min')).toBe(3);
    expect(aggregate(values, 'max')).toBe(10);
  });

  it('count counts all rows; empty numeric input yields null', () => {
    expect(aggregate(values, 'count')).toBe(5);
    expect(aggregate(['a', null], 'sum')).toBeNull();
    expect(aggregate([], 'count')).toBe(0);
  });
});
