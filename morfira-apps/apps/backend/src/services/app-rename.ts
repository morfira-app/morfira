import type { PoolClient } from 'pg';
import pg from 'pg';
import { appDbSchemaNameSchema, newAppSlugSchema } from '@morfira/zod-schemas';

import { ddlPool, forgetAppSchema } from '../db/pool.js';
import { appRoleName, appRolePassword, appRolesEnabled, closeAppPools } from '../db/app-pools.js';
import { AppError, nameVergeben } from '../middleware/error-handler.js';
import { audit } from './audit-service.js';
import { isSchemaNameFree } from './app-schema.js';
import { compileStylesheet } from './stylesheet-compile.js';
import {
  blockedUsages,
  scanCollectionUsages,
  writeUsages,
  type CollectionUsage,
  type UsageObjectType,
} from './records/collection-usages.js';
import { followSlugRename, type AnchorFollow } from './knowledge/anchor-follow.js';
import { rewritePaths } from './app-pfade.js';

/**
 * Rename an app — URL shortcode, database schema or both (ADR 0269). Both were fixed after
 * creation (ADR 0210, E2); now renaming carries along, in **one** transaction, what bears the name:
 *
 * | Name | What moves along |
 * |---|---|
 * | Schema | `ALTER SCHEMA … RENAME` (tables, views, triggers, foreign keys hang on the OID), the row, grants of other apps (`ziel_schema`), qualified references and SQL in all apps (`scanCollectionUsages` with target kind schema), the roles `<schema>__lesen/__schreiben` including password and search path |
 * | Shortcode | the row, fixed paths `/<shortcode>/…` in configurations of all apps, compiled stylesheets (`[data-app-scope="<shortcode>"]`) |
 *
 * Both end up in `app.application_rename` (migration 196): via an old shortcode the interface
 * redirects, MCP resolves it, and the seed scripts find their bundle app again.
 *
 * As when renaming a table (ADR 0235), **replace, then prove** applies: SQL that cannot be
 * provably rewritten prevents the rename and is named. `dryRun` returns the plan.
 */

const { escapeIdentifier } = pg;
type Db = Pick<PoolClient, 'query'>;

export interface AppRenameInput {
  slug?: string | undefined;
  dbSchema?: string | undefined;
  dryRun?: boolean | undefined;
}

export interface AppRenamePlan {
  slug: { from: string; to: string } | null;
  dbSchema: { from: string; to: string } | null;
  /** Locations that move along (schema references, SQL, fixed paths). */
  usages: CollectionUsage[];
  /** Locations at which renaming fails (SQL that cannot be proven). */
  blocked: CollectionUsage[];
  /** Stylesheets of the app that are recompiled (shortcode). */
  stylesheets: number;
  /** Notes in Core that hang on the app and move along (ADR 0349). */
  knowledge?: AnchorFollow;
}

interface Write {
  sql: string;
  params: unknown[];
}

// Fixed paths to the app (`/<shortcode>/…`) — the same rule as for the import under a different shortcode.
export { rewritePaths };

/**
 * Where configurations carry a fixed path to the app (`navigate` targets, links). Paths with
 * `${app.APP_SLUG}` follow by themselves anyway. The search covers all apps — a link can point over
 * from another app.
 */
async function scanPaths(
  db: Db,
  from: string,
  to: string
): Promise<{ usages: CollectionUsage[]; writes: Write[] }> {
  const usages: CollectionUsage[] = [];
  const writes: Write[] = [];
  const needle = `/${from}`;
  const sources: Array<{
    objectType: UsageObjectType;
    table: string;
    columns: string[];
    name: string;
    appId: string;
  }> = [
    {
      objectType: 'element',
      table: 'app.application_page_element',
      columns: ['config', 'data_source'],
      name: 'COALESCE(t.ref_name, t.element_type)',
      appId: 't.app_id',
    },
    {
      objectType: 'action',
      table: 'app.application_action',
      columns: ['config'],
      name: 't.name',
      appId: 't.app_id',
    },
    {
      objectType: 'report',
      table: 'app.application_report',
      columns: ['config'],
      name: 't.name',
      appId: 't.app_id',
    },
    {
      objectType: 'fragment',
      table: 'app.application_fragment',
      columns: ['config'],
      name: 't.name',
      appId: 't.app_id',
    },
    {
      objectType: 'template',
      table: 'app.application_page_element_template',
      columns: ['template'],
      name: 't.name',
      appId: 't.app_id',
    },
    {
      objectType: 'workflow',
      table: 'app.workflow',
      columns: ['config'],
      name: 't.name',
      appId: 'NULL::int',
    },
  ];
  for (const s of sources) {
    const mentions = s.columns
      .map((c) => `position($1 in COALESCE(${c}, 'null'::jsonb)::text) > 0`)
      .join(' OR ');
    const rows = await db.query<Record<string, unknown>>(
      `SELECT t.id, ${s.appId} AS app_id, ${s.name} AS name, ${s.columns.join(', ')},
              (SELECT a.name FROM app.application a WHERE a.id = ${s.appId}) AS app_name
         FROM ${s.table} t WHERE ${mentions} ORDER BY t.id`,
      [needle]
    );
    for (const r of rows.rows) {
      let hits = 0;
      const next = s.columns.map((c) => {
        const res = rewritePaths(r[c], from, to);
        hits += res.hits;
        return res.value;
      });
      if (hits === 0) continue;
      usages.push({
        objectType: s.objectType,
        objectId: Number(r.id),
        name: String(r.name),
        appId: r.app_id === null ? null : Number(r.app_id),
        ...(r.app_name ? { appName: String(r.app_name) } : {}),
        findings: Array.from({ length: hits }, () => ({ path: 'path', kind: 'rewritten' })),
      });
      writes.push({
        sql: `UPDATE ${s.table} SET ${s.columns.map((c, i) => `${c} = $${i + 2}`).join(', ')} WHERE id = $1`,
        params: [r.id, ...next.map((v) => (v == null ? null : JSON.stringify(v)))],
      });
    }
  }
  return { usages, writes };
}

/** Merge locations of the same object into one (schema reference and fixed path in the same element). */
function mergeUsages(usages: CollectionUsage[]): CollectionUsage[] {
  const byKey = new Map<string, CollectionUsage>();
  for (const u of usages) {
    const key = `${u.objectType}:${u.objectId}`;
    const seen = byKey.get(key);
    if (seen) byKey.set(key, { ...seen, findings: [...seen.findings, ...u.findings] });
    else byKey.set(key, u);
  }
  return [...byKey.values()];
}

function invalid(message: string): AppError {
  return new AppError(400, 'VALIDATION_ERROR', message);
}

export async function renameApp(
  appId: number,
  input: AppRenameInput,
  opts: { username: string }
): Promise<AppRenamePlan> {
  const plan = await renameAppInDb(appId, input, opts);
  if (!plan.slug) return plan;
  // The shortcode is in every anchor of a note on this app (`app:<shortcode>/…`, ADR 0349) — follow
  // along after locking, advisory. The schema does not appear in any anchor.
  const knowledge = await followSlugRename(
    plan.slug.from,
    plan.slug.to,
    input.dryRun ? { dryRun: true } : {}
  );
  return { ...plan, knowledge };
}

async function renameAppInDb(
  appId: number,
  input: AppRenameInput,
  opts: { username: string }
): Promise<AppRenamePlan> {
  const client = await ddlPool.connect();
  let plan: AppRenamePlan;
  let schemaWrites: Parameters<typeof writeUsages>[1] | null = null;
  try {
    await client.query('BEGIN');
    const row = (
      await client.query<{ slug: string; db_schema: string }>(
        'SELECT slug, db_schema FROM app.application WHERE id = $1 FOR UPDATE',
        [appId]
      )
    ).rows[0];
    if (!row) throw new AppError(404, 'NOT_FOUND', 'Application not found');

    const slugTo = input.slug !== undefined && input.slug !== row.slug ? input.slug : null;
    const schemaTo =
      input.dbSchema !== undefined && input.dbSchema !== row.db_schema ? input.dbSchema : null;
    if (slugTo === null && schemaTo === null) throw invalid('nothing to rename');

    if (slugTo !== null) {
      const parsed = newAppSlugSchema.safeParse(slugTo);
      if (!parsed.success) throw invalid(parsed.error.issues[0]?.message ?? 'invalid slug');
      const taken = await client.query('SELECT 1 FROM app.application WHERE slug = $1', [slugTo]);
      if ((taken.rowCount ?? 0) > 0) {
        throw nameVergeben(`An app with the slug '${slugTo}' already exists`, slugTo);
      }
    }
    if (schemaTo !== null) {
      const parsed = appDbSchemaNameSchema.safeParse(schemaTo);
      if (!parsed.success) throw invalid(parsed.error.issues[0]?.message ?? 'invalid schema');
      if (!(await isSchemaNameFree(client, schemaTo))) {
        throw nameVergeben(`The database schema '${schemaTo}' is already taken`, schemaTo);
      }
    }

    const usages: CollectionUsage[] = [];
    const scan =
      schemaTo !== null
        ? await scanCollectionUsages(client, {
            kind: 'schema',
            appId,
            from: row.db_schema,
            to: schemaTo,
          })
        : null;
    if (scan) {
      usages.push(...scan.usages);
      schemaWrites = scan;
    }
    // For the plan; writing happens with a second pass after the schema locations — the same
    // element can carry both, and the second write must not overwrite the first.
    const paths = slugTo !== null ? await scanPaths(client, row.slug, slugTo) : null;
    if (paths) usages.push(...paths.usages);
    const sheets =
      slugTo !== null
        ? (
            await client.query<{ id: number; source: string }>(
              'SELECT id, source FROM app.application_stylesheet WHERE app_id = $1',
              [appId]
            )
          ).rows
        : [];

    plan = {
      slug: slugTo !== null ? { from: row.slug, to: slugTo } : null,
      dbSchema: schemaTo !== null ? { from: row.db_schema, to: schemaTo } : null,
      usages: mergeUsages(usages),
      blocked: blockedUsages(mergeUsages(usages)),
      stylesheets: sheets.length,
    };
    if (input.dryRun) {
      await client.query('ROLLBACK');
      return plan;
    }
    if (plan.blocked.length > 0) {
      throw new AppError(
        409,
        'CONFLICT',
        `The schema is used in SQL that cannot be rewritten safely: ${plan.blocked
          .map((u) => u.name)
          .join(', ')} — adjust it first`,
        { blocked: plan.blocked }
      );
    }

    if (schemaTo !== null) {
      const from = row.db_schema;
      // Close open connections of the old roles before they no longer exist.
      await closeAppPools(from);
      await client.query(
        `ALTER SCHEMA ${escapeIdentifier(from)} RENAME TO ${escapeIdentifier(schemaTo)}`
      );
      await client.query('UPDATE app.application SET db_schema = $2 WHERE id = $1', [
        appId,
        schemaTo,
      ]);
      // Grants of other apps on this schema: the rights hang on the OID, only the row carries
      // the name.
      await client.query(
        'UPDATE app.application_schema_grant SET ziel_schema = $2 WHERE ziel_schema = $1',
        [from, schemaTo]
      );
      if (schemaWrites) await writeUsages(client, schemaWrites);
      // Role names and passwords derive from the schema name, the search path names it: old
      // roles out, new ones in (together with this app's grants, which the function reads from the row).
      if (appRolesEnabled()) {
        await client.query('SELECT app.app_rollen_entfernen($1)', [from]);
        await client.query('SELECT app.app_rollen_anlegen($1, $2, $3)', [
          schemaTo,
          appRolePassword(appRoleName(schemaTo, 'lesen')),
          appRolePassword(appRoleName(schemaTo, 'schreiben')),
        ]);
      }
      await client.query(
        `INSERT INTO app.application_rename (app_id, kind, old_name, new_name, renamed_by)
         VALUES ($1, 'db_schema', $2, $3, $4)`,
        [appId, from, schemaTo, opts.username]
      );
    }

    if (slugTo !== null) {
      await client.query('UPDATE app.application SET slug = $2 WHERE id = $1', [appId, slugTo]);
      const current = await scanPaths(client, row.slug, slugTo);
      for (const w of current.writes) await client.query(w.sql, w.params);
      // The scope is embedded in the compiled CSS — translate anew.
      for (const sheet of sheets) {
        const { compiled, sourceHash } = compileStylesheet(sheet.source, slugTo);
        await client.query(
          `UPDATE app.application_stylesheet SET compiled = $2, source_hash = $3 WHERE id = $1`,
          [sheet.id, compiled, sourceHash]
        );
      }
      await client.query(
        `INSERT INTO app.application_rename (app_id, kind, old_name, new_name, renamed_by)
         VALUES ($1, 'slug', $2, $3, $4)`,
        [appId, row.slug, slugTo, opts.username]
      );
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }

  if (plan.dbSchema) {
    forgetAppSchema(appId);
    await closeAppPools(plan.dbSchema.from);
  }
  await audit({
    appId,
    username: opts.username,
    action: 'rename',
    objectType: 'application',
    objectId: String(appId),
    before: {
      ...(plan.slug ? { slug: plan.slug.from } : {}),
      ...(plan.dbSchema ? { dbSchema: plan.dbSchema.from } : {}),
    },
    after: {
      ...(plan.slug ? { slug: plan.slug.to } : {}),
      ...(plan.dbSchema ? { dbSchema: plan.dbSchema.to } : {}),
      rewritten: plan.usages.map((u) => ({
        objectType: u.objectType,
        objectId: u.objectId,
        name: u.name,
      })),
    },
  });
  return plan;
}
