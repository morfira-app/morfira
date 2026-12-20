import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The second factor of a local account against a real Postgres (ADR 0616, README limitation “no
 * second factor for local accounts”, fixed 2026-12).
 *
 * What a mock would not show: the atomic update that lets two requests with the same code lose one,
 * the brake that counts wrong codes in the same columns as wrong passwords, and that a secret
 * without confirmation is not in force.
 *
 * Runs only with `TEST_PG_URL` against a database whose name contains `test` or `wegwerf`: it
 * recreates the schema `app`.
 */

const URL = process.env['TEST_PG_URL'];
// The instance key the secret is encrypted with — set before the service reads it.
process.env['SECRETS_KEY'] = 'test-schluessel-fuer-den-zweiten-faktor-0123456789';

const halter: { db?: pg.Pool } = {};
vi.mock('../db/pool.js', () => ({
  pool: { query: (sql: string, p?: unknown[]) => halter.db!.query(sql, p) },
}));
vi.mock('../services/auth/revoked-tokens.js', () => ({
  revokeUserSessions: async () => ({ revokedBefore: 0, revokedBeforeMs: 0, closedStreams: 0 }),
}));

const konten = await import('../services/auth/konten.js');
const totp = await import('../services/auth/konto-totp.js');
const { base32Lesen, totpCode, zeitschritt } = await import('../services/betreuung/totp.js');

const mig = (name: string) =>
  readFileSync(resolve(import.meta.dirname, `../../../../db/migrations/${name}`), 'utf8');
const SUPER = { username: 'chefin', isSuperAdmin: true };
const PASSWORT = 'ein-langes-Passwort-17';

/** The code an authenticator app shows for this secret at this moment. */
const code = (secret: string, um: Date) => totpCode(base32Lesen(secret), zeitschritt(um.getTime()));
const MINUTE = 60_000;

describe.skipIf(!URL)('Zweiter Faktor lokaler Konten gegen Postgres', () => {
  let id = 0;
  const T0 = new Date('2026-12-17T10:00:00Z');
  const spaeter = (minuten: number) => new Date(T0.getTime() + minuten * MINUTE);

  beforeAll(async () => {
    if (!/test|wegwerf/.test(URL ?? ''))
      throw new Error('TEST_PG_URL muss auf eine Wegwerf-DB zeigen');
    halter.db = new pg.Pool({ connectionString: URL });
    await halter.db.query('DROP SCHEMA IF EXISTS app CASCADE; CREATE SCHEMA app;');
    await halter.db.query(mig('199_benutzerkonten.sql'));
    await halter.db.query('CREATE TABLE app.audit_log (id SERIAL PRIMARY KEY)');
    await halter.db.query(mig('214_geraete_pin.sql'));
    await halter.db.query(mig('327_konto_zweiter_faktor.sql'));
    await halter.db.query(mig('327_konto_zweiter_faktor.sql')); // idempotent
  });
  afterAll(async () => {
    await halter.db?.end();
  });
  beforeEach(async () => {
    await halter.db!.query('DELETE FROM app.user_account');
    const k = await konten.legeKontoAn(
      { login: 'meisterin', password: PASSWORT, isAdmin: false, isSuperAdmin: false },
      SUPER
    );
    id = k.id;
    // The forced change of the initial password is not the subject here.
    await halter.db!.query('UPDATE app.user_account SET must_change_password = false');
  });

  /** Sets the factor up completely and returns the secret. */
  async function eingerichtet(): Promise<string> {
    const { secret } = await totp.totpBeginnen('meisterin');
    await totp.totpBestaetigen('meisterin', code(secret, T0), T0);
    return secret;
  }

  it('ein begonnenes Einrichten zählt nicht — erst der bestätigte Code schaltet den Faktor ein', async () => {
    const { secret, otpauth } = await totp.totpBeginnen('meisterin');
    expect(otpauth).toContain('otpauth://totp/');
    expect(otpauth).toContain(secret);
    expect(await totp.totpAktiv('meisterin')).toBe(false);
    // The password alone still signs in: nobody is locked out by a QR code they never scanned.
    expect((await konten.kontoAnmelden('meisterin', PASSWORT)).totpRequired).toBeUndefined();

    await expect(totp.totpBestaetigen('meisterin', '000000', T0)).rejects.toMatchObject({
      code: 'INVALID_TOTP',
    });
    expect(await totp.totpAktiv('meisterin')).toBe(false);

    await totp.totpBestaetigen('meisterin', code(secret, T0), T0);
    expect(await totp.totpAktiv('meisterin')).toBe(true);
    expect((await konten.kontoAnmelden('meisterin', PASSWORT)).totpRequired).toBe(true);
    expect((await konten.listeKonten())[0]).toMatchObject({ login: 'meisterin', hasTotp: true });
  });

  it('das Geheimnis liegt verschlüsselt in der Datenbank', async () => {
    const secret = await eingerichtet();
    const r = await halter.db!.query('SELECT totp_secret FROM app.user_account WHERE id = $1', [
      id,
    ]);
    expect(r.rows[0].totp_secret).toBeTruthy();
    expect(r.rows[0].totp_secret).not.toContain(secret);
  });

  it('jeder Code gilt genau einmal — auch bei zwei gleichzeitigen Anfragen', async () => {
    const secret = await eingerichtet();
    const um = spaeter(5);
    const beide = await Promise.allSettled([
      totp.totpPruefen('meisterin', code(secret, um), um),
      totp.totpPruefen('meisterin', code(secret, um), um),
    ]);
    expect(beide.filter((e) => e.status === 'fulfilled')).toHaveLength(1);
    await expect(totp.totpPruefen('meisterin', code(secret, um), um)).rejects.toMatchObject({
      code: 'INVALID_TOTP',
    });
    // The next time step is a new code.
    await totp.totpPruefen('meisterin', code(secret, spaeter(6)), spaeter(6));
  });

  it('falsche Codes zählen gegen die Bremse des Kontos — danach hilft auch der richtige nicht', async () => {
    const secret = await eingerichtet();
    const um = spaeter(10);
    for (let i = 0; i < konten.MAX_FEHLVERSUCHE; i++) {
      await expect(totp.totpPruefen('meisterin', '000000', um)).rejects.toMatchObject({
        code: 'INVALID_TOTP',
      });
    }
    await expect(totp.totpPruefen('meisterin', code(secret, um), um)).rejects.toMatchObject({
      code: 'INVALID_TOTP',
    });
    // The same brake holds the password back: guessing codes must not be a way around it.
    await expect(konten.kontoAnmelden('meisterin', PASSWORT, um)).rejects.toMatchObject({
      code: 'INVALID_CREDENTIALS',
    });
    // After the lock time the right code passes again and clears the count.
    const danach = spaeter(10 + konten.SPERRZEIT_MINUTEN + 1);
    await totp.totpPruefen('meisterin', code(secret, danach), danach);
    const r = await halter.db!.query('SELECT failed_logins FROM app.user_account WHERE id = $1', [
      id,
    ]);
    expect(r.rows[0].failed_logins).toBe(0);
  });

  it('ein zweites Einrichten über einen bestehenden Faktor hinweg wird abgelehnt', async () => {
    await eingerichtet();
    await expect(totp.totpBeginnen('meisterin')).rejects.toMatchObject({ statusCode: 409 });
  });

  it('entfernen geht nur mit einem aktuellen Code', async () => {
    const secret = await eingerichtet();
    await expect(totp.totpEntfernen('meisterin', '000000', spaeter(3))).rejects.toMatchObject({
      code: 'INVALID_TOTP',
    });
    expect(await totp.totpAktiv('meisterin')).toBe(true);
    await totp.totpEntfernen('meisterin', code(secret, spaeter(4)), spaeter(4));
    expect(await totp.totpAktiv('meisterin')).toBe(false);
    expect((await konten.kontoAnmelden('meisterin', PASSWORT)).totpRequired).toBeUndefined();
  });

  it('ein Admin setzt den Faktor ohne Code zurück — für das verlorene Telefon', async () => {
    await eingerichtet();
    const konto = await totp.totpZuruecksetzen(id);
    expect(konto).toMatchObject({ login: 'meisterin', hasTotp: false });
    expect(await totp.totpAktiv('meisterin')).toBe(false);
    await expect(totp.totpZuruecksetzen(999_999)).rejects.toMatchObject({ statusCode: 404 });
  });

  it('ein gemeinsam genutztes Gerät hat keinen zweiten Faktor', async () => {
    await halter.db!.query("UPDATE app.user_account SET kind = 'geraet' WHERE id = $1", [id]);
    await expect(totp.totpBeginnen('meisterin')).rejects.toMatchObject({ statusCode: 400 });
  });
});
