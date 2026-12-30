import type { AppBundle } from '@morfira/zod-schemas';
import { pool } from '../db/pool.js';
import { AppError } from '../middleware/error-handler.js';
import {
  bundleSchemas,
  exportApp,
  replaceAppFromBundle,
  type BuendelHerkunft,
} from './app-transfer.js';
import type { ImportDeactivation } from './import-vertrauen.js';
import type { ErhaltBericht } from './stand-erhalten.js';
import { RecordValidationError } from './records/record-schema.js';

/**
 * The origin of a version lives **in the snapshot** (`_herkunft`), not in a new column: no
 * migration needed, and it travels with the row. Without it a version is own (backup,
 * checkpoint, factory-state capture — all from `exportApp`).
 */
const HERKUNFT_FELD = '_herkunft';

/**
 * Versions from `from-bundle` **before** the final round (ADR 0444 § 11) carry no marker — but
 * always exactly this description, which the path set fixedly. They count as foreign: better to
 * treat a delivery too strictly than to import a foreign bundle together with its confirmations.
 */
export const FREMD_BESCHREIBUNG_ALT =
  'Aus einem eingespielten Bündel — noch nicht angewandt (Restore folgt separat).';

export function herkunftVon(snapshot: unknown, description: string | null): BuendelHerkunft {
  const h = (snapshot as Record<string, unknown> | null)?.[HERKUNFT_FELD];
  if (h === 'fremd' || h === 'werk') return h;
  return description === FREMD_BESCHREIBUNG_ALT ? 'fremd' : 'eigen';
}
import { applyCollectionSchemas, SchemaLossError } from './records/ddl.js';

/**
 * App-wide versioning (table `application_version`, migration 057). Unlike the
 * object-level `config-versioning.ts` (a single action/report/workflow config), an
 * entry here holds a snapshot of the **entire** app state — the export bundle (`exportApp`) — with
 * a short text (`title`) and a long text (`description`). Restore sets the app configuration back via
 * `replaceAppFromBundle` to this state; app payload data (records) and the history itself
 * are kept. Snapshots are saved manually by the admin (no auto-snapshot per save).
 */

export interface AppVersionListEntry {
  id: number;
  version: number;
  title: string;
  description: string | null;
  created_by: string;
  created_at: Date;
}

/**
 * Persist a **given** app bundle as a new version (newest gets the highest number). Lets callers
 * checkpoint a captured *earlier* state without re-exporting the current one — used by the KI-Builder
 * to snapshot the pre-build state for the diff/revert (N4, ADR 0041).
 */
export async function createAppVersionFromSnapshot(
  appId: number,
  snapshot: AppBundle,
  title: string,
  description: string | null,
  createdBy: string,
  /** Where the state comes from — `fremd`/`werk` only for imported bundles (`from-bundle`). */
  herkunft: BuendelHerkunft = 'eigen'
): Promise<AppVersionListEntry> {
  const gespeichert = herkunft === 'eigen' ? snapshot : { ...snapshot, [HERKUNFT_FELD]: herkunft };
  const next = await pool.query(
    'SELECT COALESCE(MAX(version), 0) + 1 AS n FROM app.application_version WHERE app_id = $1',
    [appId]
  );
  const version = (next.rows[0]?.['n'] as number | undefined) ?? 1;
  const result = await pool.query(
    `INSERT INTO app.application_version (app_id, version, title, description, snapshot, created_by)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING id, version, title, description, created_by, created_at`,
    [appId, version, title, description, JSON.stringify(gespeichert), createdBy]
  );
  return result.rows[0] as AppVersionListEntry;
}

/** Snapshot the entire current app state as a new version (newest gets the highest number). */
export async function createAppVersion(
  appId: number,
  title: string,
  description: string | null,
  createdBy: string
): Promise<AppVersionListEntry> {
  // Reuses the export bundle as the snapshot unit; throws 404 if the app does not exist.
  const snapshot = await exportApp(appId);
  return createAppVersionFromSnapshot(appId, snapshot, title, description, createdBy);
}

/** List an app's saved versions (newest first), without the heavy snapshot payload. */
export async function listAppVersions(appId: number): Promise<AppVersionListEntry[]> {
  const result = await pool.query(
    `SELECT id, version, title, description, created_by, created_at
     FROM app.application_version WHERE app_id = $1 ORDER BY version DESC LIMIT 100`,
    [appId]
  );
  return result.rows as AppVersionListEntry[];
}

/**
 * Why a version cannot come back, readable (ADR 0642). The return adapts the tables to the version, and
 * today's data can be against it: a field that was required then is empty now, a value then unique occurs
 * twice, a row rule reads a field the version lacks. That was a 500 without a reason. A loss to confirm
 * already has its own answer and passes through. Protected rows get a sentence of their own: the general
 * one promises “once the retention period has ended”, which never happens for an append-only table, and
 * does not say which table is meant.
 */
function rueckkehrAblehnung(err: unknown): unknown {
  if (!(err instanceof RecordValidationError) || err instanceof SchemaLossError) return err;
  const table = err.collection ?? '';
  const schutz = err.issues.find((i) => i.code === 'protected_rows');
  if (schutz) {
    return new AppError(
      409,
      'RECORD_PROTECTED',
      `This version would change protected records of table '${table}': ${err.message}`,
      {
        reason: 'protected_rows',
        collection: table,
        ...(schutz.field ? { field: schutz.field } : {}),
      }
    ).withMessageKey('serverErrors.versions.protectedRows', { table, n: schutz.bound ?? '' });
  }
  return new AppError(
    409,
    'CONFLICT',
    `This version does not fit the data of table '${table}': ${err.message}`,
    { reason: 'version_mismatch', collection: table, record: { issues: err.issues } }
  ).withMessageKey('serverErrors.versions.doesNotFit', { table });
}

/**
 * Restore the app's configuration to a saved version. Optionally snapshots the **current** state
 * first (as a safety version titled `keepTitle`) so a restore is never one-way; the localized title
 * comes from the caller (UI), mirroring the i18n boundary. Returns the restored version number.
 */
export async function restoreAppVersion(
  appId: number,
  versionId: number,
  username: string,
  keepTitle?: string,
  confirmLoss = false
): Promise<{
  restoredFrom: number;
  safetyVersion?: number;
  /** Connected accounts (ADR 0442): which ones the restore kept and which it ended. */
  oauthKeptConnected: string[];
  oauthEnded: string[];
  /** What arrived switched off when a foreign version was restored (as with an import). */
  deactivated: ImportDeactivation[];
  /** What the restore kept — and which stylesheet grants it ended (ADR 0458). */
  erhalten: ErhaltBericht;
  herkunft: BuendelHerkunft;
}> {
  const row = await pool.query<{
    version: number;
    snapshot: AppBundle;
    description: string | null;
  }>(
    'SELECT version, snapshot, description FROM app.application_version WHERE app_id = $1 AND id = $2',
    [appId, versionId]
  );
  const found = row.rows[0];
  if (!found) throw new AppError(404, 'NOT_FOUND', 'Version not found');

  // If the return costs values (ADR 0212) or does not fit today's data, that is settled before the
  // backup version — otherwise a rejection would leave a backup without a return behind. Also with
  // `confirmLoss`: a confirmed loss can still meet a protected row (ADR 0642).
  try {
    await applyCollectionSchemas(appId, bundleSchemas(found.snapshot), {
      measureOnly: true,
      protection: 'replace',
      haltloseRegeln: 'drop',
      confirmLoss,
    });
  } catch (err) {
    throw rueckkehrAblehnung(err);
  }

  let safetyVersion: number | undefined;
  if (keepTitle?.trim()) {
    const safety = await createAppVersion(appId, keepTitle.trim(), null, username);
    safetyVersion = safety.version;
  }

  // A foreign version comes back under the rules of an import (final round R1) — decided
  // by its origin, not by cleaning up when it was stored (which older versions did not have).
  const herkunft = herkunftVon(found.snapshot, found.description);
  const verbindungen = await replaceAppFromBundle(appId, found.snapshot, username, {
    confirmLoss,
    herkunft,
  });
  return {
    restoredFrom: found.version,
    ...(safetyVersion !== undefined ? { safetyVersion } : {}),
    ...verbindungen,
    herkunft,
  };
}
