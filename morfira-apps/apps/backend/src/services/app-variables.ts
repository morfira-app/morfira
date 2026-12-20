import type { ContextTree } from '@morfira/types';
import { pool } from '../db/pool.js';
import { ALL_ROWS, runWithRowScope } from '../db/row-scope.js';
import { logger } from '../logger.js';
import { kalendertag } from './records/datums-ausdruecke.js';
import { columnIdent, requireCollectionTable } from './records/collection-table.js';
import { AI_USAGE_TIMEZONE_KEY, validTimezone } from './ai/ai-usage.js';

/**
 * App variables (persistent `app` scope). Loads the admin-maintained constants of an app and
 * merges them into the `app` scope of the ContextTree so that they resolve as `${app.KEY}` in SQL
 * data sources and text tokens. Reserved: `APP_ID`/`APP_NAME`/`APP_SLUG` are never overwritten.
 */

const RESERVED_KEYS = new Set(['APP_ID', 'APP_NAME', 'APP_SLUG']);

/**
 * Variables **and** shortcuts of an app in one query — and, if a user is named, their
 * app roles in the app (ADR 0329, `${user.APP_ROLES}`). A second query would be easier to
 * read, but it would shift every sequence that a test for `pool.query` prescribes — and all three
 * belong to the context of an app. For the same reason the variables table comes first (`RIGHT JOIN`):
 * it is the subject of the query, and that is how the tests recognize it.
 */
async function loadAppScope(appId: number, username?: string): Promise<AppScope> {
  if (!appId || isNaN(appId)) return { vars: {}, slug: null, roles: [] };
  const result = await pool.query<{
    slug?: string | null;
    key: string | null;
    value: string | null;
    app_roles?: string[] | null;
    persons?: unknown;
    zeitzone?: string | null;
  }>(
    `SELECT a.slug, v.key, v.value, a.meta->'persons' AS persons,
            (SELECT s.value FROM app.instance_setting s WHERE s.key = $3) AS zeitzone,
            ARRAY(SELECT r.name FROM app.app_role r
                    JOIN app.app_role_member m ON m.role_id = r.id
                   WHERE r.app_id = a.id AND m.kind = 'person' AND m.principal = $2::text
                   ORDER BY r.name) AS app_roles
       FROM app.application_variable v
      RIGHT JOIN app.application a ON v.app_id = a.id
      WHERE a.id = $1`,
    [appId, username ?? null, AI_USAGE_TIMEZONE_KEY]
  );
  const vars: Record<string, string> = {};
  let slug: string | null = null;
  let roles: string[] = [];
  let persons: PersonsSetting | undefined;
  let zeitzone: string | undefined;
  for (const row of result.rows) {
    if (typeof row.slug === 'string' && row.slug !== '') slug = row.slug;
    if (Array.isArray(row.app_roles)) roles = row.app_roles;
    if (isPersonsSetting(row.persons)) persons = row.persons;
    if (typeof row.zeitzone === 'string') zeitzone = row.zeitzone;
    // Without variables the join returns exactly one row with `key = null`.
    if (row.key && !RESERVED_KEYS.has(row.key)) vars[row.key] = row.value ?? '';
  }
  return {
    vars,
    slug,
    roles,
    ...(persons ? { persons } : {}),
    ...(zeitzone ? { zeitzone } : {}),
  };
}

/** Which table of the app holds the people and in which field their login is stored (ADR 0393). */
export interface PersonsSetting {
  collection: string;
  loginField: string;
}

interface AppScope {
  vars: Record<string, string>;
  slug: string | null;
  roles: string[];
  persons?: PersonsSetting;
  zeitzone?: string;
}

function isPersonsSetting(v: unknown): v is PersonsSetting {
  const o = v as Partial<PersonsSetting> | null;
  return (
    typeof o === 'object' &&
    o !== null &&
    typeof o.collection === 'string' &&
    o.collection !== '' &&
    typeof o.loginField === 'string' &&
    o.loginField !== ''
  );
}

/**
 * The record of the signed-in person in the app's people table (`${user.RECORD}`, ADR 0393).
 *
 * In the architecture office the assistant built an invisible KPI tile for “Entered by = me” with
 * `WHERE benutzer = ${user.USERNAME}`; a tile shows only numbers, so it read “You book as
 * 0”. Now the app says once which table holds its people, and every page knows “me”.
 *
 * The comparison is case-insensitive. If two rows match, “me” is not unambiguous — then
 * `RECORD` stays empty instead of silently taking the first one.
 */
async function personRecord(
  appId: number,
  persons: PersonsSetting,
  username: string
): Promise<string | undefined> {
  const t = await requireCollectionTable(pool, appId, persons.collection);
  if (!t.schema.fields.some((f) => f.name === persons.loginField)) return undefined;
  // Finding out who someone is reads the whole people table, even if it has a row rule itself
  // (ADR 0625, B4) — otherwise “me” would depend on “me”. Only the key leaves this function.
  const res = await runWithRowScope(ALL_ROWS, () =>
    pool.query<{ record_key: string }>(
      `SELECT record_key FROM ${t.ident}
        WHERE lower(trim(${columnIdent(persons.loginField)}::text)) = lower(trim($1)) LIMIT 2`,
      [username]
    )
  );
  return res.rows.length === 1 ? String(res.rows[0]!.record_key) : undefined;
}

/** The person's row in the app's people table (`${user.RECORD}`) — for the row rules (ADR 0625). */
export async function eigeneZeile(appId: number, username: string): Promise<string | undefined> {
  const res = await pool.query<{ persons: unknown }>(
    "SELECT meta->'persons' AS persons FROM app.application WHERE id = $1",
    [appId]
  );
  const persons = res.rows[0]?.persons;
  if (!isPersonsSetting(persons)) return undefined;
  return personRecord(appId, persons, username).catch((err: unknown) => {
    logger.warn({ err, appId }, 'person record could not be resolved');
    return undefined;
  });
}

/** Loads the app's variables as a flat key→value map. Returns `{}` on a missing/empty app. */
export async function loadAppVariables(appId: number): Promise<Record<string, string>> {
  return (await loadAppScope(appId)).vars;
}

/**
 * Enriches the `app` scope of a context with the app's persisted variables and its slug
 * (`${app.APP_SLUG}` — jump targets thus carry the slug of the app they run in). Reserved system
 * keys (`APP_ID`/`APP_NAME`/`APP_SLUG`) are never overwritten by a variable. Call once after
 * building the context, before resolving data sources/tokens. Failure-tolerant — a load error must
 * never break the render.
 *
 * Plus the user's app roles in this app as `${user.APP_ROLES}` (ADR 0329): here, because
 * every runtime path completes the context of an app through this function — the page load
 * hands it to the browser, where `role_is` reads them.
 */
export async function applyAppVariables(context: ContextTree, appId: number): Promise<void> {
  try {
    const username = context.user?.USERNAME || undefined;
    const { vars, slug, roles, persons, zeitzone } = await loadAppScope(appId, username);
    for (const [key, value] of Object.entries(vars)) {
      if (!RESERVED_KEYS.has(key)) context.app[key] = value;
    }
    if (slug) context.app.APP_SLUG = slug;
    // In the preview (ADR 0334) `buildContextTree` has already entered the role being viewed.
    if (context.user && !context.user.ANSICHT_ALS) context.user.APP_ROLES = roles;
    // “Today” is the calendar day of the instance, not the UTC day: between midnight and 1 a.m.
    // (summer: 2 a.m.) `${sys.TODAY}` was still yesterday in Berlin (ADR 0393, like ADR 0390).
    if (context.sys) context.sys.TODAY = kalendertag(new Date(), validTimezone(zeitzone));
    // In the preview as a person (ADR 0629) `${user.RECORD}` is that person's row.
    const ansichtPerson =
      typeof context.user?.ANSICHT_PERSON === 'string' ? context.user.ANSICHT_PERSON : undefined;
    const fuer = context.user?.ANSICHT_ALS ? ansichtPerson : username;
    if (persons && fuer && context.user) {
      try {
        const record = await personRecord(appId, persons, fuer);
        if (record !== undefined) context.user.RECORD = record;
      } catch (err) {
        logger.warn({ err, appId, persons }, 'person record could not be resolved');
      }
    }
  } catch (err) {
    logger.warn({ err, appId }, 'app variables could not be loaded');
  }
}
