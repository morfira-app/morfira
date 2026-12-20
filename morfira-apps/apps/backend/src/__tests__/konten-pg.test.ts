import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Local accounts (ADR 0280) against a **real** Postgres: migration 199 verbatim, the service
 * unchanged. The stand-in in `konten.test.ts` tests the logic but no SQL — column names, `CASE`
 * over timestamps and the table's conditions are only seen by a database.
 *
 * Runs only with `TEST_PG_URL` and only against a database whose name contains `test` or
 * `wegwerf` (throwaway): it recreates the schema `app`.
 */

const URL = process.env['TEST_PG_URL'];

const halter: { db?: pg.Pool } = {};
vi.mock('../db/pool.js', () => ({
  pool: { query: (sql: string, p?: unknown[]) => halter.db!.query(sql, p) },
}));
const widerrufe: string[] = [];
vi.mock('../services/auth/revoked-tokens.js', () => ({
  revokeUserSessions: async (username: string) => {
    widerrufe.push(username);
    return {
      revokedBefore: Math.floor(Date.now() / 1000),
      revokedBeforeMs: Date.now(),
      closedStreams: 0,
    };
  },
}));

const konten = await import('../services/auth/konten.js');

const MIG_199 = readFileSync(
  resolve(import.meta.dirname, '../../../../db/migrations/199_benutzerkonten.sql'),
  'utf8'
);
// Since ADR 0328 the service also reads the account's kind and PIN state.
const MIG_214 = readFileSync(
  resolve(import.meta.dirname, '../../../../db/migrations/214_geraete_pin.sql'),
  'utf8'
);
const SUPER = { username: 'chefin', isSuperAdmin: true };

describe.skipIf(!URL)('Lokale Konten gegen Postgres', () => {
  beforeAll(async () => {
    if (!/test|wegwerf/.test(URL ?? ''))
      throw new Error('TEST_PG_URL muss auf eine Wegwerf-DB zeigen');
    halter.db = new pg.Pool({ connectionString: URL });
    await halter.db.query('DROP SCHEMA IF EXISTS app CASCADE; CREATE SCHEMA app;');
    await halter.db.query(MIG_199);
    await halter.db.query(MIG_199); // idempotent
    await halter.db.query('CREATE TABLE app.audit_log (id SERIAL PRIMARY KEY)');
    await halter.db.query(MIG_214);
    // Since ADR 0616 the service also reads whether a second factor is in force (mig. 327).
    await halter.db.query(
      readFileSync(
        resolve(import.meta.dirname, '../../../../db/migrations/327_konto_zweiter_faktor.sql'),
        'utf8'
      )
    );
  });
  afterAll(async () => {
    await halter.db?.end();
  });
  beforeEach(async () => {
    await halter.db!.query('TRUNCATE app.user_account RESTART IDENTITY CASCADE');
    widerrufe.length = 0;
  });

  const anlegen = (
    login: string,
    extra: Partial<{ isAdmin: boolean; isSuperAdmin: boolean }> = {}
  ) =>
    konten.legeKontoAn(
      { login, password: 'richtig-und-lang', isAdmin: false, isSuperAdmin: false, ...extra },
      SUPER
    );

  it('legt an, meldet an und zählt Fehlversuche in der Tabelle', async () => {
    const k = await anlegen('Geselle', { isAdmin: true });
    expect(k).toMatchObject({ id: 1, login: 'Geselle', isAdmin: true, mustChangePassword: true });

    await expect(konten.kontoAnmelden('geselle', 'falsch')).rejects.toMatchObject({
      code: 'INVALID_CREDENTIALS',
    });
    await expect(konten.kontoAnmelden('geselle', 'falsch')).rejects.toBeDefined();
    const zeile = await halter.db!.query(
      'SELECT failed_logins, password_hash FROM app.user_account'
    );
    expect(zeile.rows[0]).toMatchObject({ failed_logins: 2 });
    expect(String(zeile.rows[0].password_hash)).toMatch(/^\$argon2id\$v=19\$m=47104,t=1,p=1\$/);

    const id = await konten.kontoAnmelden('GESELLE', 'richtig-und-lang');
    expect(id).toMatchObject({ userId: 1, username: 'Geselle', groups: ['user', 'admin'] });
    const nach = await halter.db!.query(
      'SELECT failed_logins, last_login_at FROM app.user_account'
    );
    expect(nach.rows[0].failed_logins).toBe(0);
    expect(nach.rows[0].last_login_at).not.toBeNull();
  });

  it('beginnt die Zählung nach Ablauf der Sperrzeit neu', async () => {
    await anlegen('geselle');
    await halter.db!.query(
      "UPDATE app.user_account SET failed_logins = 10, last_failed_at = NOW() - interval '20 minutes'"
    );
    await expect(konten.kontoAnmelden('geselle', 'falsch')).rejects.toBeDefined();
    const r = await halter.db!.query('SELECT failed_logins FROM app.user_account');
    expect(r.rows[0].failed_logins).toBe(1);
  });

  it('erzwingt eindeutige Namen ohne Rücksicht auf Groß/Klein — auch an der Datenbank vorbei', async () => {
    await anlegen('Meister');
    await expect(
      halter.db!.query(
        "INSERT INTO app.user_account (login, password_hash) VALUES ('meister', 'x')"
      )
    ).rejects.toMatchObject({ code: '23505' });
  });

  it('lässt keinen Superadmin ohne Admin-Recht zu', async () => {
    await expect(
      halter.db!.query(
        "INSERT INTO app.user_account (login, password_hash, is_super_admin) VALUES ('x1', 'x', true)"
      )
    ).rejects.toMatchObject({ code: '23514' });
  });

  it('sperrt, stuft um, setzt zurück, ändert das eigene Passwort und löscht', async () => {
    const k = await anlegen('geselle');
    const { nachher } = await konten.aendereKonto(
      k.id,
      { locked: true, displayName: 'Jan' },
      SUPER
    );
    expect(nachher).toMatchObject({ locked: true, displayName: 'Jan' });
    await expect(konten.kontoAnmelden('geselle', 'richtig-und-lang')).rejects.toMatchObject({
      code: 'ACCOUNT_LOCKED',
    });
    await konten.aendereKonto(k.id, { locked: false, isSuperAdmin: true }, SUPER);
    const super_ = (await konten.listeKonten())[0]!;
    expect(super_).toMatchObject({ isAdmin: true, isSuperAdmin: true, locked: false });

    await konten.setzePasswortZurueck(k.id, 'neues-von-der-chefin', SUPER);
    const { revokedBeforeMs } = await konten.aendereEigenesPasswort(
      'geselle',
      'neues-von-der-chefin',
      'mein-eigenes-passwort'
    );
    expect(revokedBeforeMs).toBeGreaterThan(0);
    await expect(konten.kontoAnmelden('geselle', 'mein-eigenes-passwort')).resolves.toMatchObject({
      mustChangePassword: false,
    });

    await konten.loescheKonto(k.id, SUPER);
    expect(await konten.kontoExistiert('geselle')).toBe(false);
    expect(widerrufe).toEqual(['geselle', 'geselle', 'geselle', 'geselle', 'geselle']);
  });
});
