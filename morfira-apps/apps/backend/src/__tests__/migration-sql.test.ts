/**
 * Migration runner (db/migrate.ts): every file runs inside the runner's own transaction together
 * with its row in app.schema_migrations. A file may therefore bring at most one enclosing
 * BEGIN … COMMIT (stripped by the runner) and no other transaction control.
 *
 * Also the guard over all migration files: a new file with a second block, a ROLLBACK or a
 * SAVEPOINT fails here instead of halfway through an upgrade.
 */
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const REPO = resolve(import.meta.dirname, '../../../..');
const MIGRATIONS = join(REPO, 'db/migrations');

// db/ lies outside the package: loaded at runtime, not imported (check:imports).
const { prepareMigrationSql, splitStatements, MigrationSqlError } = (await import(
  resolve(REPO, 'db/migration-sql.ts')
)) as {
  prepareMigrationSql: (file: string, sql: string) => string;
  splitStatements: (sql: string) => { normalized: string }[];
  MigrationSqlError: new (message: string) => Error;
};

describe('splitStatements', () => {
  it('ignores semicolons and keywords in comments, strings and dollar-quoted bodies', () => {
    const sql = `
      -- BEGIN; in a comment
      /* COMMIT; /* nested */ still comment */
      CREATE FUNCTION f() RETURNS void LANGUAGE plpgsql AS $fn$
      BEGIN
        PERFORM 1; -- a statement inside the body
      END;
      $fn$;
      INSERT INTO t VALUES ('a;b', 'it''s', E'x\\'; y');
      SELECT "odd;name" FROM t;
    `;
    const stmts = splitStatements(sql).map((s) => s.normalized.split(' ')[0]);
    expect(stmts).toEqual(['CREATE', 'INSERT', 'SELECT']);
  });
});

describe('prepareMigrationSql', () => {
  it('leaves a file without transaction control unchanged', () => {
    const sql = 'CREATE TABLE a (id int);\nINSERT INTO a VALUES (1);\n';
    expect(prepareMigrationSql('x.sql', sql)).toBe(sql);
  });

  it('strips one enclosing BEGIN … COMMIT and keeps the line count', () => {
    const sql = '-- head\nBEGIN;\nCREATE TABLE a (id int);\nCOMMIT;\n';
    const out = prepareMigrationSql('x.sql', sql);
    expect(out).not.toMatch(/BEGIN|COMMIT/);
    expect(out).toContain('CREATE TABLE a (id int);');
    expect(out.split('\n')).toHaveLength(sql.split('\n').length);
  });

  it('accepts the frame with a DO block that has its own BEGIN … END inside', () => {
    const sql = 'BEGIN;\nDO $$ BEGIN PERFORM 1; END $$;\nCOMMIT;\n';
    expect(prepareMigrationSql('x.sql', sql)).toContain('DO $$ BEGIN PERFORM 1; END $$;');
  });

  it.each([
    ['two blocks', 'BEGIN;\nSELECT 1;\nCOMMIT;\nBEGIN;\nSELECT 2;\nCOMMIT;\n'],
    ['a lone COMMIT', 'SELECT 1;\nCOMMIT;\n'],
    ['a ROLLBACK', 'BEGIN;\nSELECT 1;\nROLLBACK;\n'],
    ['a SAVEPOINT', 'BEGIN;\nSAVEPOINT s;\nSELECT 1;\nCOMMIT;\n'],
    ['statements after the frame', 'BEGIN;\nSELECT 1;\nCOMMIT;\nSELECT 2;\n'],
  ])('rejects %s', (_name, sql) => {
    expect(() => prepareMigrationSql('x.sql', sql)).toThrow(MigrationSqlError);
  });
});

describe('all migration files', () => {
  const files = readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql'));

  it('are found', () => {
    expect(files.length).toBeGreaterThan(300);
  });

  it.each(files)('%s runs inside the runner transaction', (file) => {
    const sql = readFileSync(join(MIGRATIONS, file), 'utf8');
    const out = prepareMigrationSql(file, sql);
    expect(splitStatements(out).some((s) => /^(BEGIN|COMMIT)\b/.test(s.normalized))).toBe(false);
  });
});
