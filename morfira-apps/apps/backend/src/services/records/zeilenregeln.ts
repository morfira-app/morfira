import type { PoolClient } from 'pg';
import { rowAccessActive, type CollectionSchemaInput } from '@morfira/zod-schemas';

import { config } from '../../config.js';
import { pool } from '../../db/pool.js';
import { refreshProtectedSchemas } from '../../db/row-scope.js';
import { logger } from '../../logger.js';
import { AppError } from '../../middleware/error-handler.js';
import { collectionRowAccess, type CollectionMetaRaw } from './collection-meta.js';
import { RecordValidationError } from './record-schema.js';

/**
 * Row access in the structure service (ADR 0625): the schema row says who sees which rows; the
 * database enforces it with the policies that `app.collection_sync_zeilen` (migration 328) writes
 * from that row. Here: whether rules can work on this installation at all, whether a rule is
 * sound, and writing it.
 */

type Db = Pick<PoolClient, 'query'>;

/** Write the row rules of a table from its schema row (and the search table's after it). */
export async function syncZeilen(
  db: Db,
  appId: number,
  dbSchema: string,
  collection: string
): Promise<void> {
  await db.query('SELECT app.collection_sync_zeilen($1, $2, $3)', [appId, dbSchema, collection]);
}

/** Take the rules off a table before its structure changes; `syncZeilen` writes them anew. */
export async function dropZeilen(db: Db, dbSchema: string, collection: string): Promise<void> {
  await db.query('SELECT app.collection_drop_zeilen($1, $2)', [dbSchema, collection]);
}

/** The search table follows the protected tables of a schema (after a rename or a drop). */
export async function syncSucheZeilen(db: Db, dbSchema: string): Promise<void> {
  await db.query('SELECT app.collection_sync_suche_zeilen($1)', [dbSchema]);
}

/** The tables of an app that carry a row rule (ADR 0625). */
export async function tabellenMitZeilenregel(appId: number): Promise<Set<string>> {
  const res = await pool.query<{ collection: string }>(
    `SELECT collection FROM app.application_record_schema WHERE app_id = $1 AND meta ? 'rowAccess'`,
    [appId]
  );
  return new Set(res.rows.map((r) => r.collection));
}

/** After a structure change: which schemas hold protected tables — for the connection layer. */
export async function zeilenregelnNeuLesen(): Promise<void> {
  // After the COMMIT: an error here must not report a change as failed that happened. A stale list
  // only costs availability — a table it misses shows nothing, never everything.
  await refreshProtectedSchemas(pool).catch((err: unknown) =>
    logger.error({ err }, 'Could not read which schemas hold row rules')
  );
}

function loginOf(url: string | undefined): string | null {
  if (!url) return null;
  try {
    return decodeURIComponent(new URL(url).username) || null;
  } catch {
    return null;
  }
}

/**
 * Why row rules would not work here — or `null`. Two conditions (spike V1, V4):
 *
 * - The runtime must be subject to them: neither superuser nor owner of the tables (an installation
 *   from before the separate roles runs everything as the superuser; rules would be a pretence).
 * - The backup must not be: `pg_dump` aborts on the first table with a rule unless its login has
 *   `BYPASSRLS` (`scripts/db/rollen.sql`, pulled up by `scripts/upgrade.sh`).
 */
export async function zeilenregelnHindernis(): Promise<string | null> {
  const rt = await pool.query<{ login: string; umgeht: boolean; eigentuemer: boolean }>(
    `SELECT current_user AS login, (r.rolsuper OR r.rolbypassrls) AS umgeht,
            pg_has_role(current_user, (SELECT nspowner FROM pg_namespace WHERE nspname = 'app'), 'USAGE')
              AS eigentuemer
       FROM pg_roles r WHERE r.rolname = current_user`
  );
  const laufzeit = rt.rows[0];
  if (!laufzeit || laufzeit.umgeht || laufzeit.eigentuemer) {
    return (
      `The backend connects as '${laufzeit?.login ?? '?'}', which is not subject to row rules — ` +
      'switch the installation to separate database roles first (scripts/db-rollen-umstellen.sh)'
    );
  }
  const sicherung = loginOf(config.backupDatabaseUrl) ?? laufzeit.login;
  const b = await pool.query<{ darf: boolean }>(
    'SELECT (rolsuper OR rolbypassrls) AS darf FROM pg_roles WHERE rolname = $1',
    [sicherung]
  );
  if (!b.rows[0]?.darf) {
    return (
      `The backup login '${sicherung}' would stop at the first table with a row rule — it needs ` +
      'BYPASSRLS (run scripts/upgrade.sh, which grants it)'
    );
  }
  return null;
}

/** The tables of an app whose rows inherit their visibility from `collection` (ADR 0628). */
export async function erbenVon(db: Db, appId: number, collection: string): Promise<string[]> {
  const res = await db.query<{ collection: string }>(
    `SELECT s.collection
       FROM app.application_record_schema s, jsonb_array_elements(s.fields) f
      WHERE s.app_id = $1 AND s.collection <> $2
        AND f->>'name' = s.meta->'rowAccess'->'see'->'inherit'->>'field'
        AND f->'reference'->>'collection' = $2
      ORDER BY s.collection`,
    [appId, collection]
  );
  return res.rows.map((r) => r.collection);
}

/** Refuses while other tables inherit the rows of `collection` — their rule would open (ADR 0628). */
export async function assertNichtGeerbt(
  db: Db,
  appId: number,
  collection: string,
  was: string
): Promise<void> {
  const erben = await erbenVon(db, appId, collection);
  if (erben.length === 0) return;
  throw new AppError(
    409,
    'CONFLICT',
    `${was}: the rows of ${erben.map((e) => `'${e}'`).join(', ')} inherit their visibility from '${collection}' — change their row rule first`
  );
}

/**
 * Is the row rule of a schema sound? (ADR 0625, 0628)
 *
 * - The fields that name a person (`see.own`, `change.own`) exist and can name one: a reference to
 *   the app's people table (`meta.persons`, compared with `${user.RECORD}`) or a text field (the
 *   login).
 * - The field a row inherits through (`see.inherit`) is a reference to another table of the same
 *   app that has a rule of its own — otherwise “visible when the other row is” would mean “visible
 *   to everyone” — and following the inheritance never comes back to this table.
 * - A table whose rows others inherit keeps a rule.
 *
 * A new or changed rule also needs an installation on which it works. Throws, otherwise nothing.
 */
export async function assertZeilenregel(
  db: Db,
  appId: number,
  collection: string,
  schema: CollectionSchemaInput,
  before: CollectionSchemaInput | null
): Promise<void> {
  const regel = schema.rowAccess;
  if (!rowAccessActive(regel)) {
    if (rowAccessActive(before?.rowAccess)) {
      await assertNichtGeerbt(db, appId, collection, 'rowAccess cannot be removed');
    }
    return;
  }
  const fehler = (msg: string, field = '') =>
    new RecordValidationError([msg], [{ field, code: 'row_access', message: msg }]);

  let personen: string | null | undefined;
  const personenTabelle = async (): Promise<string | null> => {
    if (personen !== undefined) return personen;
    const p = await db.query<{ persons: { collection?: unknown } | null }>(
      "SELECT meta->'persons' AS persons FROM app.application WHERE id = $1",
      [appId]
    );
    const c = p.rows[0]?.persons?.collection;
    personen = typeof c === 'string' && c !== '' ? c : null;
    return personen;
  };
  for (const feldName of [regel.see.own?.field, regel.change?.own?.field]) {
    if (feldName === undefined) continue;
    const feld = schema.fields.find((f) => f.name === feldName);
    if (!feld) {
      throw fehler(
        `rowAccess: the field '${feldName}' names the person of a row — remove the row rule before the field`,
        feldName
      );
    }
    if (feld.type === 'reference') {
      const p = await personenTabelle();
      if (!p) {
        throw fehler(
          `rowAccess: '${feldName}' is a reference, but the app names no people table — set it first (meta.persons), or use a text field with the login`,
          feldName
        );
      }
      if (feld.reference?.collection !== p) {
        throw fehler(
          `rowAccess: '${feldName}' must point at the people table '${p}' of the app`,
          feldName
        );
      }
    } else if (feld.type !== 'text') {
      throw fehler(
        `rowAccess: '${feldName}' must be a reference to the people table or a text field with the login`,
        feldName
      );
    }
  }

  const erbeFeld = regel.see.inherit?.field;
  if (erbeFeld !== undefined) {
    const feld = schema.fields.find((f) => f.name === erbeFeld);
    if (!feld) {
      throw fehler(
        `rowAccess: the field '${erbeFeld}' carries the visibility of a row — remove the row rule before the field`,
        erbeFeld
      );
    }
    const ziel = feld.type === 'reference' ? feld.reference?.collection : undefined;
    const fremdeApp = (feld.reference as { app?: unknown } | undefined)?.app;
    if (!ziel || (fremdeApp !== undefined && fremdeApp !== null && fremdeApp !== '')) {
      throw fehler(
        `rowAccess: '${erbeFeld}' must be a reference to another table of this app to inherit from`,
        erbeFeld
      );
    }
    // Follow the inheritance: every step needs a rule, and it must not come back here.
    let schritt: string = ziel;
    const gesehen = new Set<string>([collection]);
    for (let tiefe = 0; tiefe < 20; tiefe++) {
      if (gesehen.has(schritt)) {
        throw fehler(
          `rowAccess: inheriting through '${erbeFeld}' leads back to '${schritt}' — a row cannot inherit from itself`,
          erbeFeld
        );
      }
      gesehen.add(schritt);
      const zeile = await db.query<{ fields: unknown; meta: CollectionMetaRaw }>(
        'SELECT fields, meta FROM app.application_record_schema WHERE app_id = $1 AND collection = $2',
        [appId, schritt]
      );
      const zielRegel = collectionRowAccess(zeile.rows[0]?.meta);
      if (!zielRegel) {
        throw fehler(
          schritt === ziel
            ? `rowAccess: '${ziel}' has no row rule — a row can only inherit from a table that has one`
            : `rowAccess: '${schritt}' (inherited through '${ziel}') has no row rule`,
          erbeFeld
        );
      }
      const weiter = zielRegel.see.inherit?.field;
      if (!weiter) break;
      const felder = Array.isArray(zeile.rows[0]?.fields)
        ? (zeile.rows[0]!.fields as Array<{ name?: string; reference?: { collection?: string } }>)
        : [];
      const naechste = felder.find((f) => f.name === weiter)?.reference?.collection;
      if (!naechste) break;
      schritt = naechste;
    }
  }

  const unveraendert = JSON.stringify(before?.rowAccess ?? null) === JSON.stringify(regel);
  if (unveraendert) return;
  const hindernis = await zeilenregelnHindernis();
  if (hindernis) throw new AppError(409, 'CONFLICT', hindernis);
}
