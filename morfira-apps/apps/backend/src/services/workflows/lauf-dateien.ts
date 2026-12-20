import type { PoolClient } from 'pg';
import { isTaskFileRef, type TaskFileRef } from '@morfira/builder-shared';
import { pool } from '../../db/pool.js';
import { AppError } from '../../middleware/error-handler.js';

/**
 * The run storage: files of a waiting run are in the
 * stored state as a **reference**, not as content.
 *
 * Until now, a file envelope `{ base64, mimeType, filename }` sat in full at every wait point
 * in `resume_state` — an 8 MB PDF as JSON text in a row that every
 * approval list reads. Now the file moves into `workflow_run_file` when pausing and the
 * variable carries `{ fileRef, filename, mimeType, size }`. On resume it becomes an
 * envelope again: all steps that read files (`send_email`, `save_resource`, `parse_file`, OCR …)
 * see the same shape, unchanged. What a human uploads to a task lands here as well.
 *
 * The bytes live in the database (bytea), with a foreign key to the run: they disappear with
 * it (retention `workflow_runs`) and travel with every backup — a workflow has no app, and
 * a storage location without a cleanup path would be a creeping leak.
 */

/** Largest file of the run storage (like upload and `save_resource`). */
export const RUN_FILE_MAX_BYTES = 10 * 1024 * 1024;

interface Huelle {
  base64: string;
  mimeType?: unknown;
  filename?: unknown;
  fileRef?: unknown;
}

function istHuelle(v: unknown): v is Huelle {
  return (
    !!v &&
    typeof v === 'object' &&
    !Array.isArray(v) &&
    typeof (v as Record<string, unknown>)['base64'] === 'string' &&
    (typeof (v as Record<string, unknown>)['mimeType'] === 'string' ||
      'filename' in (v as Record<string, unknown>))
  );
}

async function ablegen(
  db: Pick<PoolClient, 'query'>,
  runId: number,
  bytes: Buffer,
  meta: { filename: string | null; mimeType: string | null; source: 'run' | 'upload'; by: string }
): Promise<TaskFileRef> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO app.workflow_run_file (run_id, filename, mime_type, size, bytes, source, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [runId, meta.filename, meta.mimeType, bytes.length, bytes, meta.source, meta.by]
  );
  return {
    fileRef: rows[0]!.id,
    filename: meta.filename,
    mimeType: meta.mimeType,
    size: bytes.length,
  };
}

/**
 * Replaces every file envelope in the variables with a reference to the run storage (deep, in
 * a copy). Called before a wait point is saved.
 */
export async function dateienAuslagern(
  runId: number,
  vars: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const gehe = async (v: unknown): Promise<unknown> => {
    if (Array.isArray(v)) return Promise.all(v.map(gehe));
    if (istHuelle(v)) {
      // A file that has been read in still carries its reference: do not store it a second time.
      const ref = v.fileRef;
      if (typeof ref === 'string') {
        return {
          fileRef: ref,
          filename: typeof v.filename === 'string' ? v.filename : null,
          mimeType: typeof v.mimeType === 'string' ? v.mimeType : null,
          size: Buffer.byteLength(v.base64, 'base64'),
        } satisfies TaskFileRef;
      }
      const bytes = Buffer.from(v.base64, 'base64');
      return ablegen(pool, runId, bytes, {
        filename: typeof v.filename === 'string' ? v.filename : null,
        mimeType: typeof v.mimeType === 'string' ? v.mimeType : null,
        source: 'run',
        by: 'system',
      });
    }
    if (v && typeof v === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v)) out[k] = await gehe(x);
      return out;
    }
    return v;
  };
  return (await gehe(vars)) as Record<string, unknown>;
}

/**
 * Turns every reference to a file of **this** run back into an envelope (deep, in a
 * copy). A reference that does not belong to the run stays as it is — it is never resolved from
 * a foreign run.
 */
export async function dateienEinlesen(
  runId: number,
  vars: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const refs = new Set<string>();
  const sammle = (v: unknown) => {
    if (Array.isArray(v)) v.forEach(sammle);
    else if (isTaskFileRef(v)) refs.add(v.fileRef);
    else if (v && typeof v === 'object') Object.values(v).forEach(sammle);
  };
  sammle(vars);
  if (refs.size === 0) return vars;

  const { rows } = await pool.query<{
    id: string;
    filename: string | null;
    mime_type: string | null;
    bytes: Buffer;
  }>(
    `SELECT id::text AS id, filename, mime_type, bytes FROM app.workflow_run_file
      WHERE run_id = $1 AND id::text = ANY($2::text[])`,
    [runId, [...refs]]
  );
  const byId = new Map(rows.map((r) => [r.id, r]));
  const gehe = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(gehe);
    if (isTaskFileRef(v)) {
      const f = byId.get(v.fileRef);
      if (!f) return v;
      return {
        base64: Buffer.from(f.bytes).toString('base64'),
        mimeType: f.mime_type ?? 'application/octet-stream',
        filename: f.filename ?? 'datei',
        fileRef: v.fileRef,
      };
    }
    if (v && typeof v === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v)) out[k] = gehe(x);
      return out;
    }
    return v;
  };
  return gehe(vars) as Record<string, unknown>;
}

/** Put an uploaded file into the run storage. */
export async function laufDateiHochladen(
  runId: number,
  bytes: Buffer,
  meta: { filename: string | null; mimeType: string | null; by: string }
): Promise<TaskFileRef> {
  if (bytes.length === 0) throw new AppError(400, 'BAD_REQUEST', 'Empty file');
  if (bytes.length > RUN_FILE_MAX_BYTES) {
    throw new AppError(413, 'BAD_REQUEST', 'File too large');
  }
  return ablegen(pool, runId, bytes, { ...meta, source: 'upload' });
}

/** Which of these references belong to this run's storage? */
export async function laufDateienBekannt(runId: number, refs: string[]): Promise<Set<string>> {
  if (refs.length === 0) return new Set();
  const { rows } = await pool.query<{ id: string }>(
    `SELECT id::text AS id FROM app.workflow_run_file WHERE run_id = $1 AND id::text = ANY($2::text[])`,
    [runId, refs]
  );
  return new Set(rows.map((r) => r.id));
}

/** A file of the run storage for download. */
export async function laufDateiLesen(
  runId: number,
  fileId: string
): Promise<{ filename: string | null; mimeType: string | null; bytes: Buffer } | null> {
  const { rows } = await pool.query<{
    filename: string | null;
    mime_type: string | null;
    bytes: Buffer;
  }>(
    `SELECT filename, mime_type, bytes FROM app.workflow_run_file WHERE run_id = $1 AND id::text = $2`,
    [runId, fileId]
  );
  const r = rows[0];
  return r ? { filename: r.filename, mimeType: r.mime_type, bytes: Buffer.from(r.bytes) } : null;
}
