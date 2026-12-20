import { describe, it, expect } from 'vitest';
import { pfadAnBasis } from '../index.js';

/** Appending the path of an API description to the base of a connector (ADR 0444, A-M5, second round N5). */
describe('pfadAnBasis', () => {
  it('gemeinsamer Anfang, Präfix davor, Platzhalter durch die Basis fest', () => {
    expect(
      pfadAnBasis('/admin/realms/{realm}/users', 'https://kc', 'https://kc/admin/realms/abn')
    ).toEqual({ pfad: '/users', fest: ['realm'] });
    expect(
      pfadAnBasis(
        '/rest/api/3/myself',
        'https://your-domain.atlassian.net',
        'https://p/jira/rest/api/3'
      )
    ).toEqual({ pfad: '/myself', fest: [] });
    expect(
      pfadAnBasis('/admin/realms/{realm}/users', undefined, 'https://kc/auth/admin/realms/abn')
    ).toEqual({ pfad: '/users', fest: ['realm'] });
  });
  it('Basis mit Pfad, aber kein Stück passt: unverändert mit Lücke (Abnahme M-b)', () => {
    expect(pfadAnBasis('/items', undefined, 'https://x/api').passtNicht).toBeDefined();
    expect(pfadAnBasis('/{tenant}/x', undefined, 'https://x/t1/api').passtNicht).toBeDefined();
  });
  it('Abnahme M-b, genau die vier Basen: jede eine Lücke, keine falsch abgezogen', () => {
    const jira = '/rest/api/3/issue/{issue_id_or_key}';
    const kc = '/admin/realms/{realm}/users';
    for (const [pfad, basis] of [
      [jira, 'https://x/issue'],
      [jira, 'https://x/rest/api/3/extra'],
      [kc, 'http://kc/realms/abn'],
      [kc, 'http://kc/admin/realms/abn/admin'],
    ] as const) {
      const r = pfadAnBasis(pfad, 'https://your-domain.atlassian.net', basis);
      expect(r.pfad, basis).toBe(pfad);
      expect(r.passtNicht, basis).toBeDefined();
    }
  });
  it('ohne Pfad in der Basis: der Pfad bleibt, wie er ist', () => {
    expect(pfadAnBasis('/items', undefined, 'https://x')).toEqual({ pfad: '/items', fest: [] });
  });
  it('mehrdeutig oder auseinanderlaufend: unverändert mit Befund', () => {
    expect(pfadAnBasis('/a/a/x', undefined, 'https://x/a/a').passtNicht).toBeDefined();
    expect(pfadAnBasis('/api/v1/items', undefined, 'https://x/api/v2').passtNicht).toBeDefined();
  });
  it('Vorlage in der Basis oder keine Basis: unverändert', () => {
    expect(pfadAnBasis('/x', undefined, '${app.BASE}/api')).toEqual({ pfad: '/x', fest: [] });
    expect(pfadAnBasis('/x', undefined, undefined)).toEqual({ pfad: '/x', fest: [] });
  });
});
