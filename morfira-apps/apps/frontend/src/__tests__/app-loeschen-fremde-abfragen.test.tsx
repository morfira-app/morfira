// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import '../lib/i18n.js';
import i18n from 'i18next';
import { ApiClientError } from '../lib/api-client.js';
import {
  foreignQueriesOf,
  foreignUsagesOf,
  formatAppDeleteConfirm,
  type ForeignQuery,
  type ForeignUsage,
} from '../features/admin/app-delete.js';

/**
 * Guard for ADR 0224 in the frontend: the follow-up question before deleting an app names saved
 * queries of **other** apps that hang on its tables via a release — with app and
 * query name — and only the confirmation sends `foreignQueries=orphan`.
 */

const t = i18n.t.bind(i18n);

const FREMDE: ForeignQuery[] = [
  { schema: 'verkauf', name: 'teure_artikel', appId: 4, appName: 'Verkauf', saved: true },
  { schema: 'bericht', name: 'zaehl', appId: null, appName: null, saved: false },
];

describe('Rückfrage beim App-Löschen', () => {
  it('ohne fremde Abfragen: die bekannte Löschwarnung, sonst nichts', () => {
    expect(formatAppDeleteConfirm('Lager', [], t)).toBe(
      t('manageApps.deleteConfirm', { name: 'Lager' })
    );
  });

  it('nennt App und Abfragename, eine View ohne Abfrage mit ihrem Schema', () => {
    const text = formatAppDeleteConfirm('Lager', FREMDE, t);
    expect(text).toContain(t('manageApps.deleteForeignQueries'));
    expect(text).toContain(t('manageApps.foreignQuery', { app: 'Verkauf', name: 'teure_artikel' }));
    expect(text).toContain(t('manageApps.foreignView', { schema: 'bericht', name: 'zaehl' }));
    expect(text).toContain('Verkauf');
    expect(text).toContain('teure_artikel');
  });

  it('liest die Liste aus der 409-Antwort des Löschens', () => {
    const err = new ApiClientError(
      {
        code: 'CONFLICT',
        message: 'x',
        details: { foreignQueries: FREMDE, confirm: 'orphan' },
      },
      409
    );
    expect(foreignQueriesOf(err)).toEqual(FREMDE);
    expect(foreignQueriesOf(new ApiClientError({ code: 'CONFLICT', message: 'x' }, 409))).toBe(
      null
    );
    expect(foreignQueriesOf(new Error('x'))).toBe(null);
  });

  it('nennt auch Verweise anderer Apps über eine Freigabe (ADR 0236)', () => {
    const usages: ForeignUsage[] = [
      { objectType: 'element', objectId: 3, name: 'kundenliste', appId: 2, appName: 'Kino' },
      { objectType: 'workflow', objectId: 9, name: 'nachts', appId: null },
    ];
    const text = formatAppDeleteConfirm('Stammdaten', [], t, usages);
    expect(text).toContain(t('manageApps.deleteForeignUsages'));
    expect(text).toContain('Kino');
    expect(text).toContain('kundenliste');
    expect(text).toContain('nachts');
    expect(text).not.toContain(t('manageApps.deleteForeignQueries'));
    const err = new ApiClientError(
      { code: 'CONFLICT', message: 'x', details: { foreignQueries: [], foreignUsages: usages } },
      409
    );
    expect(foreignUsagesOf(err)).toEqual(usages);
    expect(foreignUsagesOf(new Error('x'))).toEqual([]);
  });

  it('die App-Liste holt die Vorschau, fragt und bestätigt erst danach', () => {
    const src = readFileSync(
      resolve(process.cwd(), 'src/features/admin/AdminAppsList.tsx'),
      'utf8'
    );
    const vorschau = src.indexOf('/delete-preview`');
    const frage = src.indexOf('formatAppDeleteConfirm(');
    const orphan = src.indexOf("'?foreignQueries=orphan'");
    expect(vorschau, 'keine Vorschau vor dem Löschen').toBeGreaterThan(0);
    expect(frage, 'die Rückfrage nennt die fremden Abfragen nicht').toBeGreaterThan(0);
    expect(orphan, 'Bestätigung reist nicht mit').toBeGreaterThan(0);
  });
});
