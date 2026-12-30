import { beforeAll, describe, expect, it } from 'vitest';
import i18n from '../lib/i18n.js';
import { ApiClientError } from '../lib/api-client.js';
import { apiErrorLine } from '../lib/api-error-text.js';
import { describeCellSaveError } from '../features/elements/table/cell-save-problem.js';
import { schrittFehlerSatz } from '../features/shared/schritt-fehler-satz.js';

/**
 * ADR 0641 — the sentence about a rejected record is the same everywhere: in the message of a run, in
 * the form and under the cell. It names the field as the page does.
 */

const combination = {
  field: 'ma',
  fields: ['ma', 'datum'],
  label: 'Mitarbeiter',
  code: 'unique_combination',
  message: 'the combination of ma, datum already exists',
  bound: 'Mitarbeiter, Datum',
};
const hours = {
  field: 'std',
  label: 'Stunden',
  code: 'above_max',
  message: 'std: above the maximum 12',
  bound: '12',
};
const t = i18n.t.bind(i18n);
beforeAll(async () => void (await i18n.changeLanguage('de')));

describe('der Lauf einer Aktion', () => {
  it('sagt je Befund einen Satz mit der Beschriftung', () => {
    expect(
      schrittFehlerSatz('raw', { art: 'record', teile: {}, issues: [combination, hours] }, t)
    ).toBe(
      'Diese Kombination aus Mitarbeiter, Datum gibt es schon. · Stunden: Der Wert liegt über dem Höchstwert 12.'
    );
  });

  it('nennt bei einem Import die Nummer des Datensatzes', () => {
    expect(
      schrittFehlerSatz('raw', { art: 'record', teile: { number: 87 }, issues: [hours] }, t)
    ).toMatch(/^Datensatz Nr\. 87 — Stunden: /);
  });

  it('spricht bei einem Datenbankfehler die Person an und zeigt Postgres nur, wo es mitkommt', () => {
    const person = schrittFehlerSatz('x', { art: 'database', teile: { state: '42883' } }, t);
    expect(person).toMatch(/^Die Datenbank hat den Schritt abgelehnt\./);
    expect(person).not.toContain('42883');
    expect(
      schrittFehlerSatz(
        'x',
        { art: 'database_value', teile: { state: '22P02' }, gegenstelle: 'invalid input syntax' },
        t
      )
    ).toMatch(/^Ein Wert passt nicht .* — Meldung der Datenbank: invalid input syntax$/);
  });

  it('kennt jeden Code der Vertragsprüfung in beiden Sprachen', async () => {
    for (const lng of ['de', 'en'])
      for (const code of [
        'unknown_param',
        'required',
        'not_a_number',
        'not_a_boolean',
        'not_a_date',
        'invalid_value',
      ])
        expect(i18n.exists(`errors.recordIssue.${code}`, { lng, fallbackLng: [] }), code).toBe(
          true
        );
  });
});

describe('Formular und Zelle', () => {
  const rejected = (issues: unknown[]) =>
    new ApiClientError(
      { code: 'VALIDATION_FAILED', message: 'x', details: { record: { issues } } },
      400
    );

  it('das Formular nennt die Beschriftung statt des Feldnamens', () => {
    const line = apiErrorLine(rejected([hours, combination]), t);
    expect(line).toContain('Stunden: Der Wert liegt über dem Höchstwert 12.');
    expect(line).toContain('Diese Kombination aus Mitarbeiter, Datum gibt es schon.');
    expect(line).not.toMatch(/\bstd\b|\bma\b/);
  });

  it('die Zelle nennt nur ein anderes Feld als das bearbeitete', () => {
    const own = describeCellSaveError(rejected([hours]), 'std', '14', t);
    expect(own.issues).toEqual(['Der Wert liegt über dem Höchstwert 12.']);
    const other = describeCellSaveError(rejected([hours]), 'datum', '2026-12-01', t);
    expect(other.issues).toEqual(['Stunden: Der Wert liegt über dem Höchstwert 12.']);
  });
});
