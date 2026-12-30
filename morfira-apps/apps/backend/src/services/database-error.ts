import type { SchrittFehlerInfo } from './schritt-fehler-sicht.js';

/**
 * Errors of Postgres itself, as a person may read them (ADR 0641). The text of the database names
 * constraints, types and statements — a diagnosis for whoever builds the app, noise for whoever uses
 * it. It therefore travels like the message of a remote system (ADR 0440): next to the sentence and
 * for admins only.
 *
 * Without dependencies, like `schritt-fehler-sicht.ts`.
 */

/** SQLSTATE: five characters, at least one digit — `EPIPE` of a dropped connection is none. */
const SQLSTATE = /^(?=.*\d)[0-9A-Z]{5}$/;

/** The SQLSTATE of an error of Postgres, otherwise `null`. */
export function sqlState(err: unknown): string | null {
  const code = (err as { code?: unknown } | null)?.code;
  return err instanceof Error && typeof code === 'string' && SQLSTATE.test(code) ? code : null;
}

/**
 * A value the column cannot take — text instead of a number, an impossible date, too long, too large.
 * Mostly the entry of the person, so the sentence sends them there and not to the admin.
 */
const VALUE_STATES = new Set(['22P02', '22007', '22008', '22003', '22001']);

/**
 * The parts of an error of Postgres: `database_value` for a value that does not fit, otherwise
 * `database`. `undefined` for every other error.
 */
export function databaseErrorParts(err: unknown): SchrittFehlerInfo | undefined {
  const state = sqlState(err);
  if (!state) return undefined;
  return {
    art: VALUE_STATES.has(state) ? 'database_value' : 'database',
    teile: { state },
    gegenstelle: (err as Error).message,
  };
}

/**
 * Puts the parts on the error itself — it stays the same object with message, code and stack, so that
 * whoever asks for the SQLSTATE further out still finds it. An error with parts of its own keeps them.
 */
export function withDatabaseParts(err: unknown): unknown {
  const info = databaseErrorParts(err);
  if (info && (err as { info?: unknown }).info === undefined) Object.assign(err as Error, { info });
  return err;
}
