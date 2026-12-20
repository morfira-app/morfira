import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect } from 'vitest';
import {
  autoValueIssues,
  collectionSchemaIssues,
  diffCollectionSchema,
  formatAutoValue,
  recordFieldSchema,
  suggestAutoReset,
  type RecordAutoValue,
} from '../index.js';

/**
 * Guard for the auto values (ADR 0259): what the editor shows as a preview, the database must assign —
 * the cases in `auto-value-faelle.json` run here against the TS preview and in the backend against the
 * SQL functions (`auto-werte-pg.test.ts`). And a statement that would produce the same numbers
 * every year does not get through.
 */

interface FormatFall {
  auto: RecordAutoValue;
  n: number;
  ts: string;
  erwartet: string;
}
const faelle = JSON.parse(
  readFileSync(resolve(import.meta.dirname, 'auto-value-faelle.json'), 'utf8')
) as { format: FormatFall[] };

describe('formatAutoValue (Vorschau = Datenbank)', () => {
  for (const f of faelle.format) {
    it(`${f.auto.format ?? '(ohne Format)'} · ${f.n} · ${f.ts} → ${f.erwartet}`, () => {
      expect(formatAutoValue(f.auto, f.n, new Date(f.ts))).toBe(f.erwartet);
    });
  }
});

describe('autoValueIssues', () => {
  const seq = (over: Partial<RecordAutoValue> = {}): RecordAutoValue => ({
    kind: 'sequence',
    ...over,
  });

  it('lässt Zahl ohne Format und Text mit Format durch', () => {
    expect(autoValueIssues({ type: 'number', auto: seq() })).toEqual([]);
    expect(
      autoValueIssues({ type: 'text', auto: seq({ format: 'R-{YYYY}-{0000}', reset: 'yearly' }) })
    ).toEqual([]);
  });

  it('verlangt Zahl oder Text', () => {
    expect(autoValueIssues({ type: 'date', auto: seq() })).toEqual(['auto_type']);
  });

  it('lehnt ein Format an einem Zahlenfeld ab — eine formatierte Nummer ist Text', () => {
    expect(autoValueIssues({ type: 'number', auto: seq({ format: 'R-{0}' }) })).toEqual([
      'auto_format_number',
    ]);
  });

  it('verlangt genau einen Zahlplatzhalter und erkennt Tippfehler in Klammern', () => {
    expect(autoValueIssues({ type: 'text', auto: seq({ format: 'R-{YYYY}' }) })).toEqual([
      'auto_format_counter',
    ]);
    expect(autoValueIssues({ type: 'text', auto: seq({ format: '{00}-{00}' }) })).toEqual([
      'auto_format_counter',
    ]);
    expect(autoValueIssues({ type: 'text', auto: seq({ format: 'R-{JJJJ}-{0000}' }) })).toEqual([
      'auto_format_braces',
    ]);
  });

  it('lehnt Neubeginn ab, den das Format nicht zeigt — sonst wiederholen sich die Nummern', () => {
    expect(
      autoValueIssues({ type: 'text', auto: seq({ format: 'R-{0000}', reset: 'yearly' }) })
    ).toEqual(['auto_reset_period']);
    expect(
      autoValueIssues({ type: 'text', auto: seq({ format: '{YYYY}-{0000}', reset: 'monthly' }) })
    ).toEqual(['auto_reset_period']);
    expect(autoValueIssues({ type: 'number', auto: seq({ reset: 'yearly' }) })).toEqual([
      'auto_reset_period',
    ]);
  });

  it('erlaubt keinen festen Standardwert daneben', () => {
    expect(autoValueIssues({ type: 'number', auto: seq(), default: 1 })).toEqual([
      'auto_with_default',
    ]);
  });

  it('meldet sich in der gemeinsamen Schema-Prüfung als Fehler mit Feldbezug', () => {
    const issues = collectionSchemaIssues({
      fields: [{ name: 'nr', type: 'date', auto: seq() }],
    });
    expect(issues).toMatchObject([{ field: 'nr', code: 'auto_type', severity: 'error' }]);
  });
});

describe('suggestAutoReset', () => {
  it('schlägt den Zeitraum vor, den das Format zeigt', () => {
    expect(suggestAutoReset('R-{YYYY}-{0000}')).toBe('yearly');
    expect(suggestAutoReset('{YY}{MM}-{000}')).toBe('monthly');
    expect(suggestAutoReset('Kd {0}')).toBe('never');
    expect(suggestAutoReset(undefined)).toBe('never');
  });
});

describe('Schema und Diff', () => {
  it('nimmt die Auto-Angabe am Feld an und weist Unbekanntes ab', () => {
    expect(
      recordFieldSchema.safeParse({ name: 'nr', type: 'number', auto: { kind: 'sequence' } })
        .success
    ).toBe(true);
    expect(
      recordFieldSchema.safeParse({ name: 'nr', type: 'number', auto: { kind: 'uuid' } }).success
    ).toBe(false);
  });

  it('meldet Ein-, Aus- und Umschalten als Änderung ohne Datenbezug', () => {
    const vorher = { fields: [{ name: 'nr', type: 'number' as const }] };
    const nachher = {
      fields: [{ name: 'nr', type: 'number' as const, auto: { kind: 'sequence' as const } }],
    };
    expect(diffCollectionSchema(vorher, nachher)).toEqual([
      { kind: 'auto_changed', field: 'nr', touchesData: false },
    ]);
    expect(diffCollectionSchema(nachher, nachher)).toEqual([]);
  });
});
