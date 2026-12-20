import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { TARGETS } from '../services/config-versioning.js';

/**
 * Every table that `writeVersionSnapshot` writes to carries the columns `snapshot`
 * and `comment` according to the migrations (convention from migration 024). Migration 129 created the stylesheet versions with
 * `config` — every save of a stylesheet ended in HTTP 500, until migration 197 fixed it.
 */
const MIGRATIONS = join(import.meta.dirname, '../../../../db/migrations');
const sql = readdirSync(MIGRATIONS)
  .filter((f) => f.endsWith('.sql'))
  .sort()
  .map((f) => readFileSync(join(MIGRATIONS, f), 'utf8'))
  .join('\n');

/** Does the table have the column — on creation, through ADD COLUMN or through renaming? */
function hasColumn(table: string, column: string): boolean {
  const name = table.replace(/^app\./, '');
  const created = new RegExp(
    `CREATE TABLE(?: IF NOT EXISTS)? (?:app\\.)?${name}\\s*\\(([\\s\\S]*?)\\n\\);`
  ).exec(sql);
  if (created && new RegExp(`^\\s*${column}\\s`, 'm').test(created[1]!)) return true;
  return new RegExp(
    `(?:app\\.)?${name}\\s+(?:ADD COLUMN(?: IF NOT EXISTS)? ${column}\\b|RENAME COLUMN \\w+ TO ${column}\\b)`
  ).test(sql);
}

describe('Versionstabellen folgen der Konvention von Migration 024', () => {
  it.each(Object.entries(TARGETS))('%s', (_type, target) => {
    expect(hasColumn(target.table, 'snapshot')).toBe(true);
    expect(hasColumn(target.table, 'comment')).toBe(true);
  });
});
