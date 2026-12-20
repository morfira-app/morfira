import { hash, verify } from '@node-rs/argon2';
import type { CreateKontoInput, KontoArt, UpdateKontoInput } from '@morfira/zod-schemas';

import { pool } from '../../db/pool.js';
import { AppError } from '../../middleware/error-handler.js';
import { revokeUserSessions } from './revoked-tokens.js';
import type { AuthIdentity } from './types.js';

/**
 * Local user accounts (ADR 0280): create, sign in, password, lock — in **one** place.
 *
 * - **Argon2id** with the OWASP values (46 MiB, one round, one lane; spike V4:
 *   48 ms per check in the Alpine image, scrypt at equal hardness 481 ms and 128 MiB). What is stored is
 *   the PHC string, which carries method and parameters itself; whoever was hashed with older parameters
 *   silently gets a new hash on the next successful sign-in.
 * - **Permission changes end the sessions.** Locking, admin permission, resetting the password and
 *   deleting call `revokeUserSessions` (ADR 0171). That is why the session may carry the permission level
 *   without `requireAuth` asking the database per request: a token with an outdated level
 *   is dead at the moment the level changes.
 * - **Failed attempts brake the account.** After ten failed attempts in a row it accepts no
 *   password for a quarter of an hour — in addition to the throttle per address (`auth`, 10/min).
 */

/**
 * Argon2id is the default of `@node-rs/argon2` — `Algorithm` there is a `const enum` and not usable under
 * `isolatedModules`. That Argon2id really comes out is checked by `konten.test.ts` against the
 * hash prefix; `brauchtNeuenHash` demands it as well.
 */
export const KONTO_HASH = {
  memoryCost: 47_104,
  timeCost: 1,
  parallelism: 1,
} as const;

export const MAX_FEHLVERSUCHE = 10;
export const SPERRZEIT_MINUTEN = 15;

export interface Konto {
  id: number;
  login: string;
  displayName: string | null;
  /** Person or shared device (ADR 0328). */
  kind: KontoArt;
  /** Does the person have a PIN for devices? The hash itself never leaves the service. */
  hasPin: boolean;
  isAdmin: boolean;
  isSuperAdmin: boolean;
  locked: boolean;
  mustChangePassword: boolean;
  /** Is a second factor in force (ADR 0616)? The secret itself never leaves the service. */
  hasTotp: boolean;
  lastLoginAt: string | null;
  passwordChangedAt: string | null;
  createdBy: string | null;
  createdAt: string;
}

export interface KontoZeile {
  id: number;
  login: string;
  display_name: string | null;
  kind: KontoArt;
  password_hash: string;
  pin_hash: string | null;
  is_admin: boolean;
  is_super_admin: boolean;
  locked: boolean;
  must_change_password: boolean;
  failed_logins: number;
  last_failed_at: Date | null;
  last_login_at: Date | null;
  password_changed_at: Date | null;
  created_by: string | null;
  created_at: Date;
  /** When the second factor was confirmed (ADR 0616); `null`/missing = none in force. */
  totp_set_at?: Date | null;
}

export const SPALTEN = `id, login, display_name, kind, password_hash, pin_hash, is_admin, is_super_admin, locked,
  must_change_password, failed_logins, last_failed_at, last_login_at, password_changed_at,
  created_by, created_at, totp_set_at`;

export function alsKonto(z: KontoZeile): Konto {
  return {
    id: z.id,
    login: z.login,
    displayName: z.display_name,
    kind: z.kind,
    hasPin: z.pin_hash !== null,
    isAdmin: z.is_admin,
    isSuperAdmin: z.is_super_admin,
    locked: z.locked,
    mustChangePassword: z.must_change_password,
    hasTotp: z.kind === 'person' && !!z.totp_set_at,
    lastLoginAt: z.last_login_at?.toISOString() ?? null,
    passwordChangedAt: z.password_changed_at?.toISOString() ?? null,
    createdBy: z.created_by,
    createdAt: z.created_at.toISOString(),
  };
}

export function hashPasswort(passwort: string): Promise<string> {
  return hash(passwort, KONTO_HASH);
}

/** `false` also for a broken hash — an unreadable entry is no access. */
export async function pruefePasswort(gespeichert: string, passwort: string): Promise<boolean> {
  try {
    return await verify(gespeichert, passwort);
  } catch {
    return false;
  }
}

/** Does the hash carry parameters other than today's? Then rehash on sign-in. */
export function brauchtNeuenHash(gespeichert: string): boolean {
  const { memoryCost: m, timeCost: t, parallelism: p } = KONTO_HASH;
  return !gespeichert.startsWith(`$argon2id$v=19$m=${m},t=${t},p=${p}$`);
}

/**
 * A hash against which an unknown name is checked. Without it the sign-in for a
 * nonexistent name would answer measurably faster — and thereby reveal which names exist.
 */
let attrappe: Promise<string> | null = null;
function attrappenHash(): Promise<string> {
  attrappe ??= hashPasswort('attrappe-fuer-gleiche-laufzeit');
  return attrappe;
}

/** The policy beyond the schema: not the own name, not the previous password. */
export function pruefeRichtlinie(login: string, neu: string, bisher?: string): void {
  if (neu.trim().toLowerCase() === login.trim().toLowerCase()) {
    throw new AppError(
      400,
      'PASSWORD_POLICY',
      'The password must not be the login name'
    ).withMessageKey('serverErrors.authKonten.passwordIsLogin');
  }
  if (bisher !== undefined && neu === bisher) {
    throw new AppError(
      400,
      'PASSWORD_POLICY',
      'The new password must differ from the previous one'
    ).withMessageKey('serverErrors.authKonten.passwordUnchanged');
  }
}

async function ladeZeile(login: string): Promise<KontoZeile | undefined> {
  const r = await pool.query<KontoZeile>(
    `SELECT ${SPALTEN} FROM app.user_account WHERE lower(login) = lower($1)`,
    [login]
  );
  return r.rows[0];
}

/** Is there an account with this name? The dev login does not accept such names. */
export async function kontoExistiert(login: string): Promise<boolean> {
  const r = await pool.query('SELECT 1 FROM app.user_account WHERE lower(login) = lower($1)', [
    login,
  ]);
  return r.rows.length > 0;
}

/** The groups through which a session carries its permission level (`currentPrivileges`). */
export const KONTO_GRUPPE_ADMIN = 'admin';
export const KONTO_GRUPPE_SUPERADMIN = 'superadmin';

export function gruppen(z: Pick<KontoZeile, 'is_admin' | 'is_super_admin'>): string[] {
  const g = ['user'];
  if (z.is_admin) g.push(KONTO_GRUPPE_ADMIN);
  if (z.is_super_admin) g.push(KONTO_GRUPPE_SUPERADMIN);
  return g;
}

function gebremst(z: KontoZeile, jetzt: Date): boolean {
  if (z.failed_logins < MAX_FEHLVERSUCHE || !z.last_failed_at) return false;
  return jetzt.getTime() - z.last_failed_at.getTime() < SPERRZEIT_MINUTEN * 60_000;
}

export const FALSCH = () => new AppError(401, 'INVALID_CREDENTIALS', 'Invalid credentials');

/**
 * Sign in with name and password. Unknown name, wrong password and braked account
 * answer **the same** — only whoever knows the right password learns that the account is locked.
 */
export async function kontoAnmelden(
  login: string,
  passwort: string,
  jetzt: Date = new Date()
): Promise<AuthIdentity & { userId: number; mustChangePassword: boolean; kind: KontoArt }> {
  const z = await ladeZeile(login);
  if (!z) {
    await pruefePasswort(await attrappenHash(), passwort);
    throw FALSCH();
  }
  if (gebremst(z, jetzt)) {
    await pruefePasswort(await attrappenHash(), passwort);
    throw FALSCH();
  }
  if (!(await pruefePasswort(z.password_hash, passwort))) {
    // Keeps counting, also across the limit — and starts over after the lock time has passed.
    await pool.query(
      `UPDATE app.user_account
          SET failed_logins = CASE WHEN last_failed_at < $2 THEN 1 ELSE failed_logins + 1 END,
              last_failed_at = $3
        WHERE id = $1`,
      [z.id, new Date(jetzt.getTime() - SPERRZEIT_MINUTEN * 60_000), jetzt]
    );
    throw FALSCH();
  }
  if (z.locked) throw new AppError(403, 'ACCOUNT_LOCKED', 'Account is locked');

  const neuerHash = brauchtNeuenHash(z.password_hash) ? await hashPasswort(passwort) : null;
  await pool.query(
    `UPDATE app.user_account
        SET failed_logins = 0, last_failed_at = NULL, last_login_at = $2,
            password_hash = COALESCE($3, password_hash)
      WHERE id = $1`,
    [z.id, jetzt, neuerHash]
  );
  return {
    userId: z.id,
    username: z.login,
    displayName: z.display_name ?? z.login,
    isAdmin: z.is_admin,
    isSuperAdmin: z.is_super_admin,
    groups: z.kind === 'geraet' ? [] : gruppen(z),
    mustChangePassword: z.must_change_password,
    kind: z.kind,
    ...(z.kind === 'geraet' ? { geraet: true } : {}),
    // The password is only the first step (ADR 0616) — the caller decides what the session may do.
    ...(z.kind === 'person' && z.totp_set_at ? { totpRequired: true } : {}),
  };
}

export async function listeKonten(): Promise<Konto[]> {
  const r = await pool.query<KontoZeile>(
    `SELECT ${SPALTEN} FROM app.user_account ORDER BY lower(login)`
  );
  return r.rows.map(alsKonto);
}

export async function ladeNachId(id: number): Promise<KontoZeile> {
  const r = await pool.query<KontoZeile>(`SELECT ${SPALTEN} FROM app.user_account WHERE id = $1`, [
    id,
  ]);
  const z = r.rows[0];
  if (!z) throw new AppError(404, 'NOT_FOUND', 'Account not found');
  return z;
}

export async function ladeKonto(id: number): Promise<Konto> {
  return alsKonto(await ladeNachId(id));
}

/** Who acts — for the rules “not on one's own account” and “superadmin grants superadmin”. */
export interface Handelnder {
  username: string;
  isSuperAdmin: boolean;
}

/** Without `kind` it is a person — that is how scripts and older callers keep creating. */
export type NeuesKonto = Omit<CreateKontoInput, 'kind'> & { kind?: KontoArt };

export async function legeKontoAn(eingabe: NeuesKonto, von: Handelnder): Promise<Konto> {
  const geraet = eingabe.kind === 'geraet';
  if (geraet && (eingabe.isAdmin || eingabe.isSuperAdmin)) {
    throw new AppError(400, 'BAD_REQUEST', 'A device is never an admin').withMessageKey(
      'serverErrors.authKonten.deviceNeverAdmin'
    );
  }
  if (eingabe.isSuperAdmin && !von.isSuperAdmin) {
    throw new AppError(
      403,
      'FORBIDDEN',
      'Only a superadmin grants the superadmin level'
    ).withMessageKey('serverErrors.authKonten.superadminGrantOnly');
  }
  pruefeRichtlinie(eingabe.login, eingabe.password);
  if (await kontoExistiert(eingabe.login)) {
    throw new AppError(
      409,
      'CONFLICT',
      `An account "${eingabe.login}" already exists`
    ).withMessageKey('serverErrors.authKonten.accountExists', { login: eingabe.login });
  }
  const r = await pool.query<KontoZeile>(
    // A device types its password exactly once, set up by the admin — there is no first change
    // there (there would be nobody to make it).
    `INSERT INTO app.user_account
       (login, display_name, password_hash, is_admin, is_super_admin, created_by, kind, must_change_password)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING ${SPALTEN}`,
    [
      eingabe.login,
      eingabe.displayName || null,
      await hashPasswort(eingabe.password),
      !geraet && (eingabe.isAdmin || eingabe.isSuperAdmin),
      !geraet && eingabe.isSuperAdmin,
      von.username,
      eingabe.kind ?? 'person',
      !geraet,
    ]
  );
  return alsKonto(r.rows[0]!);
}

function nichtAmEigenenKonto(
  z: KontoZeile,
  von: Handelnder,
  was: 'stufe' | 'sperren' | 'loeschen'
): void {
  if (z.login.toLowerCase() === von.username.toLowerCase()) {
    if (was === 'stufe') {
      throw new AppError(
        400,
        'BAD_REQUEST',
        'You cannot demote or promote your own account'
      ).withMessageKey('serverErrors.authKonten.ownAccountLevel');
    }
    if (was === 'sperren') {
      throw new AppError(400, 'BAD_REQUEST', 'You cannot lock your own account').withMessageKey(
        'serverErrors.authKonten.ownAccountLock'
      );
    }
    throw new AppError(400, 'BAD_REQUEST', 'You cannot delete your own account').withMessageKey(
      'serverErrors.authKonten.ownAccountDelete'
    );
  }
}

/**
 * Display name, admin level, lock. If the level or the lock changes, all sessions of the
 * account end — the next sign-in carries the new state.
 */
export async function aendereKonto(
  id: number,
  aenderung: UpdateKontoInput,
  von: Handelnder
): Promise<{ vorher: Konto; nachher: Konto; sitzungenBeendet: boolean }> {
  const z = await ladeNachId(id);
  if (z.kind === 'geraet' && (aenderung.isAdmin || aenderung.isSuperAdmin)) {
    throw new AppError(400, 'BAD_REQUEST', 'A device is never an admin').withMessageKey(
      'serverErrors.authKonten.deviceNeverAdmin'
    );
  }
  const stufeAendert =
    (aenderung.isAdmin !== undefined && aenderung.isAdmin !== z.is_admin) ||
    (aenderung.isSuperAdmin !== undefined && aenderung.isSuperAdmin !== z.is_super_admin);
  const sperreAendert = aenderung.locked !== undefined && aenderung.locked !== z.locked;
  if (stufeAendert) nichtAmEigenenKonto(z, von, 'stufe');
  if (sperreAendert && aenderung.locked) nichtAmEigenenKonto(z, von, 'sperren');
  const superAendert =
    aenderung.isSuperAdmin !== undefined && aenderung.isSuperAdmin !== z.is_super_admin;
  // A superadmin account (or the level itself) is changed only by a superadmin — otherwise an admin would lock or
  // disempower the level above them.
  if (
    (superAendert || (z.is_super_admin && (stufeAendert || sperreAendert))) &&
    !von.isSuperAdmin
  ) {
    throw new AppError(
      403,
      'FORBIDDEN',
      'Only a superadmin changes a superadmin account'
    ).withMessageKey('serverErrors.authKonten.superadminChangeOnly');
  }

  // A superadmin is always also admin (condition `user_account_super_ist_admin`). Whoever
  // explicitly takes away the admin permission takes the superadmin level with it; whoever grants the superadmin level
  // grants the admin permission with it.
  const superWunsch = aenderung.isSuperAdmin ?? z.is_super_admin;
  const adminNeu =
    aenderung.isAdmin === false ? false : superWunsch || (aenderung.isAdmin ?? z.is_admin);
  const superFinal = adminNeu && superWunsch;
  const r = await pool.query<KontoZeile>(
    `UPDATE app.user_account
        SET display_name = $2, is_admin = $3, is_super_admin = $4, locked = $5,
            failed_logins = CASE WHEN $5 = false THEN 0 ELSE failed_logins END,
            updated_at = NOW()
      WHERE id = $1
      RETURNING ${SPALTEN}`,
    [
      id,
      aenderung.displayName !== undefined ? aenderung.displayName || null : z.display_name,
      adminNeu,
      superFinal,
      aenderung.locked ?? z.locked,
    ]
  );
  const sitzungenBeendet = stufeAendert || sperreAendert;
  if (sitzungenBeendet) await revokeUserSessions(z.login, von.username);
  return { vorher: alsKonto(z), nachher: alsKonto(r.rows[0]!), sitzungenBeendet };
}

/**
 * The admin sets a new password that the holder must change on the next sign-in.
 * Running sessions end — whoever knew the old password is out.
 */
export async function setzePasswortZurueck(
  id: number,
  passwort: string,
  von: Handelnder
): Promise<Konto> {
  const z = await ladeNachId(id);
  if (z.is_super_admin && !von.isSuperAdmin) {
    throw new AppError(
      403,
      'FORBIDDEN',
      "Only a superadmin sets a superadmin's password"
    ).withMessageKey('serverErrors.authKonten.superadminPasswordOnly');
  }
  pruefeRichtlinie(z.login, passwort);
  const r = await pool.query<KontoZeile>(
    `UPDATE app.user_account
        SET password_hash = $2, must_change_password = true, failed_logins = 0,
            last_failed_at = NULL, password_changed_at = NOW(), updated_at = NOW()
      WHERE id = $1
      RETURNING ${SPALTEN}`,
    [id, await hashPasswort(passwort)]
  );
  await revokeUserSessions(z.login, von.username);
  return alsKonto(r.rows[0]!);
}

export async function loescheKonto(id: number, von: Handelnder): Promise<Konto> {
  const z = await ladeNachId(id);
  nichtAmEigenenKonto(z, von, 'loeschen');
  if (z.is_super_admin && !von.isSuperAdmin) {
    throw new AppError(403, 'FORBIDDEN', 'Only a superadmin deletes a superadmin').withMessageKey(
      'serverErrors.authKonten.superadminDeleteOnly'
    );
  }
  await pool.query('DELETE FROM app.user_account WHERE id = $1', [id]);
  await revokeUserSessions(z.login, von.username);
  return alsKonto(z);
}

/**
 * Change one's own password — also the forced change after the first sign-in. All
 * sessions end; the caller immediately gets a new token (`revokedBeforeMs` is available to them,
 * so that the new one is certainly issued after it, ADR 0298).
 */
export async function aendereEigenesPasswort(
  login: string,
  bisher: string,
  neu: string
): Promise<{ identitaet: AuthIdentity & { userId: number }; revokedBeforeMs: number }> {
  const z = await ladeZeile(login);
  if (!z || !(await pruefePasswort(z.password_hash, bisher))) {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'The previous password is wrong').withMessageKey(
      'serverErrors.authKonten.previousPasswordWrong'
    );
  }
  if (z.locked) throw new AppError(403, 'ACCOUNT_LOCKED', 'Account is locked');
  pruefeRichtlinie(z.login, neu, bisher);
  await pool.query(
    `UPDATE app.user_account
        SET password_hash = $2, must_change_password = false, password_changed_at = NOW(),
            failed_logins = 0, last_failed_at = NULL, updated_at = NOW()
      WHERE id = $1`,
    [z.id, await hashPasswort(neu)]
  );
  const { revokedBeforeMs } = await revokeUserSessions(z.login, z.login);
  return {
    identitaet: {
      userId: z.id,
      username: z.login,
      displayName: z.display_name ?? z.login,
      isAdmin: z.is_admin,
      isSuperAdmin: z.is_super_admin,
      groups: gruppen(z),
    },
    revokedBeforeMs,
  };
}
