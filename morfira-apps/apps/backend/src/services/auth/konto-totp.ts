import { pool } from '../../db/pool.js';
import { AppError } from '../../middleware/error-handler.js';
import { neuesTotpGeheimnis, otpauthAdresse, pruefeTotp } from '../betreuung/totp.js';
import { decryptSecret, encryptSecret, requireMasterKey } from '../secrets/crypto.js';
import {
  alsKonto,
  MAX_FEHLVERSUCHE,
  SPALTEN as KONTO_SPALTEN,
  SPERRZEIT_MINUTEN,
  type Konto,
  type KontoZeile,
} from './konten.js';

/**
 * The **second factor of a local account** (ADR 0616, README limitation “no second factor for local
 * accounts”, fixed 2026-12): a time-based code from an authenticator app (TOTP, RFC 6238), on top of
 * the password.
 *
 * The algorithm is the one the caretaker access has used since ADR 0518 (`betreuung/totp.ts`, no
 * dependency); what is new is where the secret lives and how the sign-in asks for it:
 *
 *  - **The secret stays with the account**, encrypted with the instance key (`SECRETS_KEY`,
 *    AES-256-GCM) in `user_account.totp_secret`. Not in the shared secret store: its global entries
 *    can be resolved by `${secret:db:…}` in what app authors build.
 *  - **Set up in two steps:** `begin` stores a secret that does not count yet; only `confirm` with a
 *    valid code switches the factor on. Someone who scans nothing cannot lock themselves out.
 *  - **Every code once:** the time step of the last accepted code is stored; an atomic update makes
 *    two requests with the same code lose one.
 *  - **Wrong codes count against the account's brake** (the same ten attempts and fifteen minutes as
 *    wrong passwords, ADR 0280) — six digits must not be guessable at the speed of the IP limit.
 *
 * Shared devices (`kind = 'geraet'`) have no second factor: nobody is there to type one, and the PIN
 * session is its own, weaker stage by design (ADR 0328).
 */

interface TotpZeile {
  id: number;
  login: string;
  kind: string;
  totp_secret: string | null;
  totp_set_at: Date | null;
  totp_last_step: string | null;
  failed_logins: number;
  last_failed_at: Date | null;
}

const SPALTEN = `id, login, kind, totp_secret, totp_set_at, totp_last_step, failed_logins, last_failed_at`;

async function lade(login: string): Promise<TotpZeile> {
  const r = await pool.query<TotpZeile>(
    `SELECT ${SPALTEN} FROM app.user_account WHERE lower(login) = lower($1)`,
    [login]
  );
  const z = r.rows[0];
  if (!z) throw new AppError(404, 'NOT_FOUND', 'Account not found');
  return z;
}

function gebremst(z: TotpZeile, jetzt: Date): boolean {
  if (z.failed_logins < MAX_FEHLVERSUCHE || !z.last_failed_at) return false;
  return jetzt.getTime() - z.last_failed_at.getTime() < SPERRZEIT_MINUTEN * 60_000;
}

const FALSCHER_CODE = () =>
  new AppError(401, 'INVALID_TOTP', 'The code is not valid').withMessageKey(
    'serverErrors.authKonten.totpInvalid'
  );

/** Is the factor switched on for this account? A stored but unconfirmed secret does not count. */
export async function totpAktiv(login: string): Promise<boolean> {
  const r = await pool.query<{ aktiv: boolean }>(
    `SELECT (totp_set_at IS NOT NULL AND kind = 'person') AS aktiv
       FROM app.user_account WHERE lower(login) = lower($1)`,
    [login]
  );
  return r.rows[0]?.aktiv === true;
}

/**
 * Start setting up: a new secret, stored but not yet in force. Returns it once — as text and as the
 * address an authenticator app reads from a QR code. Refused while a factor is active: replacing it
 * would be the same as removing it, and that needs a current code.
 */
export async function totpBeginnen(login: string): Promise<{ secret: string; otpauth: string }> {
  const z = await lade(login);
  if (z.kind !== 'person') {
    throw new AppError(400, 'BAD_REQUEST', 'Only a person sets up a second factor');
  }
  if (z.totp_set_at) {
    throw new AppError(409, 'CONFLICT', 'A second factor is already set up').withMessageKey(
      'serverErrors.authKonten.totpAlreadySet'
    );
  }
  const secret = neuesTotpGeheimnis();
  await pool.query(
    `UPDATE app.user_account SET totp_secret = $2, totp_last_step = NULL, updated_at = NOW()
      WHERE id = $1 AND totp_set_at IS NULL`,
    [z.id, encryptSecret(secret, requireMasterKey())]
  );
  return { secret, otpauth: otpauthAdresse(z.login, secret) };
}

/**
 * Checks a code against the account's secret and remembers its time step. `nurAktiv` = the factor
 * must be in force (sign-in, removal); without it the pending secret is checked (confirmation).
 * Throws `INVALID_TOTP` — the same for a wrong code, a used code, a braked account and a missing
 * secret, so that the answer tells nothing about which it was.
 */
async function pruefen(z: TotpZeile, code: string, jetzt: Date, nurAktiv: boolean): Promise<void> {
  if (!z.totp_secret || (nurAktiv && !z.totp_set_at) || gebremst(z, jetzt)) throw FALSCHER_CODE();
  let secret: string;
  try {
    secret = decryptSecret(z.totp_secret, requireMasterKey());
  } catch {
    // The instance key changed without re-encrypting: nobody can pass, an admin has to reset.
    throw FALSCHER_CODE();
  }
  const letzter = z.totp_last_step === null ? null : Number(z.totp_last_step);
  const schritt = pruefeTotp(code.trim(), secret, jetzt.getTime(), letzter);
  if (schritt !== null) {
    // Atomic: two requests with the same code — only one sets the step.
    const gesetzt = await pool.query(
      `UPDATE app.user_account
          SET totp_last_step = $2, failed_logins = 0, last_failed_at = NULL
        WHERE id = $1 AND (totp_last_step IS NULL OR totp_last_step < $2)`,
      [z.id, schritt]
    );
    if ((gesetzt.rowCount ?? 0) > 0) return;
  }
  // Counts like a wrong password — and starts over after the lock time has passed.
  await pool.query(
    `UPDATE app.user_account
        SET failed_logins = CASE WHEN last_failed_at < $2 THEN 1 ELSE failed_logins + 1 END,
            last_failed_at = $3
      WHERE id = $1`,
    [z.id, new Date(jetzt.getTime() - SPERRZEIT_MINUTEN * 60_000), jetzt]
  );
  throw FALSCHER_CODE();
}

/** Finish setting up: the first valid code switches the factor on. */
export async function totpBestaetigen(
  login: string,
  code: string,
  jetzt: Date = new Date()
): Promise<void> {
  const z = await lade(login);
  if (z.totp_set_at) {
    throw new AppError(409, 'CONFLICT', 'A second factor is already set up').withMessageKey(
      'serverErrors.authKonten.totpAlreadySet'
    );
  }
  await pruefen(z, code, jetzt, false);
  await pool.query(
    'UPDATE app.user_account SET totp_set_at = $2, updated_at = NOW() WHERE id = $1',
    [z.id, jetzt]
  );
}

/** The second step of the sign-in: passes or throws `INVALID_TOTP`. */
export async function totpPruefen(
  login: string,
  code: string,
  jetzt: Date = new Date()
): Promise<void> {
  await pruefen(await lade(login), code, jetzt, true);
}

/** Remove your own factor — only with a current code: a session left open must not be enough. */
export async function totpEntfernen(
  login: string,
  code: string,
  jetzt: Date = new Date()
): Promise<void> {
  const z = await lade(login);
  await pruefen(z, code, jetzt, true);
  await totpLoeschen(z.id);
}

async function totpLoeschen(accountId: number): Promise<void> {
  await pool.query(
    `UPDATE app.user_account
        SET totp_secret = NULL, totp_set_at = NULL, totp_last_step = NULL, updated_at = NOW()
      WHERE id = $1`,
    [accountId]
  );
}

/**
 * Clear the factor without a code — the admin's way for a lost phone (`routes/admin/konten.ts`).
 * The person signs in with the password alone afterwards and sets up a new one themselves.
 */
export async function totpZuruecksetzen(accountId: number): Promise<Konto> {
  const r = await pool.query<KontoZeile>(
    `UPDATE app.user_account
        SET totp_secret = NULL, totp_set_at = NULL, totp_last_step = NULL, updated_at = NOW()
      WHERE id = $1 RETURNING ${KONTO_SPALTEN}`,
    [accountId]
  );
  if (!r.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Account not found');
  return alsKonto(r.rows[0]);
}
