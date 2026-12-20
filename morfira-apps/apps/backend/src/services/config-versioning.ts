import type { PoolClient } from 'pg';
import { pool } from '../db/pool.js';

/**
 * Uniform config versioning (G4): the snapshot convention of
 * `application_page_version` as a shared helper for all further versionable
 * config objects (actions, reports, workflows). A full-PUT save writes a `<parent>_version`
 * snapshot via `writeVersionSnapshot` **in the same transaction** (hence it takes the caller's
 * `db` handle); restore semantics identical to pages.
 * Versions never travel in the export bundle.
 */

export const TARGETS = {
  action: { table: 'app.application_action_version', fk: 'action_id' },
  report: { table: 'app.application_report_version', fk: 'report_id' },
  workflow: { table: 'app.workflow_version', fk: 'workflow_id' },
  // Variables snapshot: "parent" is the app itself (app_id); the snapshot holds the
  // entire variable set ({ variables: [...] }) instead of a single object config.
  variables: { table: 'app.application_variable_version', fk: 'app_id' },
  // Skill snapshot per activation/update (Agentic Low Code, stage A); the snapshot holds the
  // complete manifest ({ manifest, version }).
  skill: { table: 'app.skill_version', fk: 'skill_id' },
  // Stylesheet snapshot per save (ADR 0095): holds source, checksum and release state.
  stylesheet: { table: 'app.application_stylesheet_version', fk: 'stylesheet_id' },
} as const;

export type VersionedObjectType = keyof typeof TARGETS;

type Db = Pick<PoolClient, 'query'>;

/** Write the next snapshot for an object — call inside the caller's save transaction. */
export async function writeVersionSnapshot(
  db: Db,
  type: VersionedObjectType,
  objectId: number,
  snapshot: Record<string, unknown>,
  createdBy: string,
  comment?: string
): Promise<number> {
  const target = TARGETS[type];
  const next = await db.query(
    `SELECT COALESCE(MAX(version), 0) + 1 AS n FROM ${target.table} WHERE ${target.fk} = $1`,
    [objectId]
  );
  const version = (next.rows[0]?.['n'] as number | undefined) ?? 1;
  await db.query(
    `INSERT INTO ${target.table} (${target.fk}, version, snapshot, created_by, comment)
     VALUES ($1, $2, $3, $4, $5)`,
    [objectId, version, JSON.stringify(snapshot), createdBy, comment ?? null]
  );
  return version;
}

export interface VersionListEntry {
  id: number;
  version: number;
  created_by: string;
  created_at: Date;
  comment: string | null;
}

export async function listVersions(
  type: VersionedObjectType,
  objectId: number
): Promise<VersionListEntry[]> {
  const target = TARGETS[type];
  const result = await pool.query(
    `SELECT id, version, created_by, created_at, comment FROM ${target.table}
     WHERE ${target.fk} = $1 ORDER BY version DESC LIMIT 50`,
    [objectId]
  );
  return result.rows as VersionListEntry[];
}

export async function getVersion(
  type: VersionedObjectType,
  objectId: number,
  version: number
): Promise<(VersionListEntry & { snapshot: Record<string, unknown> }) | undefined> {
  const target = TARGETS[type];
  const result = await pool.query(
    `SELECT id, version, snapshot, created_by, created_at, comment FROM ${target.table}
     WHERE ${target.fk} = $1 AND version = $2`,
    [objectId, version]
  );
  return result.rows[0] as (VersionListEntry & { snapshot: Record<string, unknown> }) | undefined;
}
