import { describe, it, expect } from 'vitest';
import type { ContextTree } from '@morfira/types';

import { resolveTokens, resolveSqlTokens } from '../index.js';

/**
 * Guard for ADR 0179: **An app variable cannot be overridden via URL when no scope is given.**
 *
 * Unscoped tokens resolve in the order `params > page > user > app > flow > sys`. For an app
 * variable like `${TENANT}` that meant: `?TENANT=…` or a page element value of the same name
 * replaced the admin's constant — even in a SQL data source. Now the app variable wins whenever
 * it exists; scoped `${params.X}`/`${page.…}` stay unchanged, and names that are not app
 * variables keep the old priority.
 */

function kontext(params: Record<string, string>, page: Record<string, unknown> = {}): ContextTree {
  return {
    sys: {
      LOCALE: 'de',
      CURRENT_DATE: '2026-01-01',
      CURRENT_TIME: '10:00:00',
      CURRENT_DATETIME: '2026-01-01T10:00:00Z',
      CURRENT_YEAR: '2026',
      CURRENT_MONTH: '01',
      CURRENT_DAY: '01',
      CURRENT_TIMESTAMP: 0,
      TODAY: '2026-01-01',
      NOW: '2026-01-01T10:00:00Z',
      USER: 'anna',
    },
    user: {
      USERNAME: 'anna',
      DISPLAY_NAME: 'Anna Beispiel',
      USER_ID: 7,
      DOMAIN: 'beispiel',
      ROLES: ['viewer'],
      IS_ADMIN: false,
      IS_SUPERADMIN: false,
    },
    app: { APP_ID: 1, APP_NAME: 'Test', TENANT: 'mandant-a', LEER: '' },
    page: { PAGE_ID: 1, PAGE_NAME: 'Seite', PAGE_SLUG: 'seite', elements: {}, ...page },
    params,
    flow: {},
    vars: { TENANT: 'aus-vars' },
  } as ContextTree;
}

describe('App-Variablen ohne Scope gewinnen gegen Anfrage-Werte (ADR 0179)', () => {
  it('?TENANT=… überschreibt die App-Variable nicht', () => {
    const ctx = kontext({ TENANT: 'mandant-b' });
    expect(resolveTokens('${TENANT}', ctx)).toBe('mandant-a');
    expect(resolveTokens('${TENANT|vorgabe}', ctx)).toBe('mandant-a');
  });

  it('ein Seitenwert gleichen Namens überschreibt sie auch nicht', () => {
    const ctx = kontext({}, { TENANT: 'mandant-b' });
    expect(resolveTokens('${TENANT}', ctx)).toBe('mandant-a');
  });

  it('in SQL wird die App-Variable gebunden, nicht der Parameter', () => {
    const sql = resolveSqlTokens(
      "SELECT * FROM t WHERE mandant = '${TENANT}'",
      kontext({ TENANT: 'mandant-b' })
    );
    expect(sql.text).toBe('SELECT * FROM t WHERE mandant = $1');
    expect(sql.values).toEqual(['mandant-a']);
  });

  it('auch die System-Schlüssel APP_ID/APP_NAME kommen nicht aus der URL', () => {
    const ctx = kontext({ APP_ID: '99', APP_NAME: 'Fremd' });
    expect(resolveTokens('${APP_ID}/${APP_NAME}', ctx)).toBe('1/Test');
  });

  it('eine leere App-Variable bleibt leer — die URL füllt sie nicht auf', () => {
    expect(resolveTokens('[${LEER}]', kontext({ LEER: 'fremd' }))).toBe('[]');
  });

  it('ein verschachtelter Pfad fällt nicht auf andere Scopes zurück', () => {
    const ctx = kontext({}, { TENANT: { x: 'fremd' } });
    expect(resolveTokens('${TENANT.x}', ctx)).toBe('${TENANT.x}');
  });
});

describe('was bleibt, wie es war (ADR 0179)', () => {
  it('gescopte Tokens lesen weiter ihren Scope', () => {
    const ctx = kontext({ TENANT: 'mandant-b' });
    expect(resolveTokens('${params.TENANT}', ctx)).toBe('mandant-b');
    expect(resolveTokens('${app.TENANT}', ctx)).toBe('mandant-a');
    expect(resolveTokens('${vars.TENANT}', ctx)).toBe('aus-vars');
  });

  it('ein Name ohne App-Variable löst weiter zuerst aus params auf', () => {
    expect(resolveTokens('${filter}', kontext({ filter: 'offen' }))).toBe('offen');
  });

  it('Identitätsnamen kommen weiter nur aus der Anmeldung (ADR 0173)', () => {
    expect(resolveTokens('${USERNAME}', kontext({ USERNAME: 'chef' }))).toBe('anna');
  });
});
