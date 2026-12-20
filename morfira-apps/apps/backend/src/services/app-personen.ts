/**
 * The persons of an app (demo finding A10, ADR 0393): which table keeps them and in which field the
 * login is. From this `applyAppVariables` sets `${user.RECORD}` — "me" in every default and every
 * filter, without an invisible element with `WHERE benutzer = ${user.USERNAME}`.
 *
 * It is checked when setting, not only when reading: a mapping to a table that does not exist
 * would leave `RECORD` silently empty, and every "my …" list would show nothing.
 */
import { pool } from '../db/pool.js';
import { AppError } from '../middleware/error-handler.js';
import { resolveCollectionTable } from './records/collection-table.js';
import type { PersonsSetting } from './app-variables.js';

/** The login is text — no number, no selection, no reference. */
const LOGIN_TYPEN = new Set(['text']);

/** Checks a mapping against the app's tables; throws 400 with the location. */
export async function pruefePersonen(appId: number, persons: PersonsSetting): Promise<void> {
  const t = await resolveCollectionTable(pool, appId, persons.collection);
  if (!t || t.appId !== appId) {
    throw new AppError(
      400,
      'BAD_REQUEST',
      `persons.collection: this app has no table '${persons.collection}'`
    );
  }
  const feld = t.schema.fields.find((f) => f.name === persons.loginField);
  if (!feld) {
    const textfelder = t.schema.fields.filter((f) => LOGIN_TYPEN.has(f.type)).map((f) => f.name);
    throw new AppError(
      400,
      'BAD_REQUEST',
      `persons.loginField: '${persons.collection}' has no field '${persons.loginField}'` +
        (textfelder.length > 0 ? ` — text fields: ${textfelder.join(', ')}` : '')
    );
  }
  if (!LOGIN_TYPEN.has(feld.type)) {
    throw new AppError(
      400,
      'BAD_REQUEST',
      `persons.loginField: '${persons.loginField}' is a ${feld.type} field — the login is text`
    );
  }
}

/** Sets or removes (`null`) the mapping; returns the previous one. */
export async function setzePersonen(
  appId: number,
  persons: PersonsSetting | null
): Promise<PersonsSetting | null> {
  if (persons) await pruefePersonen(appId, persons);
  const res = await pool.query<{ vorher: PersonsSetting | null }>(
    `UPDATE app.application a
        SET meta = CASE WHEN $2::jsonb IS NULL THEN COALESCE(a.meta, '{}'::jsonb) - 'persons'
                        ELSE jsonb_set(COALESCE(a.meta, '{}'::jsonb), '{persons}', $2::jsonb) END
       FROM (SELECT meta->'persons' AS vorher FROM app.application WHERE id = $1) alt
      WHERE a.id = $1
      RETURNING alt.vorher`,
    [appId, persons ? JSON.stringify(persons) : null]
  );
  if (res.rows.length === 0) throw new AppError(404, 'NOT_FOUND', 'App not found');
  return res.rows[0]!.vorher ?? null;
}
