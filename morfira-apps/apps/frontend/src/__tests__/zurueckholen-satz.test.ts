// @vitest-environment node
import { describe, it, expect } from 'vitest';
import type { TFunction } from 'i18next';

import { verbundeneKontenSatz } from '../features/shared/verbundene-konten-satz.js';
import de from '../locales/de.json';

/**
 * What the result message says after restoring a version (ADR 0442, 0458) — against the
 * **real** German texts. A stylesheet whose release ended the restore must not go out
 * silently: The app would look different afterwards, and nobody would know why.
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

describe('Ergebnis-Meldung des Zurückholens', () => {
  it('nennt ein ausgeschaltetes Stylesheet und wo es wieder freigegeben wird', () => {
    const satz = verbundeneKontenSatz(
      { data: { oauthEnded: [], erhalten: { stylesheetsAusgeschaltet: ['haus', 'druck'] } } },
      t
    );
    expect(satz).toContain('haus, druck');
    expect(satz).toContain('Erscheinungsbild');
    expect(satz).not.toContain('restoreStylesheet');
  });

  it('bleibt leer, wenn nichts beendet wurde', () => {
    expect(verbundeneKontenSatz({ data: { erhalten: { layouts: { erhalten: 0 } } } }, t)).toBe('');
    expect(verbundeneKontenSatz(null, t)).toBe('');
  });
});
