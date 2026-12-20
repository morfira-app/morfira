// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { isDdlText } from '../features/admin/database/ddl-text.js';

/** ADR 0237: DDL goes to the translator, everything else stays a read-only query of the console. */
describe('isDdlText', () => {
  it.each([
    ['CREATE TABLE t (a text)', true],
    ['  alter table t add column b text', true],
    ['-- neu\n/* Kommentar */ DROP TABLE t', true],
    ["COMMENT ON COLUMN t.a IS 'x'", true],
    ['SELECT * FROM t', false],
    ['WITH x AS (SELECT 1) SELECT * FROM x', false],
    ["SELECT 'CREATE TABLE'", false],
    ['', false],
  ])('%s → %s', (sql, expected) => {
    expect(isDdlText(sql)).toBe(expected);
  });
});
