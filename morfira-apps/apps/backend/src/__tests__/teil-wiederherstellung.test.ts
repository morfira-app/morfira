import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * GUARD for ADR 0240 — partial restore from a backup. The path (spike V7) reads the
 * COPY text stream of `pg_restore -f -`; this guard pins down the decoding by the rules of
 * Postgres, the name check (no path outside BACKUP_DIR) and the order when
 * restoring (snapshot beforehand, in the same transaction). Against real Postgres with a
 * real backup the whole path is played through — also after renaming the table.
 */

const clientQuery = vi.fn(async (sql: string, params: unknown[] = []) => {
  if (
    sql.includes('FROM app.application a') &&
    sql.includes('JOIN app.application_record_schema rs')
  ) {
    return {
      rows: [
        {
          db_schema: 'kino',
          collection: String(params[1]),
          fields: [{ name: 'titel', type: 'text' }],
          key_field: null,
        },
      ],
    };
  }
  if (
    sql.includes('FROM app.application_record_snapshot\n') ||
    sql.includes('FROM app.application_record_snapshot WHERE')
  ) {
    return {
      rows: [
        { id: '7', collection: 'filme', reason: 'backup', schema: { fields: [] }, row_count: 3 },
      ],
    };
  }
  if (sql.includes('jsonb_object_keys'))
    return { rows: [{ col: 'record_key' }, { col: 'titel' }, { col: 'alt' }] };
  if (sql.includes('count(*) AS n')) return { rows: [{ n: '3' }] };
  if (sql.includes('INSERT INTO app.application_record_snapshot\n')) return { rows: [{ id: '8' }] };
  if (sql.startsWith('INSERT INTO "kino"')) return { rows: [], rowCount: 2 };
  if (sql.startsWith('DELETE FROM "kino"')) return { rows: [], rowCount: 1 };
  return { rows: [], rowCount: 0 };
});
const client = { query: clientQuery, release: vi.fn() };
vi.mock('../db/pool.js', () => ({
  pool: { query: clientQuery, connect: vi.fn(async () => client), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
vi.mock('../services/audit-service.js', () => ({ audit: vi.fn() }));
vi.mock('../config.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../config.js')>();
  return { ...real, config: { ...real.config, backupDir: '/sicherungen' } };
});

const { decodeCopyField, copyColumns, loadFromBackup, restoreRows } =
  await import('../services/records/backup-restore.js');

beforeEach(() => {
  clientQuery.mockClear();
});

describe('COPY-Textformat (Spike V7)', () => {
  it.each([
    ['\\N', null],
    ['Metropolis', 'Metropolis'],
    ['C:\\\\daten\\\\neu', 'C:\\daten\\neu'],
    ['Zeile 1\\nZeile 2', 'Zeile 1\nZeile 2'],
    ['a\\tb', 'a\tb'],
    ["O'Brien; kino.filme", "O'Brien; kino.filme"],
    ['\\101\\x42', 'AB'],
    ['', ''],
  ])('%s', (field, value) => {
    expect(decodeCopyField(field)).toBe(value);
  });

  it('Spaltenkopf, auch mit gequoteten Namen', () => {
    expect(copyColumns('COPY kino.filme (record_key, nr, "Titel ""x""") FROM stdin;')).toEqual([
      'record_key',
      'nr',
      'Titel "x"',
    ]);
    expect(copyColumns('SET search_path = kino;')).toBeNull();
  });
});

describe('Sicherung wählen', () => {
  it.each(['../etc', 'morfira-2026', 'morfira-20261006-020000/../../x'])(
    'kein Pfad außerhalb: %s',
    async (name) => {
      await expect(loadFromBackup(2, name, 'filme', 'anna')).rejects.toMatchObject({
        statusCode: 400,
      });
    }
  );
});

describe('Zurückspielen', () => {
  it('Schnappschuss vor dem Schreiben, nur Spalten von damals und heute, Rest löschen', async () => {
    const res = await restoreRows(2, 7, ['1', '2', '9'], 'anna');
    expect(res).toEqual({ written: 2, deleted: 1, snapshotId: 8 });
    const sqls = clientQuery.mock.calls.map(([s]) => String(s));
    const vorher = sqls.findIndex((s) =>
      s.includes('INSERT INTO app.application_record_snapshot\n')
    );
    const schreiben = sqls.findIndex((s) => s.startsWith('INSERT INTO "kino"'));
    const loeschen = sqls.findIndex((s) => s.startsWith('DELETE FROM "kino"'));
    expect(vorher).toBeGreaterThan(-1);
    expect(schreiben).toBeGreaterThan(vorher);
    expect(loeschen).toBeGreaterThan(schreiben);
    expect(sqls.indexOf('COMMIT')).toBeGreaterThan(loeschen);
    // Column `alt` no longer exists today — it is not written.
    expect(sqls[schreiben]).toContain('("record_key", "titel")');
    expect(sqls[schreiben]).not.toContain('"alt"');
  });

  it('ohne Auswahl 400', async () => {
    await expect(restoreRows(2, 7, [], 'anna')).rejects.toMatchObject({ statusCode: 400 });
  });
});
