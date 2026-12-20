import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest';
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  statSync,
  readdirSync,
  readFileSync,
  rmSync,
  existsSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

/**
 * Guard for ADR 0174 (finding 1): a backup error does not reveal the database password, and
 * the backup files are readable only by the service.
 *
 * The child process is imitated as Node reports it: if it fails, `err.message` begins with
 * `Command failed: <command> <arguments>`. If the password were in the arguments, it would thus be
 * in the log, in the event and in the alert mail — exactly that is what the test checks, instead of trusting a string
 * in the source text.
 */

const PASSWORT = 'Beispiel-Kennwort-4711';
const WURZEL = mkdtempSync(path.join(tmpdir(), 'backup-ohne-passwort-'));
const SICHERUNGEN = path.join(WURZEL, 'sicherungen');
const RESSOURCEN = path.join(WURZEL, 'ressourcen');
mkdirSync(SICHERUNGEN);
mkdirSync(RESSOURCEN);
writeFileSync(path.join(RESSOURCEN, 'bild.txt'), 'inhalt');

process.env['DATABASE_URL'] = `postgresql://nutzer:${PASSWORT}@db.example:5432/morfira`;
process.env['BACKUP_DIR'] = SICHERUNGEN;
process.env['RESOURCES_DIR'] = RESSOURCEN;

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const emitMock = vi.fn();
vi.mock('../services/workflows/event-bus.js', () => ({ emitWorkflowEvent: emitMock }));

interface Aufruf {
  cmd: string;
  args: string[];
  /** The password file as pg_dump found it at the moment of the call (afterwards it is deleted). */
  passfile: { pfad: string; inhalt: string; mode: number } | null;
}
const aufrufe: Aufruf[] = [];
let pgDumpScheitert = false;

vi.mock('node:child_process', () => ({
  execFile: (
    cmd: string,
    args: string[],
    _opts: unknown,
    cb: (err: Error | null, stdout?: string, stderr?: string) => void
  ) => {
    let passfile: Aufruf['passfile'] = null;
    if (cmd === 'pg_dump') {
      const pfad = new URL(args[args.indexOf('--dbname') + 1]!).searchParams.get('passfile');
      if (pfad) {
        passfile = {
          pfad,
          inhalt: readFileSync(pfad, 'utf8'),
          mode: statSync(pfad).mode & 0o777,
        };
      }
    }
    aufrufe.push({ cmd, args, passfile });
    if (cmd === 'pg_dump' && pgDumpScheitert) {
      // So formuliert Node einen gescheiterten Kindprozess.
      cb(new Error(`Command failed: ${cmd} ${args.join(' ')}\npg_dump: error: connection failed`));
      return;
    }
    const ziel = cmd === 'pg_dump' ? args[args.indexOf('-f') + 1] : args[args.indexOf('czf') + 1];
    writeFileSync(ziel!, 'x', { mode: 0o644 });
    cb(null, '', '');
  },
}));

const { runBackup, pgDumpConnection, pgpassLine, redactBackupError } =
  await import('../services/backup/service.js');

beforeEach(() => {
  aufrufe.length = 0;
  pgDumpScheitert = false;
  emitMock.mockReset();
  queryMock.mockReset().mockImplementation((sql: string) => {
    if (sql.includes('INSERT INTO app.backup_run')) return { rows: [{ id: 9 }], rowCount: 1 };
    return { rows: [], rowCount: 0 };
  });
});

afterAll(() => rmSync(WURZEL, { recursive: true, force: true }));

describe('Backup ohne Passwort in Argumenten und Fehlermeldungen (ADR 0174)', () => {
  it('pgDumpConnection: die Adresse verliert ihr Passwort, der Lauf behält es', () => {
    const c = pgDumpConnection(`postgresql://nutzer:${encodeURIComponent('a@b/c')}@h:5432/d`);
    expect(c.url?.toString()).toBe('postgresql://nutzer@h:5432/d');
    expect(c.password).toBe('a@b/c');
    const q = pgDumpConnection('postgresql://nutzer@h/d?password=geheim&sslmode=require');
    expect(q.url?.toString()).not.toContain('geheim');
    expect(q.url?.toString()).toContain('sslmode=require');
    expect(q.password).toBe('geheim');
    // `:` and `\` are separator and escape character in .pgpass.
    expect(pgpassLine('a:b\\c')).toBe('*:*:*:*:a\\:b\\\\c\n');
  });

  it('ein scheiternder pg_dump hinterlässt das Passwort weder im Protokoll noch im Event noch im Fehler', async () => {
    pgDumpScheitert = true;
    const fehler = (await runBackup('tester').then(
      () => new Error('runBackup hätte scheitern müssen'),
      (e: unknown) => e as Error
    )) satisfies Error;
    expect(fehler).toBeInstanceOf(Error);
    expect(fehler.message).toContain('Command failed');
    expect(fehler.message).not.toContain(PASSWORT);

    const protokoll = queryMock.mock.calls.find(([sql]) =>
      String(sql).includes("status = 'error'")
    );
    expect(protokoll).toBeDefined();
    expect(JSON.stringify(protokoll![1])).not.toContain(PASSWORT);

    const event = emitMock.mock.calls.find(([name]) => name === 'backup:failed');
    expect(event).toBeDefined();
    expect(JSON.stringify(event![1])).not.toContain(PASSWORT);

    // The command line itself (visible in `ps`) does not carry it either — it travels in a
    // password file that only the service can read and that is gone after the run.
    const dump = aufrufe.find((a) => a.cmd === 'pg_dump')!;
    expect(dump.args.join(' ')).not.toContain(PASSWORT);
    expect(dump.passfile?.inhalt).toBe(pgpassLine(PASSWORT));
    expect(dump.passfile?.mode).toBe(0o600);
    expect(existsSync(dump.passfile!.pfad)).toBe(false);
  });

  it('redactBackupError tilgt das Passwort auch außerhalb einer Adresse', () => {
    const text = `FATAL: password "${PASSWORT}" rejected für postgresql://nutzer:anderes@h/d`;
    const out = redactBackupError(text, PASSWORT);
    expect(out).not.toContain(PASSWORT);
    expect(out).not.toContain('anderes');
  });

  it('legt Sicherungsordner und -dateien nur für den Dienst lesbar an (0700/0600)', async () => {
    const { directory } = await runBackup('tester');
    const ordner = path.join(SICHERUNGEN, directory);
    expect(statSync(ordner).mode & 0o777).toBe(0o700);
    const dateien = readdirSync(ordner);
    expect(dateien.sort()).toEqual(['MANIFEST.txt', 'apps_resources.tgz', 'db.dump']);
    for (const datei of dateien) {
      expect(statSync(path.join(ordner, datei)).mode & 0o777, datei).toBe(0o600);
    }
  });
});
