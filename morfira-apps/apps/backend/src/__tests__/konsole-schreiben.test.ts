import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * GUARD for ADR 0238 — writing in the console. The boundaries: exactly one INSERT/UPDATE/DELETE on
 * one table of the data model; never without the app's write role; “all rows” only with a typed
 * name; before every overwrite/delete a snapshot, which disappears if nothing was written. The
 * path has additionally been run through against real Postgres with roles.
 */

const calls: string[] = [];
const state = { writer: true, failWrite: false };

const writerQuery = vi.fn(async (sql: string) => {
  calls.push(`writer:${sql.split('\n')[0]}`);
  if (state.failWrite && /^(UPDATE|DELETE|INSERT)/.test(sql)) {
    throw Object.assign(new Error('violates'), { code: '23505' });
  }
  return { rows: [], rowCount: 3 };
});
const poolQuery = vi.fn(async (sql: string, params: unknown[] = []) => {
  if (
    sql.includes('FROM app.application a') &&
    sql.includes('JOIN app.application_record_schema rs')
  ) {
    const name = String(params[1]);
    return name === 'filme'
      ? { rows: [{ db_schema: 'kino', collection: 'filme', fields: [], key_field: null }] }
      : { rows: [] };
  }
  return { rows: [], rowCount: 0 };
});

vi.mock('../db/pool.js', () => ({
  pool: { query: poolQuery, on: vi.fn() },
  connectAppWriter: vi.fn(async () =>
    state.writer ? { query: writerQuery, release: vi.fn() } : null
  ),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
const snapshotTable = vi.fn(async () => {
  calls.push('snapshot');
  return { id: 41, rowCount: 3 };
});
const deleteSnapshot = vi.fn(async () => {
  calls.push('snapshot-deleted');
  return true;
});
vi.mock('../services/records/snapshots.js', () => ({ snapshotTable, deleteSnapshot }));
const audit = vi.fn();
vi.mock('../services/audit-service.js', () => ({ audit }));

const { planConsoleWrite, runConsoleWrite } = await import('../services/records/console-write.js');

beforeEach(() => {
  calls.length = 0;
  state.writer = true;
  state.failWrite = false;
  vi.clearAllMocks();
});

const run = (sql: string, confirmTable?: string) =>
  runConsoleWrite(2, sql, { username: 'anna', ...(confirmTable ? { confirmTable } : {}) });

describe('nur eine Aktionsabfrage auf eine Tabelle des Datenmodells', () => {
  it.each([
    ['SELECT * FROM filme', /Only INSERT, UPDATE and DELETE/],
    ['TRUNCATE filme', /Empty table/],
    ['CREATE TABLE x (a text)', /Only INSERT/],
    ["UPDATE filme SET titel = 'a' WHERE nr = 1; DELETE FROM filme WHERE nr = 2", /exactly one/],
    ["UPDATE _suche SET text = '' WHERE record_key = 'a'", /not a table of the data model/],
  ])('%s', async (sql, reason) => {
    await expect(planConsoleWrite(2, sql)).rejects.toThrow(reason);
    expect(calls.some((c) => c.startsWith('writer:UPDATE') || c.startsWith('writer:DELETE'))).toBe(
      false
    );
  });

  it('ohne Rollen je App: abgelehnt statt mit Zugriff auf alle Apps', async () => {
    state.writer = false;
    await expect(
      planConsoleWrite(2, "UPDATE filme SET titel = 'a' WHERE nr = 1")
    ).rejects.toMatchObject({
      statusCode: 409,
    });
  });
});

describe('Vorschau', () => {
  it('führt aus und rollt zurück — die Zahl stimmt', async () => {
    const plan = await planConsoleWrite(2, "UPDATE filme SET titel = 'a' WHERE nr > 1");
    expect(plan).toEqual({
      kind: 'update',
      table: 'filme',
      allRows: false,
      snapshot: true,
      rowCount: 3,
    });
    expect(calls.at(-1)).toBe('writer:ROLLBACK');
    expect(calls).not.toContain('writer:COMMIT');
    expect(snapshotTable).not.toHaveBeenCalled();
  });
});

describe('Ausführen', () => {
  it('alle Zeilen: ohne oder mit falschem Namen 409, nichts geschrieben', async () => {
    await expect(run('DELETE FROM filme')).rejects.toMatchObject({ statusCode: 409 });
    await expect(run('DELETE FROM filme', 'film')).rejects.toMatchObject({ statusCode: 409 });
    expect(calls).toEqual([]);
    await run('DELETE FROM filme', 'filme');
    expect(calls).toContain('writer:COMMIT');
  });

  it('Reihenfolge: Schnappschuss, dann schreiben, dann Protokoll mit SQL und Zahl', async () => {
    const res = await run("UPDATE filme SET titel = 'a' WHERE nr = 1");
    expect(res).toMatchObject({ rowCount: 3, snapshotId: 41 });
    expect(calls.indexOf('snapshot')).toBeLessThan(calls.indexOf('writer:BEGIN'));
    expect(calls.indexOf('writer:BEGIN')).toBeLessThan(calls.indexOf('writer:COMMIT'));
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'write',
        objectType: 'db_console',
        after: expect.objectContaining({
          sql: "UPDATE filme SET titel = 'a' WHERE nr = 1",
          rowCount: 3,
        }),
      })
    );
  });

  it('schlägt das Schreiben fehl: Rollback, Schnappschuss wieder weg, Fehler als Aussage', async () => {
    state.failWrite = true;
    await expect(run("UPDATE filme SET titel = 'a' WHERE nr = 1")).rejects.toMatchObject({
      statusCode: 400,
    });
    expect(calls).toContain('writer:ROLLBACK');
    expect(calls).toContain('snapshot-deleted');
    expect(audit).not.toHaveBeenCalled();
  });

  it('reines INSERT ohne Schnappschuss, INSERT … ON CONFLICT mit', async () => {
    await run("INSERT INTO filme (titel) VALUES ('a')");
    expect(snapshotTable).not.toHaveBeenCalled();
    await run(
      "INSERT INTO filme (titel) VALUES ('a') ON CONFLICT (record_key) DO UPDATE SET titel = 'b'"
    );
    expect(snapshotTable).toHaveBeenCalledTimes(1);
  });
});
