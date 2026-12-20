// @vitest-environment node
import { describe, it, expect } from 'vitest';
import type { TFunction } from 'i18next';

import { ApiClientError } from '../lib/api-client.js';
import { apiErrorLine, befundOderMeldung, describeApiError } from '../lib/api-error-text.js';
import de from '../locales/de.json';

/**
 * An error becomes a statement — checked against the **real** German texts.
 *
 * The occasion was a UI that literally showed “Internal server error”: the translation of an
 * HTTP status, no information. These tests pin down three things that matter here: every case
 * gets a sentence **and** a recommendation; the location of a read error is not lost;
 * and the diagnostic code appears exactly when the user cannot do anything themselves.
 */

/** Translator over the real `de.json` — a missing line stands out here, not only in the UI. */
const t = ((key: string, options?: Record<string, unknown>) => {
  const value = key
    .split('.')
    .reduce<unknown>(
      (acc, part) =>
        acc && typeof acc === 'object' ? (acc as Record<string, unknown>)[part] : undefined,
      de as unknown
    );
  if (typeof value !== 'string') return key;
  return value.replace(/\{\{(\w+)\}\}/g, (_m, name: string) => String(options?.[name] ?? ''));
}) as unknown as TFunction;

describe('describeApiError', () => {
  it('Befunde einer Datenquelle: übersetzter Satz mit Ort statt englischer Server-Meldung (ADR 0443, zweite Runde)', () => {
    const err = new ApiClientError(
      {
        code: 'IMPORT_FAILED',
        message: 'Data source of "treffer" (page "start"): operation "anlegen" is not read-only',
        details: {
          problems: [
            {
              messageKey: 'problems.operationSourceNotRead',
              messageParams: { name: 'treffer', operation: 'anlegen', effect: 'write' },
              wo: { art: 'page', name: 'start' },
            },
          ],
        },
      },
      400
    );
    const d = describeApiError(err, t);
    // Final round K1: not “Die Datei konnte nicht gelesen werden” (the file could not be read) — it was readable.
    expect(d.message).toBe(de.errors.code.IMPORT_REJECTED.message);
    expect(d.issues?.[0]).toMatch(/^Seite „start“: Datenquelle von „treffer“/);
    expect(d.detail).toBeUndefined();
    const nichtLesend = describeApiError(
      new ApiClientError({ code: 'OPERATION_NOT_READ', message: 'x', details: {} }, 400),
      t
    );
    expect(nichtLesend.message).toBe(de.errors.code.OPERATION_NOT_READ.message);
  });

  it('macht aus einem 500 einen Satz mit Empfehlung — nicht „Internal server error"', () => {
    const err = new ApiClientError(
      { code: 'INTERNAL_ERROR', message: 'Internal server error', requestId: 'req-42' },
      500
    );
    const d = describeApiError(err, t);
    expect(d.message).toBe(de.errors.code.INTERNAL_ERROR.message);
    expect(d.advice).toBeTruthy();
    // The meaningless raw message is deliberately NOT passed through.
    expect(d.detail).toBeUndefined();
    // Whoever cannot do anything about it needs at least the incident's identifier.
    expect(d.requestId).toBe('req-42');
  });

  it('zeigt den Diagnose-Code nicht bei Fehlern, die der Nutzer selbst behebt', () => {
    const err = new ApiClientError(
      { code: 'BAD_REQUEST', message: 'collection is required', requestId: 'req-7' },
      400
    );
    const d = describeApiError(err, t);
    expect(d.requestId).toBeUndefined();
    // A meaningful raw message supplements the catalog text instead of replacing it.
    expect(d.detail).toBe('collection is required');
  });

  it('übersetzt die Schema-Beanstandungen über ihren Code, nicht über die englische Meldung', () => {
    const err = new ApiClientError(
      {
        code: 'VALIDATION_ERROR',
        message: 'Invalid request body',
        details: {
          issues: [
            { field: 'status', code: 'select_without_options', message: "field 'status': …" },
          ],
        },
      },
      400
    );
    const d = describeApiError(err, t);
    expect(d.issues).toEqual([`status: ${de.errors.schemaIssue.select_without_options}`]);
    expect(d.detail).toBeUndefined();
  });

  it('behält die Fundstelle eines Lesefehlers — sie ist die eigentliche Auskunft', () => {
    const err = new ApiClientError(
      {
        code: 'IMPORT_FAILED',
        message: 'csv: row 87 has 9 fields, the header has 7',
        details: { parse: { code: 'row_length', row: 87, expected: 7, actual: 9 } },
      },
      400
    );
    const d = describeApiError(err, t);
    expect(d.issues?.[0]).toBe('Zeile 87 hat 9 Felder, die Kopfzeile hat 7.');
    expect(d.advice).toBe(de.errors.code.IMPORT_FAILED.advice);
  });

  it('fällt bei unbekanntem Code und bei Nicht-API-Fehlern auf den allgemeinen Text zurück', () => {
    const unknown = new ApiClientError({ code: 'SOMETHING_NEW', message: 'boom' }, 400);
    expect(describeApiError(unknown, t).message).toBe(de.errors.generic.message);

    const plain = describeApiError(new Error('offline'), t);
    expect(plain.message).toBe(de.errors.generic.message);
    expect(plain.detail).toBe('offline');
  });

  it('jeder gepflegte Code hat Meldung UND Empfehlung — eine Sackgasse ist keine Auskunft', () => {
    for (const [code, texts] of Object.entries(de.errors.code)) {
      expect(texts.message.length, code).toBeGreaterThan(0);
      expect(texts.advice.length, code).toBeGreaterThan(0);
    }
  });
});

describe('apiErrorLine', () => {
  it('fasst Meldung und Befund in eine Zeile — für Statuszeilen ohne Platz', () => {
    const err = new ApiClientError({ code: 'FORBIDDEN', message: 'forbidden' }, 403);
    expect(apiErrorLine(err, t)).toBe(de.errors.code.FORBIDDEN.message);
  });
});

/**
 * The reported case, translated: the file was fine, the record did not fit the model.
 * The old mapping turned it into “Die Datei konnte nicht gelesen werden … Trennzeichen prüfen” (the file could not be read … check the
 * delimiter) — advice that leads nowhere, because the diagnosis was wrong.
 */
describe('describeApiError — Datensatz passt nicht zum Datenmodell', () => {
  it('nennt Datensatz-Nummer, Feld und Grund; die Empfehlung zeigt auf die Spaltenzuordnung', () => {
    const err = new ApiClientError(
      {
        code: 'RECORD_INVALID',
        message: 'record 1: nr: required',
        details: {
          record: {
            number: 1,
            issues: [{ field: 'nr', code: 'required', message: 'nr: required' }],
          },
        },
      },
      400
    );
    const d = describeApiError(err, t);
    expect(d.message).toBe(de.errors.code.RECORD_INVALID.message);
    expect(d.issues).toEqual([`Datensatz Nr. 1 — nr: ${de.errors.recordIssue.required}`]);
    expect(d.advice).toContain('Spaltenzuordnung');
    // No diagnostic code: the user fixes this themselves.
    expect(d.requestId).toBeUndefined();
  });

  it('kommt auch ohne Nummer und ohne Code aus (fremder Feldtyp)', () => {
    const err = new ApiClientError(
      {
        code: 'RECORD_INVALID',
        message: 'x',
        details: { record: { issues: [{ field: 'menge', message: 'menge: not a widget' }] } },
      },
      400
    );
    expect(describeApiError(err, t).issues).toEqual(['menge: menge: not a widget']);
  });

  it('Regel am Datensatz: die Meldung des Admins, wörtlich (ADR 0405)', () => {
    const err = new ApiClientError(
      {
        code: 'RECORD_INVALID',
        message: 'x',
        details: {
          record: {
            issues: [
              {
                field: 'massnahme',
                code: 'rule',
                message: 'Über dem Grenzwert gehört eine Maßnahme dazu.',
                bound: 'massnahme_bei_ueberschreitung',
              },
            ],
          },
        },
      },
      400
    );
    expect(describeApiError(err, t).issues).toEqual([
      'massnahme: Über dem Grenzwert gehört eine Maßnahme dazu.',
    ]);
  });

  it('Statuskette: übersetzt, mit den erlaubten nächsten Werten (ADR 0406)', () => {
    const err = new ApiClientError(
      {
        code: 'RECORD_INVALID',
        message: 'status: "offen" cannot change to "abgeholt"',
        details: {
          record: {
            issues: [
              {
                field: 'status',
                code: 'transition',
                message: 'status: "offen" cannot change to "abgeholt"',
                bound: 'offen',
                allowed: ['bestellt', 'storniert'],
              },
            ],
          },
        },
      },
      400
    );
    expect(describeApiError(err, t).issues).toEqual([
      `status: ${de.errors.recordIssue.transition} Erlaubt: bestellt, storniert.`,
    ]);
  });
});

/**
 * Existing-data finding B2 (2026-11): the conflict protection on save reported, in the German
 * UI, “This object was changed by someone else in the meantime — reload before saving.” —
 * the editors showed `err.message`. It now carries `details.reason: 'stale'`. Addendum from the
 * review: the sentence about someone else's save may only appear there — a taken name (`reason:
 * 'taken'`) has its own, every other 409 keeps its message.
 */
describe('409: Speicher-Konflikt, vergebener Name, anderer Konflikt', () => {
  const stale = new ApiClientError(
    {
      code: 'CONFLICT',
      message: 'This object was changed by someone else in the meantime — reload before saving.',
      details: { reason: 'stale' },
    },
    409
  );
  const vergeben = new ApiClientError(
    {
      code: 'CONFLICT',
      message: 'An action named "ok_sub" already exists in this app',
      details: { reason: 'taken', name: 'ok_sub' },
    },
    409
  );
  const anderer = new ApiClientError(
    { code: 'CONFLICT', message: 'A backup is already running' },
    409
  );

  it('Speicher-Konflikt: der deutsche Satz samt Empfehlung, nicht die englische Rohmeldung', () => {
    const satz = befundOderMeldung(stale, t);
    expect(satz).toBe(`${de.errors.code.CONFLICT.message} ${de.errors.code.CONFLICT.advice}`);
    expect(satz).not.toMatch(/someone else/);
    expect(describeApiError(stale, t).detail).toBeUndefined();
  });

  it('vergebener Name: „ist schon vergeben“, nie „von jemand anderem geändert“', () => {
    const satz = befundOderMeldung(vergeben, t);
    expect(satz).toBe(`„ok_sub“ ist schon vergeben. ${de.errors.nameTaken.advice}`);
    expect(describeApiError(vergeben, t).message).toBe('„ok_sub“ ist schon vergeben.');
    expect(apiErrorLine(vergeben, t)).not.toContain(de.errors.code.CONFLICT.message);
  });

  it('ein anderer 409 behält seine Meldung und bekommt nicht den Satz vom fremden Speichern', () => {
    expect(befundOderMeldung(anderer, t)).toBe('A backup is already running');
    const d = describeApiError(anderer, t);
    expect(d.message).not.toBe(de.errors.code.CONFLICT.message);
    expect(d.detail).toBe('A backup is already running');
    // Without a name, `taken` is not a taken name that could be named — then treat it like any other 409.
    const ohneName = new ApiClientError(
      { code: 'CONFLICT', message: 'taken', details: { reason: 'taken' } },
      409
    );
    expect(describeApiError(ohneName, t).message).not.toBe(de.errors.code.CONFLICT.message);
  });
});
