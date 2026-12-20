// @vitest-environment node
import { describe, it, expect } from 'vitest';
import type { TFunction } from 'i18next';

import { ApiClientError } from '../lib/api-client.js';
import { apiErrorLine } from '../lib/api-error-text.js';
import {
  describeCellSaveError,
  suggestAllowed,
} from '../features/elements/table/cell-save-problem.js';
import de from '../locales/de.json';

/**
 * What a table cell says after a rejected save (ADR 0266) — against the **real**
 * German texts, so that a missing line shows up here and not only in the interface.
 */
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

const ERLAUBT = ['!Standard!', 'Standard', 'ohne', 'siehe KeePass'];
const abgelehnt = (issues: unknown[]) =>
  new ApiClientError(
    { code: 'VALIDATION_FAILED', message: 'x', details: { record: { issues } } },
    400
  );
const auswahl = {
  field: 'passwort',
  code: 'not_an_option',
  message: "passwort: 'siehe Keepass' is not an allowed option",
  allowed: ERLAUBT,
};

describe('suggestAllowed', () => {
  it('findet den Wert, der sich nur in Schreibweise und Leerraum unterscheidet', () => {
    expect(suggestAllowed('siehe Keepass', ERLAUBT)).toBe('siehe KeePass');
    expect(suggestAllowed('  siehe   keepass ', ERLAUBT)).toBe('siehe KeePass');
  });

  it('rät nicht: ohne gleichen Wortlaut kein Vorschlag', () => {
    expect(suggestAllowed('Keepass', ERLAUBT)).toBeUndefined();
    expect(suggestAllowed('', ERLAUBT)).toBeUndefined();
  });
});

describe('describeCellSaveError', () => {
  it('der Live-Fall: Grund, erlaubte Werte, Vorschlag', () => {
    const p = describeCellSaveError(abgelehnt([auswahl]), 'passwort', 'siehe Keepass', t);
    expect(p.summary).toBe('„siehe Keepass“ steht nicht in der Auswahlliste.');
    expect(p.allowed).toEqual(ERLAUBT);
    expect(p.suggestion).toBe('siehe KeePass');
    expect(p.issues).toEqual([de.errors.recordIssue.not_an_option]);
    expect(p.description.message).toBe(de.errors.code.VALIDATION_FAILED.message);
  });

  it('nennt ein anderes Feld beim Namen und bietet dessen Werte nicht an', () => {
    const p = describeCellSaveError(
      abgelehnt([{ field: 'nr', code: 'required', message: 'nr: required' }]),
      'passwort',
      'ohne',
      t
    );
    expect(p.issues).toEqual([`nr: ${de.errors.recordIssue.required}`]);
    expect(p.allowed).toEqual([]);
    expect(p.summary).toBe(`nr: ${de.errors.recordIssue.required}`);
  });

  it('fällt ohne Befunde auf die allgemeine Meldung zurück', () => {
    const p = describeCellSaveError(new Error('Netz weg'), 'passwort', 'ohne', t);
    expect(p.summary).toBe(de.errors.generic.message);
    expect(p.description.detail).toBe('Netz weg');
  });
});

describe('Einzeiler für Entwurfszeile und Anlege-Fenster', () => {
  it('nennt Feld, Grund und die erlaubten Werte', () => {
    expect(apiErrorLine(abgelehnt([auswahl]), t)).toBe(
      `${de.errors.code.VALIDATION_FAILED.message} passwort: ${de.errors.recordIssue.not_an_option} Erlaubt: ${ERLAUBT.join(', ')}.`
    );
  });
});
