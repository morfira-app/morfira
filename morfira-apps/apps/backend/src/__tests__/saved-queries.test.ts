import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * Saved queries as views (ADR 0219) — what the service checks before every structure statement.
 * Whether Postgres really reads the view with `security_invoker` as the caller and whether the dependencies
 * are right is proven by the guard against real Postgres (Core `test_db_rollen_postgres.py`).
 */

const readOnlyMock = vi.fn();
const ddlQuery = vi.fn();
const ddlCalls: string[] = [];
/** Rows of `application_saved_query` a bundle wrote in this test. */
const gespeichert: { name: string; sql: string }[] = [];
/** Statements sent with the extended protocol, which takes exactly one statement. */
const extendedCalls: string[] = [];
vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn(), connect: vi.fn(), on: vi.fn() },
  ddlPool: {
    query: vi.fn(),
    connect: vi.fn(async () => ({ query: ddlQuery, release: vi.fn() })),
    on: vi.fn(),
  },
  queryReadOnly: readOnlyMock,
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { normalizeQuerySql, saveSavedQuery, deleteSavedQuery, syncSavedQueriesOn } =
  await import('../services/records/saved-queries.js');

interface Bestand {
  /** relkind of an object with the same name in the schema (`r` table, `v` view) */
  relkind?: string;
  /** Views that depend on the query */
  dependents?: string[];
  existing?: boolean;
}

function bestand(b: Bestand = {}) {
  ddlQuery.mockImplementation(
    async (q: string | { text: string; queryMode?: string }, params?: unknown[]) => {
      const text = typeof q === 'string' ? q : q.text;
      if (typeof q !== 'string' && q.queryMode === 'extended') extendedCalls.push(text);
      ddlCalls.push(text);
      if (/SELECT db_schema FROM app\.application/.test(text))
        return { rows: [{ db_schema: 'kino' }] };
      if (text.includes('FROM pg_class c JOIN pg_namespace')) {
        return { rows: b.relkind ? [{ relkind: b.relkind }] : [] };
      }
      if (text.includes('pg_depend')) {
        return { rows: (b.dependents ?? []).map((name) => ({ schema: 'kino', name })) };
      }
      if (text.includes('FROM app.application_saved_query q JOIN app.application a')) {
        return {
          rows: (b.dependents ?? []).map((name, i) => ({
            id: i + 10,
            app_id: 3,
            schema: 'kino',
            name,
            sql: 'SELECT * FROM basis',
          })),
        };
      }
      if (text.startsWith('SELECT id FROM app.application_saved_query')) {
        return { rows: b.existing ? [{ id: 1 }] : [] };
      }
      if (text.startsWith('DELETE FROM app.application_saved_query WHERE app_id')) {
        gespeichert.length = 0;
        return { rows: [], rowCount: 1 };
      }
      if (text.includes('INSERT INTO app.application_saved_query')) {
        gespeichert.push({ name: String(params?.[1]), sql: String(params?.[2]) });
        return { rows: [], rowCount: 1 };
      }
      if (text.startsWith('SELECT name, sql FROM app.application_saved_query')) {
        return { rows: [...gespeichert] };
      }
      return { rows: [], rowCount: 0 };
    }
  );
}

beforeEach(() => {
  ddlCalls.length = 0;
  ddlQuery.mockReset();
  readOnlyMock.mockReset().mockResolvedValue({ rows: [], rowCount: 0 });
  bestand();
});

describe('normalizeQuerySql', () => {
  it('nimmt das Schluss-Semikolon und lässt eine Leseanweisung durch', () => {
    expect(normalizeQuerySql('  SELECT * FROM filme;  ')).toBe('SELECT * FROM filme');
    expect(normalizeQuerySql('WITH x AS (SELECT 1) SELECT * FROM x')).toContain('WITH x');
  });

  it('lehnt Schreiben und Struktur ab — eine Abfrage ist nur lesend', () => {
    expect(() => normalizeQuerySql('DELETE FROM filme')).toThrow();
    expect(() => normalizeQuerySql('SELECT 1; DROP TABLE filme')).toThrow();
  });

  it('lehnt ${…}-Tokens ab: eine View hat keine Parameter', () => {
    expect(() => normalizeQuerySql('SELECT * FROM filme WHERE id = ${id}')).toThrow(/tokens/);
  });
});

describe('saveSavedQuery', () => {
  it('prüft vorher als Leserolle der App und legt die View mit security_invoker an', async () => {
    const res = await saveSavedQuery(3, 'offene_filme', { sql: 'SELECT * FROM filme;' }, 'admin');

    expect(res).toEqual({ created: true });
    expect(readOnlyMock).toHaveBeenCalledWith(
      'SELECT * FROM (SELECT * FROM filme) AS _abfrage LIMIT 0',
      [],
      10_000,
      { appId: 3 }
    );
    expect(ddlCalls).toContain(
      'CREATE VIEW "kino"."offene_filme" WITH (security_invoker = on) AS SELECT * FROM filme'
    );
    expect(ddlCalls.some((t) => t.includes('INSERT INTO app.application_saved_query'))).toBe(true);
    expect(ddlCalls.at(-1)).toBe('COMMIT');
  });

  it('was die Leserolle nicht lesen darf, wird gar nicht erst gespeichert', async () => {
    readOnlyMock.mockRejectedValueOnce(new Error('permission denied for table filme'));

    await expect(
      saveSavedQuery(3, 'fremd', { sql: 'SELECT * FROM andere.filme' }, 'admin')
    ).rejects.toMatchObject({ statusCode: 400, code: 'QUERY_ERROR' });
    expect(ddlCalls).toEqual([]);
  });

  it('keine Abfrage mit dem Namen einer Tabelle der App', async () => {
    bestand({ relkind: 'r' });

    await expect(saveSavedQuery(3, 'filme', { sql: 'SELECT 1' }, 'admin')).rejects.toMatchObject({
      statusCode: 409,
    });
    expect(ddlCalls.some((t) => t.startsWith('CREATE VIEW'))).toBe(false);
    expect(ddlCalls).toContain('ROLLBACK');
  });

  it('lehnt einen ungültigen Namen vor jedem Datenbankzugriff ab', async () => {
    await expect(
      saveSavedQuery(3, 'Offene Filme', { sql: 'SELECT 1' }, 'admin')
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(readOnlyMock).not.toHaveBeenCalled();
  });

  it('Ändern: abhängige Abfragen ab und danach aus ihrem SQL neu', async () => {
    bestand({ relkind: 'v', existing: true, dependents: ['top_filme'] });

    await saveSavedQuery(3, 'offene_filme', { sql: 'SELECT * FROM filme' }, 'admin');

    const dropDep = ddlCalls.indexOf('DROP VIEW IF EXISTS "kino"."top_filme"');
    const create = ddlCalls.indexOf(
      'CREATE VIEW "kino"."offene_filme" WITH (security_invoker = on) AS SELECT * FROM filme'
    );
    const recreate = ddlCalls.indexOf(
      'CREATE VIEW "kino"."top_filme" WITH (security_invoker = on) AS SELECT * FROM basis'
    );
    expect(dropDep).toBeGreaterThan(-1);
    expect(dropDep).toBeLessThan(create);
    expect(create).toBeLessThan(recreate);
    expect(ddlCalls.some((t) => t.includes('CASCADE'))).toBe(false);
  });
});

describe('deleteSavedQuery', () => {
  it('mit Abhängigen: 409 mit Liste, nichts entfernt', async () => {
    bestand({ dependents: ['top_filme'] });

    await expect(deleteSavedQuery(3, 'offene_filme')).rejects.toMatchObject({
      statusCode: 409,
      details: { dependentQueries: [{ schema: 'kino', name: 'top_filme' }] },
    });
    expect(ddlCalls.some((t) => t.startsWith('DROP VIEW'))).toBe(false);
  });

  it('mit drop: Abhängige zuerst, dann die Abfrage — nie CASCADE', async () => {
    bestand({ dependents: ['top_filme'] });

    await expect(deleteSavedQuery(3, 'offene_filme', { dependentQueries: 'drop' })).resolves.toBe(
      true
    );
    const drops = ddlCalls.filter((t) => t.startsWith('DROP VIEW'));
    expect(drops).toEqual([
      'DROP VIEW IF EXISTS "kino"."top_filme"',
      'DROP VIEW IF EXISTS "kino"."offene_filme"',
    ]);
  });
});

describe('a view is checked where it is created (ADR 0624)', () => {
  // A bundle, a version rollback and the start create views from stored rows — before, without the
  // check of the editor, on the owner connection and in the simple protocol (several statements).
  const db = { query: ddlQuery } as unknown as Parameters<typeof syncSavedQueriesOn>[0];

  it('refuses what is not a single read statement, from a bundle as well', async () => {
    bestand();
    ddlCalls.length = 0;
    extendedCalls.length = 0;
    const failed = await syncSavedQueriesOn(db, 3, {
      replace: [
        { name: 'gut', sql: 'SELECT * FROM filme' },
        { name: 'zwei', sql: 'SELECT 1; ALTER TABLE filme DISABLE ROW LEVEL SECURITY' },
        { name: 'schreibt', sql: 'DELETE FROM filme' },
        { name: 'sitzung', sql: "SELECT set_config('morfira.zeile_alle', '1', false)" },
      ],
    });
    expect(failed.sort()).toEqual(['schreibt', 'sitzung', 'zwei']);
    const creates = ddlCalls.filter((t) => t.startsWith('CREATE VIEW'));
    expect(creates).toEqual([
      'CREATE VIEW "kino"."gut" WITH (security_invoker = on) AS SELECT * FROM filme',
    ]);
  });

  it('sends the view in the extended protocol, which refuses a second statement', async () => {
    bestand();
    extendedCalls.length = 0;
    await syncSavedQueriesOn(db, 3, { replace: [{ name: 'gut', sql: 'SELECT * FROM filme' }] });
    expect(extendedCalls).toEqual([
      'CREATE VIEW "kino"."gut" WITH (security_invoker = on) AS SELECT * FROM filme',
    ]);
  });
});
