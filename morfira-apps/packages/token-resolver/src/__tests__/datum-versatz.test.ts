import { describe, it, expect } from 'vitest';
import type { ContextTree } from '@morfira/types';

import { resolveTokens, resolveSqlTokens, verschiebeDatum } from '../index.js';

/**
 * Date arithmetic in the token (demo finding A10, ADR 0393): “Frist = in 14 Tagen” (deadline = in
 * 14 days) needed an invisible KPI tile with a SQL source in the architecture office, whose value
 * the form read — and the form never read it (the tile reported in too late). `${sys.TODAY+14}`
 * needs no element.
 */

const kontext = {
  sys: { TODAY: '2026-11-04', NOW: '2026-11-04T09:30:00.000Z' },
  user: { USERNAME: 'anna' },
  app: { APP_ID: 1, APP_NAME: 'Test' },
  page: {
    PAGE_ID: 1,
    PAGE_NAME: '',
    PAGE_SLUG: '',
    elements: { 'kpi-1': { value: 7 }, abholung: { value: '2026-12-31' } },
  },
  params: { von: '2026-02-28', text: '12 Äpfel' },
  flow: {},
} as unknown as ContextTree;

describe('Datumsversatz im Token', () => {
  it('verschiebt ein Datum um Kalendertage — über Monats-, Jahres- und Schaltjahresgrenzen', () => {
    expect(resolveTokens('${sys.TODAY+14}', kontext)).toBe('2026-11-18');
    expect(resolveTokens('${sys.TODAY-4}', kontext)).toBe('2026-10-31');
    expect(resolveTokens('${page.elements.abholung.value+1}', kontext)).toBe('2027-01-01');
    expect(resolveTokens('${params.von+1}', kontext)).toBe('2026-03-01');
    // Spaces around the operator are allowed.
    expect(resolveTokens('${sys.TODAY + 1}', kontext)).toBe('2026-11-05');
  });

  it('ein Zeitstempel behält seine Uhrzeit', () => {
    expect(resolveTokens('${sys.NOW+1}', kontext)).toBe('2026-11-05T09:30:00.000Z');
  });

  it('ein Pfad, der selbst auflöst, bleibt unangetastet — `kpi-1` ist ein Ref-Name, kein Versatz', () => {
    expect(resolveTokens('${page.elements.kpi-1.value}', kontext)).toBe('7');
  });

  it('kein Datum: Platzhalter oder Ersatzwert statt einer erfundenen Zahl', () => {
    expect(resolveTokens('${params.text+1}', kontext)).toBe('${params.text+1}');
    expect(resolveTokens('${params.fehlt+1|offen}', kontext)).toBe('offen');
  });

  it('in SQL wird das verschobene Datum gebunden, nicht eingesetzt', () => {
    expect(resolveSqlTokens('SELECT * FROM t WHERE frist <= ${sys.TODAY+7}', kontext)).toEqual({
      text: 'SELECT * FROM t WHERE frist <= $1',
      values: ['2026-11-11'],
    });
  });

  it('verschiebeDatum lehnt Ungültiges ab', () => {
    expect(verschiebeDatum('2026-02-30', 1)).toBeUndefined();
    expect(verschiebeDatum('2026-11-04x', 1)).toBeUndefined();
    expect(verschiebeDatum(20261104, 1)).toBeUndefined();
    expect(verschiebeDatum('2026-11-04 08:00', -1)).toBe('2026-11-03 08:00');
  });
});
