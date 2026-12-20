import { describe, it, expect } from 'vitest';
import {
  appDbSchemaNameSchema,
  deriveDbSchemaName,
  createApplicationSchema,
} from '../application.js';

/**
 * Guard for the naming rule of the app schema (ADR 0210). The same derivation stands in migration 169
 * as SQL — `app-schema-ableitung.test.ts` in the backend compares both against the same cases.
 */
export const ABLEITUNG: [string, string][] = [
  ['kundenverwaltung', 'kundenverwaltung'],
  ['core-console', 'core_console'],
  ['test', 'test'],
  ['2026-planung', 'a_2026_planung'],
  ['app', 'app_app'],
  ['core', 'core_app'],
  ['public', 'public_app'],
  ['pg-tools', 'a_pg_tools'],
  ['a--b---c', 'a_b_c'],
  ['x'.repeat(80), 'x'.repeat(48)],
  ['-', 'app_daten'],
];

describe('deriveDbSchemaName', () => {
  it.each(ABLEITUNG)('%s → %s', (slug, erwartet) => {
    expect(deriveDbSchemaName(slug)).toBe(erwartet);
    expect(appDbSchemaNameSchema.safeParse(deriveDbSchemaName(slug)).success).toBe(true);
  });
});

describe('appDbSchemaNameSchema', () => {
  it.each(['kunden', 'a_2026', 'x1_y2'])('erlaubt %s', (n) => {
    expect(appDbSchemaNameSchema.safeParse(n).success).toBe(true);
  });
  it.each(['Kunden', '1abc', 'kunden-x', 'app', 'core', 'public', 'pg_foo', 'x'.repeat(49), ''])(
    'weist %s ab',
    (n) => {
      expect(appDbSchemaNameSchema.safeParse(n).success).toBe(false);
    }
  );
  it('ist bei der Anlage optional', () => {
    expect(createApplicationSchema.safeParse({ slug: 'kunden', name: 'Kunden' }).success).toBe(
      true
    );
    expect(
      createApplicationSchema.safeParse({ slug: 'kunden', name: 'Kunden', dbSchema: 'Kunden' })
        .success
    ).toBe(false);
  });
});
