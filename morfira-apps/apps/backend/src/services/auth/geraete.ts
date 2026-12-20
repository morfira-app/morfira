import { hash } from '@node-rs/argon2';
import type { KontoArt } from '@morfira/zod-schemas';

import { pool } from '../../db/pool.js';
import { AppError } from '../../middleware/error-handler.js';
import {
  KONTO_HASH,
  SPALTEN,
  alsKonto,
  brauchtNeuenHash,
  gruppen,
  kontoAnmelden,
  ladeNachId,
  pruefePasswort,
  type Handelnder,
  type Konto,
  type KontoZeile,
} from './konten.js';
import { revokePinSessions } from './revoked-tokens.js';
import type { AuthIdentity } from './types.js';

/**
 * Shared device with personal PIN (ADR 0328).
 *
 * A construction-site tablet signs in once as a **device**. Whoever works on it picks themselves via
 * tile and confirms with their **PIN** — without a long password, and still every
 * booking carries the person (goal Z4). The decisions of 2026-10-25:
 *
 * - **The PIN never opens admin permissions.** On the device everyone is a user with their app roles; whoever
 *   wants to administer signs in with a password. Four digits never protect the whole instance.
 * - **Five failed attempts per device and person**, then this person's PIN on this device
 *   no longer applies — until they sign in there once with their password or the admin unlocks. No
 *   waiting time: a fifteen-minute pause could be brute-forced in the long run (≈ 480 attempts a day).
 * - **The PIN applies only on a device that offers the person** (`device_person`). Without a
 *   signed-in device it is worth nothing — unlike a password.
 *
 * The PIN hash is Argon2id with the same parameters as the password: for a short PIN that does
 * not help against a stolen hash (10⁴ attempts are quickly through), but the hash never leaves the
 * database, and `app_reader` does not see the table.
 */

export const MAX_PIN_FEHLVERSUCHE = 5;
/** How long a device stays signed in (the admin can lock it at any time). */
export const GERAET_SITZUNG_TAGE = 90;
/** Maximum duration of a PIN session; the UI returns after 10 minutes of silence even earlier. */
export const PERSON_SITZUNG_STUNDEN = 12;

/** What a device shows of a person — name and state, never the hash. */
export interface GeraetPerson {
  id: number;
  login: string;
  displayName: string;
  hasPin: boolean;
  pinBlocked: boolean;
  failedPins: number;
  lastUsedAt: string | null;
}

interface PersonZeile extends KontoZeile {
  failed_pins: number;
  pin_blocked: boolean;
  last_used_at: Date | null;
}

/** The account columns with table alias — for the joins via `device_person`. */
const A_SPALTEN = SPALTEN.split(',')
  .map((s) => `a.${s.trim()}`)
  .join(', ');

function alsGeraetPerson(z: PersonZeile): GeraetPerson {
  return {
    id: z.id,
    login: z.login,
    displayName: z.display_name ?? z.login,
    hasPin: z.pin_hash !== null,
    pinBlocked: z.pin_blocked,
    failedPins: z.failed_pins,
    lastUsedAt: z.last_used_at?.toISOString() ?? null,
  };
}

function erwarte(z: KontoZeile, art: KontoArt): void {
  if (z.kind !== art) {
    throw new AppError(
      400,
      'BAD_REQUEST',
      art === 'geraet' ? `"${z.login}" is not a device` : `"${z.login}" is a device, not a person`
    ).withMessageKey(
      art === 'geraet' ? 'serverErrors.geraete.notDevice' : 'serverErrors.geraete.isDevice',
      { login: z.login }
    );
  }
}

/**
 * PINs that everyone tries first: one digit repeated, a run upward or downward. Against
 * a thief with five attempts exactly these are the dangerous ones.
 */
export function pruefePinRichtlinie(pin: string): void {
  const ziffern = [...pin].map(Number);
  const gleich = ziffern.every((z) => z === ziffern[0]);
  const schritt = (d: number) =>
    ziffern.every((z, i) => i === 0 || (ziffern[i - 1]! + d + 10) % 10 === z);
  if (gleich || schritt(1) || schritt(-1)) {
    throw new AppError(
      400,
      'PIN_POLICY',
      'The PIN must not be a sequence (1234, 4321) or a repeated digit (0000)'
    ).withMessageKey('serverErrors.geraete.pinPolicy');
  }
}

/** The admin sets a person's PIN; all locks of this person on devices lapse. */
export async function setzePin(personId: number, pin: string, von: Handelnder): Promise<Konto> {
  const z = await ladeNachId(personId);
  erwarte(z, 'person');
  if (z.is_super_admin && !von.isSuperAdmin) {
    throw new AppError(
      403,
      'FORBIDDEN',
      "Only a superadmin can set a superadmin's PIN"
    ).withMessageKey('serverErrors.geraete.superadminPin');
  }
  pruefePinRichtlinie(pin);
  const r = await pool.query<KontoZeile>(
    `UPDATE app.user_account SET pin_hash = $2, pin_changed_at = NOW(), updated_at = NOW()
      WHERE id = $1 RETURNING ${SPALTEN}`,
    [personId, await hash(pin, KONTO_HASH)]
  );
  await pool.query(
    `UPDATE app.device_person SET failed_pins = 0, pin_blocked = false, last_failed_at = NULL
      WHERE person_id = $1`,
    [personId]
  );
  return alsKonto(r.rows[0]!);
}

export async function loeschePin(personId: number): Promise<Konto> {
  const z = await ladeNachId(personId);
  erwarte(z, 'person');
  const r = await pool.query<KontoZeile>(
    `UPDATE app.user_account SET pin_hash = NULL, pin_changed_at = NOW(), updated_at = NOW()
      WHERE id = $1 RETURNING ${SPALTEN}`,
    [personId]
  );
  return alsKonto(r.rows[0]!);
}

/**
 * The people of a device, as the tile picker shows them. `nurAuswaehlbar` omits locked
 * accounts — for the administration they stay visible, so that nobody silently disappears.
 */
export async function personenDesGeraets(
  deviceId: number,
  nurAuswaehlbar = false
): Promise<GeraetPerson[]> {
  const r = await pool.query<PersonZeile>(
    `SELECT ${A_SPALTEN}, dp.failed_pins, dp.pin_blocked, dp.last_used_at
       FROM app.device_person dp
       JOIN app.user_account a ON a.id = dp.person_id
      WHERE dp.device_id = $1 ${nurAuswaehlbar ? 'AND NOT a.locked' : ''}
      ORDER BY lower(coalesce(a.display_name, a.login))`,
    [deviceId]
  );
  return r.rows.map(alsGeraetPerson);
}

/**
 * Which people a device offers — the list replaces the previous one. Whoever stays keeps their
 * error counter: removing and re-adding is no way around the lock. Whoever goes
 * loses their running PIN session on this device.
 */
export async function ordnePersonenZu(
  deviceId: number,
  personIds: number[],
  von: Handelnder
): Promise<{ vorher: string[]; nachher: GeraetPerson[] }> {
  const geraet = await ladeNachId(deviceId);
  erwarte(geraet, 'geraet');
  const ids = [...new Set(personIds)];
  if (ids.length) {
    const r = await pool.query<{ id: number; login: string; kind: KontoArt }>(
      'SELECT id, login, kind FROM app.user_account WHERE id = ANY($1::int[])',
      [ids]
    );
    const fehlt = ids.filter((id) => !r.rows.some((z) => z.id === id));
    if (fehlt.length)
      throw new AppError(
        404,
        'NOT_FOUND',
        `Account ${fehlt.join(', ')} does not exist`
      ).withMessageKey('serverErrors.geraete.accountsMissing', { ids: fehlt.join(', ') });
    const geraete = r.rows.filter((z) => z.kind !== 'person').map((z) => z.login);
    if (geraete.length) {
      throw new AppError(
        400,
        'BAD_REQUEST',
        `A device cannot be a person: ${geraete.join(', ')}`
      ).withMessageKey('serverErrors.geraete.deviceAsPerson', { logins: geraete.join(', ') });
    }
  }
  const vorher = (await personenDesGeraets(deviceId)).map((p) => p.login);
  const entfernt = await pool.query<{ login: string }>(
    `WITH weg AS (
       DELETE FROM app.device_person WHERE device_id = $1 AND NOT (person_id = ANY($2::int[]))
       RETURNING person_id
     )
     SELECT a.login FROM weg JOIN app.user_account a ON a.id = weg.person_id`,
    [deviceId, ids]
  );
  // Whoever is taken off the device loses the running PIN session immediately — not only after 12 hours.
  for (const { login } of entfernt.rows) {
    await revokePinSessions(geraet.login, login, von.username);
  }
  if (ids.length) {
    await pool.query(
      `INSERT INTO app.device_person (device_id, person_id, created_by)
       SELECT $1, unnest($2::int[]), $3
       ON CONFLICT (device_id, person_id) DO NOTHING`,
      [deviceId, ids, von.username]
    );
  }
  return { vorher, nachher: await personenDesGeraets(deviceId) };
}

/** The admin lifts a person's PIN lock on a device. */
export async function entsperrePin(deviceId: number, personId: number): Promise<GeraetPerson> {
  const r = await pool.query(
    `UPDATE app.device_person SET failed_pins = 0, pin_blocked = false, last_failed_at = NULL
      WHERE device_id = $1 AND person_id = $2`,
    [deviceId, personId]
  );
  if (!r.rowCount)
    throw new AppError(
      404,
      'NOT_FOUND',
      'The person is not assigned to this device'
    ).withMessageKey('serverErrors.geraete.personNotAssigned');
  const p = (await personenDesGeraets(deviceId)).find((x) => x.id === personId);
  return p!;
}

/** The identity of a PIN session: the person, **without** admin level. */
function personIdentitaet(z: KontoZeile): AuthIdentity & { userId: number } {
  return {
    userId: z.id,
    username: z.login,
    displayName: z.display_name ?? z.login,
    isAdmin: false,
    isSuperAdmin: false,
    // Only `user`: the admin groups would carry the level into the session (`currentPrivileges`).
    groups: gruppen({ is_admin: false, is_super_admin: false }),
  };
}

async function zuordnung(deviceId: number, personId: number): Promise<PersonZeile> {
  const r = await pool.query<PersonZeile>(
    `SELECT ${A_SPALTEN}, dp.failed_pins, dp.pin_blocked, dp.last_used_at
       FROM app.device_person dp
       JOIN app.user_account a ON a.id = dp.person_id
       JOIN app.user_account g ON g.id = dp.device_id AND g.kind = 'geraet' AND NOT g.locked
      WHERE dp.device_id = $1 AND dp.person_id = $2`,
    [deviceId, personId]
  );
  const z = r.rows[0];
  // No distinction outward whether the person is missing or not assigned.
  if (!z || z.kind !== 'person') throw new AppError(404, 'NOT_FOUND', 'Person not found');
  return z;
}

/**
 * On the device: person + PIN → the person's identity. A failed attempt counts per device and person; the
 * fifth locks the PIN there. The answer names the remaining attempts — the device is already
 * signed in, and the person should know when they had better use the password.
 */
export async function pinAnmelden(
  deviceId: number,
  personId: number,
  pin: string,
  jetzt: Date = new Date()
): Promise<AuthIdentity & { userId: number }> {
  const z = await zuordnung(deviceId, personId);
  if (z.locked) throw new AppError(403, 'ACCOUNT_LOCKED', 'Account is locked');
  if (z.pin_blocked) throw new AppError(423, 'PIN_BLOCKED', 'PIN blocked on this device');
  if (!z.pin_hash) throw new AppError(409, 'PIN_NOT_SET', 'No PIN set for this person');
  if (!(await pruefePasswort(z.pin_hash, pin))) {
    const r = await pool.query<{ failed_pins: number; pin_blocked: boolean }>(
      `UPDATE app.device_person
          SET failed_pins = failed_pins + 1,
              pin_blocked = failed_pins + 1 >= $3,
              last_failed_at = $4
        WHERE device_id = $1 AND person_id = $2
        RETURNING failed_pins, pin_blocked`,
      [deviceId, personId, MAX_PIN_FEHLVERSUCHE, jetzt]
    );
    const stand = r.rows[0];
    // `justBlocked`: this attempt caused the lock — only that belongs in the audit, not every further one.
    if (stand?.pin_blocked) {
      throw new AppError(423, 'PIN_BLOCKED', 'PIN blocked on this device', { justBlocked: true });
    }
    throw new AppError(401, 'INVALID_PIN', 'Wrong PIN', {
      remaining: MAX_PIN_FEHLVERSUCHE - (stand?.failed_pins ?? 0),
    });
  }
  const neuerHash = brauchtNeuenHash(z.pin_hash) ? await hash(pin, KONTO_HASH) : null;
  await pool.query(
    `UPDATE app.device_person SET failed_pins = 0, last_failed_at = NULL, last_used_at = $3
      WHERE device_id = $1 AND person_id = $2`,
    [deviceId, personId, jetzt]
  );
  if (neuerHash) {
    await pool.query('UPDATE app.user_account SET pin_hash = $2 WHERE id = $1', [
      personId,
      neuerHash,
    ]);
  }
  return personIdentitaet(z);
}

/**
 * On the device: the person unlocks their locked PIN with the **password**. Verified via
 * `kontoAnmelden` — with the same brake after ten failed attempts as every sign-in, so that the
 * password field on the device is no detour around it.
 */
export async function passwortEntsperren(
  deviceId: number,
  personId: number,
  passwort: string,
  jetzt: Date = new Date()
): Promise<AuthIdentity & { userId: number }> {
  const z = await zuordnung(deviceId, personId);
  await kontoAnmelden(z.login, passwort, jetzt);
  await pool.query(
    `UPDATE app.device_person
        SET failed_pins = 0, pin_blocked = false, last_failed_at = NULL, last_used_at = $3
      WHERE device_id = $1 AND person_id = $2`,
    [deviceId, personId, jetzt]
  );
  return personIdentitaet(z);
}
