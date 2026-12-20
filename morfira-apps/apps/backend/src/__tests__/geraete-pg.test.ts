import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Shared device with a personal PIN (ADR 0328) against a **real** Postgres: migrations 199 and 214
 * verbatim, the service unchanged. The lock counts in SQL (`failed_pins + 1 >= 5`), the assignment
 * replaces a list with `ANY`/`unnest`, and the table forbids a device with admin or PIN —
 * only a database sees that.
 *
 * Runs only with `TEST_PG_URL` and only against a database whose name contains `test` or `wegwerf`:
 * it recreates the schema `app`.
 */

const URL = process.env['TEST_PG_URL'];

const halter: { db?: pg.Pool } = {};
vi.mock('../db/pool.js', () => ({
  pool: { query: (sql: string, p?: unknown[]) => halter.db!.query(sql, p) },
}));
const pinWiderrufe: string[][] = [];
vi.mock('../services/auth/revoked-tokens.js', () => ({
  revokePinSessions: async (geraet: string, person: string, von: string) => {
    pinWiderrufe.push([geraet, person, von]);
    return 0;
  },
  revokeUserSessions: async () => ({
    revokedBefore: Math.floor(Date.now() / 1000),
    revokedBeforeMs: Date.now(),
    closedStreams: 0,
  }),
}));

const konten = await import('../services/auth/konten.js');
const geraete = await import('../services/auth/geraete.js');

const mig = (name: string) =>
  readFileSync(resolve(import.meta.dirname, `../../../../db/migrations/${name}`), 'utf8');
const SUPER = { username: 'chefin', isSuperAdmin: true };

describe.skipIf(!URL)('Geräte und PINs gegen Postgres', () => {
  beforeAll(async () => {
    if (!/test|wegwerf/.test(URL ?? ''))
      throw new Error('TEST_PG_URL muss auf eine Wegwerf-DB zeigen');
    halter.db = new pg.Pool({ connectionString: URL });
    await halter.db.query('DROP SCHEMA IF EXISTS app CASCADE; CREATE SCHEMA app;');
    // Mig. 214 adds `device` to the audit log; the table itself is created early (mig. 011).
    await halter.db.query('CREATE TABLE app.audit_log (id SERIAL PRIMARY KEY)');
    await halter.db.query(mig('199_benutzerkonten.sql'));
    await halter.db.query(mig('214_geraete_pin.sql'));
    await halter.db.query(mig('214_geraete_pin.sql')); // idempotent
    // Since ADR 0616 the service also reads whether a second factor is in force (mig. 327).
    await halter.db.query(mig('327_konto_zweiter_faktor.sql'));
  });
  afterAll(async () => {
    await halter.db?.end();
  });
  beforeEach(async () => {
    await halter.db!.query('TRUNCATE app.user_account RESTART IDENTITY CASCADE');
  });

  const person = (login: string, extra: { isAdmin?: boolean } = {}) =>
    konten.legeKontoAn(
      {
        login,
        password: `${login}-passwort-1`,
        isAdmin: extra.isAdmin ?? false,
        isSuperAdmin: false,
      },
      SUPER
    );
  const geraet = (login = 'tablet') =>
    konten.legeKontoAn(
      { login, password: 'tablet-passwort-1', isAdmin: false, isSuperAdmin: false, kind: 'geraet' },
      SUPER
    );

  async function aufbau() {
    const t = await geraet();
    const jan = await person('jan', { isAdmin: true });
    const eva = await person('eva');
    await geraete.setzePin(jan.id, '4711', SUPER);
    await geraete.ordnePersonenZu(t.id, [jan.id, eva.id], SUPER);
    return { t, jan, eva };
  }

  it('ein Gerät meldet sich ohne Erstwechsel an und trägt keine Gruppen', async () => {
    const t = await geraet();
    expect(t.kind).toBe('geraet');
    const id = await konten.kontoAnmelden('tablet', 'tablet-passwort-1');
    expect(id).toMatchObject({
      geraet: true,
      groups: [],
      mustChangePassword: false,
      isAdmin: false,
    });
  });

  it('die Tabelle verbietet ein Gerät mit Admin-Recht oder PIN', async () => {
    const t = await geraet();
    await expect(
      halter.db!.query('UPDATE app.user_account SET is_admin = true WHERE id = $1', [t.id])
    ).rejects.toThrow(/user_account_geraet_schlicht/);
    await expect(
      halter.db!.query("UPDATE app.user_account SET pin_hash = 'x' WHERE id = $1", [t.id])
    ).rejects.toThrow(/user_account_geraet_schlicht/);
    await expect(konten.aendereKonto(t.id, { isAdmin: true }, SUPER)).rejects.toThrow(
      /never an admin/
    );
  });

  it('PIN-Richtlinie: keine Reihe, keine wiederholte Ziffer', async () => {
    const jan = await person('jan');
    for (const pin of ['0000', '1234', '4321', '7890', '98765'])
      await expect(geraete.setzePin(jan.id, pin, SUPER), pin).rejects.toMatchObject({
        code: 'PIN_POLICY',
      });
    const k = await geraete.setzePin(jan.id, '4711', SUPER);
    expect(k.hasPin).toBe(true);
    const r = await halter.db!.query('SELECT pin_hash FROM app.user_account WHERE id = $1', [
      jan.id,
    ]);
    expect(r.rows[0].pin_hash).toMatch(/^\$argon2id\$/);
  });

  it('Zuordnung: nur Personen, Geräte nicht; ersetzt die Liste', async () => {
    const { t, jan, eva } = await aufbau();
    const zweites = await geraet('tablet-2');
    await expect(geraete.ordnePersonenZu(t.id, [zweites.id], SUPER)).rejects.toThrow(
      /A device cannot be a person/
    );
    await expect(geraete.ordnePersonenZu(jan.id, [eva.id], SUPER)).rejects.toThrow(
      /is not a device/
    );
    const { vorher, nachher } = await geraete.ordnePersonenZu(t.id, [eva.id], SUPER);
    expect(vorher.sort()).toEqual(['eva', 'jan']);
    expect(nachher.map((p) => p.login)).toEqual(['eva']);
  });

  it('richtige PIN: die Person — ohne Admin-Stufe, obwohl ihr Konto Admin ist', async () => {
    const { t, jan } = await aufbau();
    const id = await geraete.pinAnmelden(t.id, jan.id, '4711');
    expect(id).toMatchObject({
      username: 'jan',
      isAdmin: false,
      isSuperAdmin: false,
      groups: ['user'],
    });
  });

  it('fünf falsche PINs sperren die PIN an diesem Gerät — auch die richtige gilt dann nicht', async () => {
    const { t, jan } = await aufbau();
    const reste: number[] = [];
    for (let i = 0; i < 4; i++) {
      const e = await geraete.pinAnmelden(t.id, jan.id, '0815').catch((x: unknown) => x);
      reste.push((e as { details: { remaining: number } }).details.remaining);
    }
    expect(reste).toEqual([4, 3, 2, 1]);
    await expect(geraete.pinAnmelden(t.id, jan.id, '0815')).rejects.toMatchObject({
      code: 'PIN_BLOCKED',
    });
    await expect(geraete.pinAnmelden(t.id, jan.id, '4711')).rejects.toMatchObject({
      code: 'PIN_BLOCKED',
    });
    // On another device the lock does not count.
    const t2 = await geraet('tablet-2');
    await geraete.ordnePersonenZu(t2.id, [jan.id], SUPER);
    await expect(geraete.pinAnmelden(t2.id, jan.id, '4711')).resolves.toMatchObject({
      username: 'jan',
    });
  });

  it('Herausnehmen und wieder Aufnehmen ist kein Weg um die Sperre', async () => {
    const { t, jan, eva } = await aufbau();
    for (let i = 0; i < 5; i++) await geraete.pinAnmelden(t.id, jan.id, '0815').catch(() => null);
    await geraete.ordnePersonenZu(t.id, [jan.id, eva.id], SUPER); // jan stays in
    const [p] = (await geraete.personenDesGeraets(t.id)).filter((x) => x.login === 'jan');
    expect(p!.pinBlocked).toBe(true);
  });

  it('wer vom Gerät genommen wird, verliert die laufende PIN-Sitzung — wer bleibt, nicht', async () => {
    const { t, jan, eva } = await aufbau();
    pinWiderrufe.length = 0;
    await geraete.ordnePersonenZu(t.id, [jan.id], SUPER);
    expect(pinWiderrufe).toEqual([['tablet', 'eva', 'chefin']]);
    pinWiderrufe.length = 0;
    await geraete.ordnePersonenZu(t.id, [jan.id], SUPER); // nobody leaves
    expect(pinWiderrufe).toEqual([]);
    await geraete.ordnePersonenZu(t.id, [], SUPER);
    expect(pinWiderrufe).toEqual([['tablet', 'jan', 'chefin']]);
    expect(eva.login).toBe('eva');
  });

  it('das Passwort gibt die gesperrte PIN frei; ein falsches nicht', async () => {
    const { t, jan } = await aufbau();
    for (let i = 0; i < 5; i++) await geraete.pinAnmelden(t.id, jan.id, '0815').catch(() => null);
    await expect(geraete.passwortEntsperren(t.id, jan.id, 'falsch-falsch-1')).rejects.toMatchObject(
      {
        code: 'INVALID_CREDENTIALS',
      }
    );
    await expect(geraete.passwortEntsperren(t.id, jan.id, 'jan-passwort-1')).resolves.toMatchObject(
      {
        username: 'jan',
        isAdmin: false,
      }
    );
    await expect(geraete.pinAnmelden(t.id, jan.id, '4711')).resolves.toMatchObject({
      username: 'jan',
    });
  });

  it('eine neue PIN vom Admin hebt die Sperren der Person auf', async () => {
    const { t, jan } = await aufbau();
    for (let i = 0; i < 5; i++) await geraete.pinAnmelden(t.id, jan.id, '0815').catch(() => null);
    await geraete.setzePin(jan.id, '2580', SUPER);
    await expect(geraete.pinAnmelden(t.id, jan.id, '2580')).resolves.toMatchObject({
      username: 'jan',
    });
  });

  it('gesperrte Person, gesperrtes Gerät, fremde Person, keine PIN', async () => {
    const { t, jan, eva } = await aufbau();
    await expect(geraete.pinAnmelden(t.id, eva.id, '4711')).rejects.toMatchObject({
      code: 'PIN_NOT_SET',
    });
    const fremd = await person('ole');
    await geraete.setzePin(fremd.id, '4711', SUPER);
    await expect(geraete.pinAnmelden(t.id, fremd.id, '4711')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await konten.aendereKonto(jan.id, { locked: true }, SUPER);
    await expect(geraete.pinAnmelden(t.id, jan.id, '4711')).rejects.toMatchObject({
      code: 'ACCOUNT_LOCKED',
    });
    expect((await geraete.personenDesGeraets(t.id, true)).map((p) => p.login)).toEqual(['eva']);
    await konten.aendereKonto(jan.id, { locked: false }, SUPER);
    await konten.aendereKonto(t.id, { locked: true }, SUPER);
    await expect(geraete.pinAnmelden(t.id, jan.id, '4711')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('der Admin hebt eine Sperre an einem Gerät auf', async () => {
    const { t, jan } = await aufbau();
    for (let i = 0; i < 5; i++) await geraete.pinAnmelden(t.id, jan.id, '0815').catch(() => null);
    const p = await geraete.entsperrePin(t.id, jan.id);
    expect(p).toMatchObject({ pinBlocked: false, failedPins: 0 });
  });

  it('ein gelöschtes Gerät nimmt seine Zuordnungen mit', async () => {
    const { t } = await aufbau();
    await konten.loescheKonto(t.id, SUPER);
    const r = await halter.db!.query('SELECT count(*)::int AS n FROM app.device_person');
    expect(r.rows[0].n).toBe(0);
  });
});
