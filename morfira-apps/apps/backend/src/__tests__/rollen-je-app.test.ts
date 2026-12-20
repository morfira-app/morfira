import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createHmac } from 'node:crypto';

/**
 * GUARD for ADR 0216/0218 — authored SQL runs as the role of **its** app.
 *
 * - `queryReadOnly(…, { appId })` reads via `<schema>__lesen` with search path `<schema>, public`; without an
 *   app as `app_reader`.
 * - Action SQL gets its own connection as `<schema>__schreiben` — only at the first step,
 *   committed/rolled back with the run.
 * - Passwords are derived: `HMAC-SHA256(APP_DB_ROLE_SECRET, rolle)`.
 * What the roles may do in the database is checked by `test_db_rollen_postgres.py` against real Postgres.
 */

const SECRET = 'x'.repeat(40);
const created: { cs: string; connectSpy: ReturnType<typeof vi.fn>; queries: string[] }[] = [];

vi.mock('pg', () => {
  class Pool {
    cs: string;
    queries: string[] = [];
    // The spy itself: the pool's `connect` is wrapped by the row scope (ADR 0625, `row-scope.ts`).
    connectSpy = vi.fn(async () => ({
      query: vi.fn(async (sql: string) => {
        this.queries.push(sql);
        return { rows: [{ n: 1 }], rowCount: 1 };
      }),
      release: vi.fn(),
    }));
    connect = this.connectSpy;
    query = vi.fn(async () => ({ rows: [{ db_schema: 'kunden' }] }));
    on = vi.fn();
    end = vi.fn(async () => undefined);
    constructor(opts: { connectionString: string }) {
      this.cs = opts.connectionString;
      created.push(this);
    }
  }
  return { default: { Pool, escapeIdentifier: (s: string) => `"${s}"` } };
});

beforeEach(() => {
  created.length = 0;
  vi.resetModules();
  process.env['DATABASE_URL'] = 'postgresql://app_rt:x@db:5432/morfira';
  process.env['READ_DATABASE_URL'] = 'postgresql://app_reader:y@db:5432/morfira';
  process.env['APP_DB_ROLE_SECRET'] = SECRET;
});

const nutzer = (cs: string) => new URL(cs).username;

describe('Lesen als Rolle der App (ADR 0216)', () => {
  it('liest mit App über <schema>__lesen und setzt den Suchpfad', async () => {
    const { queryReadOnly } = await import('../db/pool.js');
    await queryReadOnly('SELECT * FROM filme', [], undefined, { appId: 7 });
    const app = created.find((p) => nutzer(p.cs) === 'kunden__lesen');
    expect(app).toBeDefined();
    expect(app!.connectSpy).toHaveBeenCalledOnce();
    expect(app!.queries).toContain('SET LOCAL search_path = "kunden", public');
    expect(created.find((p) => nutzer(p.cs) === 'app_reader')!.connectSpy).not.toHaveBeenCalled();
  });

  it('nimmt das abgeleitete Passwort', async () => {
    const { queryReadOnly } = await import('../db/pool.js');
    await queryReadOnly('SELECT 1', [], undefined, { appId: 7 });
    const app = created.find((p) => nutzer(p.cs) === 'kunden__lesen')!;
    expect(new URL(app.cs).password).toBe(
      createHmac('sha256', SECRET).update('kunden__lesen').digest('hex')
    );
  });

  it('liest ohne App als app_reader', async () => {
    const { queryReadOnly } = await import('../db/pool.js');
    await queryReadOnly('SELECT 1', [], undefined, { appId: null });
    expect(created.find((p) => nutzer(p.cs) === 'app_reader')!.connectSpy).toHaveBeenCalledOnce();
    expect(created.some((p) => nutzer(p.cs).endsWith('__lesen'))).toBe(false);
  });

  it('bleibt ohne APP_DB_ROLE_SECRET beim Leser der Plattform', async () => {
    delete process.env['APP_DB_ROLE_SECRET'];
    const { queryReadOnly } = await import('../db/pool.js');
    await queryReadOnly('SELECT 1', [], undefined, { appId: 7 });
    expect(created.some((p) => nutzer(p.cs).endsWith('__lesen'))).toBe(false);
  });

  // ADR 0497 (follow-up D2): without per-app roles `app_reader` read with its own search path
  // (`app, public`) — queries without a schema (gallery templates, assistant) failed on
  // `relation … does not exist`. The boundary stays `app_reader`, only the search path is the app's.
  it('liest ohne APP_DB_ROLE_SECRET mit dem Suchpfad der App', async () => {
    delete process.env['APP_DB_ROLE_SECRET'];
    const { queryReadOnly } = await import('../db/pool.js');
    await queryReadOnly('SELECT * FROM filme', [], undefined, { appId: 7 });
    const leser = created.find((p) => nutzer(p.cs) === 'app_reader')!;
    expect(leser.connectSpy).toHaveBeenCalledOnce();
    expect(leser.queries).toContain('SET LOCAL search_path = "kunden", public');
    expect(leser.queries.at(-2)).toBe('SELECT * FROM filme');
  });

  it('setzt ohne App keinen Suchpfad', async () => {
    delete process.env['APP_DB_ROLE_SECRET'];
    const { queryReadOnly } = await import('../db/pool.js');
    await queryReadOnly('SELECT 1', [], undefined, { appId: null });
    const leser = created.find((p) => nutzer(p.cs) === 'app_reader')!;
    expect(leser.queries.some((q) => q.includes('search_path'))).toBe(false);
  });
});

describe('Grenze über alle Apps (ADR 0216, Lastmessung)', () => {
  it('lässt höchstens APP_DB_ROLE_CONNECTIONS zugleich zu — der Nächste wartet auf ein release()', async () => {
    process.env['APP_DB_ROLE_CONNECTIONS'] = '2';
    const { connectAppRole, appPoolStats } = await import('../db/app-pools.js');
    const a = await connectAppRole('a', 'lesen');
    await connectAppRole('b', 'lesen');
    let dritte = false;
    const c = connectAppRole('c', 'lesen').then((x) => ((dritte = true), x));
    await new Promise((r) => setTimeout(r, 20));
    expect(dritte).toBe(false);
    expect(appPoolStats()).toMatchObject({ ausgeliehen: 2, wartend: 1 });
    a.release();
    a.release(); // releasing twice returns the slot only once
    await c;
    expect(dritte).toBe(true);
    expect(appPoolStats()).toMatchObject({ ausgeliehen: 2, wartend: 0 });
    delete process.env['APP_DB_ROLE_CONNECTIONS'];
  });
});

describe('Aktions-SQL in eigener Verbindung (ADR 0218)', () => {
  it('öffnet die Schreibrolle erst beim ersten Schritt und schließt mit dem Lauf', async () => {
    const { authoredSession } = await import('../services/actions/authored-session.js');
    const run = { query: vi.fn(), release: vi.fn() };
    const s = authoredSession(7, run as never, 'erika');
    expect(created.some((p) => nutzer(p.cs) === 'kunden__schreiben')).toBe(false);
    const a = await s.get();
    const b = await s.get();
    expect(a).toBe(b);
    expect(a).not.toBe(run);
    const pool = created.find((p) => nutzer(p.cs) === 'kunden__schreiben')!;
    expect(pool.connectSpy).toHaveBeenCalledOnce();
    await s.commit();
    // Evidence (ADR 0420), author for the history via trigger (ADR 0213) and AI run — here none,
    // so explicitly empty (ADR 0251) — in one statement, then the confirmation with the run.
    expect(pool.queries).toEqual([
      'BEGIN',
      "SET LOCAL lock_timeout = '5s'",
      "SET LOCAL TIME ZONE 'Europe/Berlin'",
      "SELECT set_config('morfira.nachweis', $1, true), set_config('morfira.user', $2, true), set_config('morfira.run', '', true) || set_config('morfira.workflow_run', '', true)",
      'COMMIT',
    ]);
    s.release();
  });

  it('erklärt eine abgelaufene Sperre — die Zeile hält ein Datensatz-Schritt desselben Laufs', async () => {
    const { runAuthoredSql } = await import('../services/actions/authored-session.js');
    const sperre = Object.assign(new Error('canceling statement due to lock timeout'), {
      code: '55P03',
    });
    const eigen = { query: vi.fn().mockRejectedValue(sperre) };
    const run = { query: vi.fn().mockRejectedValue(sperre) };
    await expect(
      runAuthoredSql(
        { client: run as never, authoredClient: async () => eigen as never },
        'UPDATE t',
        []
      )
    ).rejects.toThrow(/ADR 0218/);
    // On the run connection itself (without roles) it is an ordinary lock — unchanged.
    await expect(runAuthoredSql({ client: run as never }, 'UPDATE t', [])).rejects.toBe(sperre);
  });

  it('nimmt ohne Rollen je App die Lauf-Verbindung (bisheriges Verhalten)', async () => {
    delete process.env['APP_DB_ROLE_SECRET'];
    const { authoredSession } = await import('../services/actions/authored-session.js');
    const run = { query: vi.fn(), release: vi.fn() };
    const s = authoredSession(7, run as never);
    expect(await s.get()).toBe(run);
  });

  // ADR 0497 (follow-up D2): on the run connection SQL searches in the schema `app` — an `INSERT INTO
  // artikel` of the app did not find its table. The app's search path applies to exactly that one statement.
  it('setzt ohne Rollen je App den Suchpfad der App nur um die Anweisung herum', async () => {
    delete process.env['APP_DB_ROLE_SECRET'];
    const { runAuthoredSql } = await import('../services/actions/authored-session.js');
    const run = {
      query: vi.fn(async (sql: string, _values?: unknown[]) =>
        sql.includes('current_setting')
          ? { rows: [{ p: 'app, public' }] }
          : sql.includes('SELECT db_schema')
            ? { rows: [{ db_schema: 'kunden' }] }
            : { rows: [] }
      ),
    };
    await runAuthoredSql(
      { client: run as never, context: { app: { APP_ID: 7 } } as never },
      'INSERT INTO artikel DEFAULT VALUES',
      []
    );
    const folge = run.query.mock.calls.map((c) => [c[0], c[1]]);
    expect(folge.slice(-3)).toEqual([
      ["SELECT set_config('search_path', $1, true)", ['"kunden", public']],
      ['INSERT INTO artikel DEFAULT VALUES', []],
      ["SELECT set_config('search_path', $1, true)", ['app, public']],
    ]);
  });
});
