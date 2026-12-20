import { OPTIK_GENERATION_AKTUELL } from '@morfira/builder-shared';
import { deriveDbSchemaName, type CreateApplicationInput } from '@morfira/zod-schemas';
import { pool } from '../db/pool.js';
import { nameVergeben } from '../middleware/error-handler.js';
import { grantOwnerRole } from '../middleware/rbac.js';
import { ensureAppSchema, isSchemaNameFree, uniqueDbSchemaName } from './app-schema.js';
import { audit } from './audit-service.js';

/**
 * Create an app — **one** path for the administration (`POST /api/admin/apps`) and the build assistant
 * (`create_app`, finding D1). Two copies would mean two versions of schema creation, owner role and
 * log, and exactly the parts that make an app usable in the first place would drift first.
 *
 * Database schema (ADR 0210): an expressly chosen name must be free — silently taking another
 * one would mean overriding the choice; a derived one gets `_2` on collision.
 */
export async function createApplication(
  input: CreateApplicationInput,
  actor: { username: string; runId?: number | null }
): Promise<Record<string, unknown>> {
  const { slug, name, meta, isPublic, dbSchema } = input;
  let schemaName: string;
  if (dbSchema) {
    if (!(await isSchemaNameFree(pool, dbSchema))) {
      throw nameVergeben(`The database schema "${dbSchema}" already exists`, dbSchema);
    }
    schemaName = dbSchema;
  } else {
    schemaName = await uniqueDbSchemaName(pool, deriveDbSchemaName(slug));
  }

  let created: Record<string, unknown>;
  try {
    const result = await pool.query(
      'INSERT INTO app.application (slug, name, meta, is_public, db_schema) VALUES ($1, $2, $3, $4, $5) RETURNING id, slug, name, meta, is_active, is_public, db_schema, created_at',
      [slug, name, JSON.stringify(metaMitOptik(meta)), isPublic ?? false, schemaName]
    );
    created = result.rows[0] as Record<string, unknown>;
  } catch (err) {
    if ((err as { code?: string }).code === '23505') {
      throw nameVergeben(`An app with slug "${slug}" already exists`, slug);
    }
    throw err;
  }
  // The row is written; the schema creates the owner role. If that fails, the
  // creation takes the row back — an app without its schema should not exist.
  try {
    await ensureAppSchema(schemaName);
  } catch (err) {
    await pool.query('DELETE FROM app.application WHERE id = $1', [created['id']]);
    throw err;
  }
  await grantOwnerRole(created['id'] as number, actor.username);
  await audit({
    appId: created['id'] as number,
    username: actor.username,
    ...(actor.runId != null ? { runId: actor.runId } : {}),
    action: 'create',
    objectType: 'application',
    objectId: slug,
    after: { name, dbSchema: schemaName },
  });
  return created;
}

/**
 * A **newly created** app gets the highest look generation (ADR 0474, decision E2):
 * it has no page yet that could change, so the current defaults apply to it.
 * An expressly passed generation stays. Imports and templates do **not** go through here
 * (`importApp`) — they carry what their bundle says, and without a statement they stay at 1.
 */
export function metaMitOptik(
  meta: CreateApplicationInput['meta']
): NonNullable<CreateApplicationInput['meta']> {
  if (meta?.theme?.generation !== undefined) return meta;
  return { ...meta, theme: { ...meta?.theme, generation: OPTIK_GENERATION_AKTUELL } };
}
