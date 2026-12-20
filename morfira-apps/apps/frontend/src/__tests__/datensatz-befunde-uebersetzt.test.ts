// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { TFunction } from 'i18next';

import { ApiClientError } from '../lib/api-client.js';
import { apiErrorLine } from '../lib/api-error-text.js';
import { describeCellSaveError } from '../features/elements/table/cell-save-problem.js';
import de from '../locales/de.json';
import en from '../locales/en.json';

/**
 * Every finding that the server's record check produces has a German sentence.
 *
 * Occasion: a double booking reported “nr: '7' must be unique”, a
 * dangling reference and a still-used record arrived in English as well, and the form
 * showed the English raw message instead of the findings. This guard reads the codes from the
 * backend's sources — a new code without a translation stands out here, not only at the customer's.
 */

const RECORDS = join(import.meta.dirname, '../../../backend/src/services/records');
/**
 * The files whose findings arrive as `details.record.issues` at the user — also those of the
 * DDL service (structure change against existing data) and the value limits (ADR 0300).
 */
const QUELLEN = [
  'record-schema.ts',
  'collection-table.ts',
  'record-store.ts',
  'ddl.ts',
  '../../../../../packages/zod-schemas/src/field-limits.ts',
  ...readdirSync(join(RECORDS, 'field-types'))
    .filter((f) => f.endsWith('.ts'))
    .map((f) => `field-types/${f}`),
];

function befundCodes(): string[] {
  const codes = new Set<string>();
  for (const datei of QUELLEN) {
    const src = readFileSync(join(RECORDS, datei), 'utf-8');
    for (const m of src.matchAll(/code: '([a-z_]+)'/g)) codes.add(m[1]!);
  }
  return [...codes].sort();
}

/** Translator over a real language file. */
function uebersetzer(locale: unknown): TFunction {
  return ((key: string, options?: Record<string, unknown>) => {
    const value = key
      .split('.')
      .reduce<unknown>(
        (acc, part) =>
          acc && typeof acc === 'object' ? (acc as Record<string, unknown>)[part] : undefined,
        locale
      );
    if (typeof value !== 'string') return key;
    return value.replace(/\{\{(\w+)\}\}/g, (_m, name: string) => String(options?.[name] ?? ''));
  }) as unknown as TFunction;
}
const t = uebersetzer(de);

function abgelehnt(issues: unknown[]): ApiClientError {
  return new ApiClientError(
    { code: 'VALIDATION_FAILED', message: 'Validation failed', details: { record: { issues } } },
    400
  );
}

describe('Klassen-Wächter: jeder Datensatz-Befund ist übersetzt', () => {
  const codes = befundCodes();

  it('die Quellen liefern die bekannten Codes (der Scan greift)', () => {
    expect(codes).toEqual(
      expect.arrayContaining([
        'required',
        'unique',
        'option',
        'reference',
        'not_a_number',
        'unique_duplicates',
        'below_min',
        'too_long',
      ])
    );
  });

  it.each([
    ['de', de],
    ['en', en],
  ])('%s: errors.recordIssue kennt jeden Code', (_l, locale) => {
    const vorhanden = Object.keys(
      (locale as { errors: { recordIssue: Record<string, string> } }).errors.recordIssue
    );
    expect(codes.filter((c) => !vorhanden.includes(c))).toEqual([]);
  });
});

describe('Befunde aus der Datenbank kommen deutsch an', () => {
  it('Eindeutigkeit nennt Feld und Grund', () => {
    const line = apiErrorLine(
      abgelehnt([{ field: 'nr', code: 'unique', message: 'nr: must be unique' }]),
      t
    );
    expect(line).toContain(`nr: ${de.errors.recordIssue.unique}`);
    expect(line).not.toMatch(/must be unique/);
  });

  it('ein noch verwendeter Datensatz ist ein Befund des ganzen Datensatzes — ohne Feld davor', () => {
    const line = apiErrorLine(
      abgelehnt([{ code: 'referenced', message: 'record is still referenced by …' }]),
      t
    );
    expect(line).toContain(de.errors.recordIssue.referenced);
    expect(line).not.toMatch(/undefined|record_key:/);
  });

  it('Auswahl aus der Datenbank nennt die erlaubten Werte', () => {
    const line = apiErrorLine(
      abgelehnt([{ field: 'kolonne', code: 'option', message: 'x', allowed: ['Kolonne 1'] }]),
      t
    );
    expect(line).toContain(de.errors.recordIssue.option);
    expect(line).toContain('Kolonne 1');
  });

  it('eine Wertgrenze (ADR 0300) nennt die Grenze', () => {
    const line = apiErrorLine(
      abgelehnt([{ field: 'fortschritt', code: 'above_max', message: 'x', bound: '100' }]),
      t
    );
    expect(line).toContain('fortschritt: Der Wert liegt über dem Höchstwert 100.');
  });

  it('die Tabellenzelle sagt bei Doppelung, welcher Wert schon existiert', () => {
    const problem = describeCellSaveError(
      abgelehnt([{ field: 'nr', code: 'unique', message: 'nr: must be unique' }]),
      'nr',
      '7',
      t
    );
    expect(problem.summary).toBe('„7“ gibt es schon — der Wert muss eindeutig sein.');
  });
});

describe('Das Formular zeigt die Befunde, nicht die Rohmeldung', () => {
  it('RecordFormElement setzt Fehler über apiErrorLine', () => {
    const src = readFileSync(
      join(import.meta.dirname, '../features/elements/record-form/RecordFormElement.tsx'),
      'utf-8'
    );
    expect(src).not.toMatch(/setError\(err instanceof Error \? err\.message/);
    expect(src.match(/setError\(apiErrorLine\(err, t\)\)/g)?.length).toBe(2);
  });
});
