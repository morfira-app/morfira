import { createHash } from 'node:crypto';

import { pool } from '../db/pool.js';
import { AppError } from '../middleware/error-handler.js';
import { runJsTransform, type JsRunResult } from './skills/sandbox/js-runner.js';

/**
 * Stored calculation rules (`application_js_function`, migration 111, ADR 0068) — the data
 * behind the `js_transform` step.
 *
 * The code lives as a **frozen artifact** in the database, not as a string in the step.
 * Rationale in the migration; in short: an LLM generates the rule **once**, a human checks
 * it via the test run, after that the step executes only what has been approved.
 */

export interface JsFunctionRow {
  id: number;
  app_id: number;
  name: string;
  description: string | null;
  code: string;
  code_hash: string;
  input_example: unknown;
  timeout_ms: number;
  is_active: boolean;
  updated_at: string;
  updated_by: string | null;
}

/** Public view without the code — for lists (the code can be large). */
export type JsFunctionSummary = Omit<JsFunctionRow, 'code'>;

export interface JsFunctionInput {
  name: string;
  description?: string | null;
  code: string;
  inputExample?: unknown;
  timeoutMs?: number;
  isActive?: boolean;
}

/** Upper limit for the source text — a calculation rule is not a program. */
const MAX_CODE_BYTES = 64 * 1024;
const MIN_TIMEOUT_MS = 50;
const MAX_TIMEOUT_MS = 10_000;

export function hashCode(code: string): string {
  return createHash('sha256').update(code, 'utf8').digest('hex');
}

/**
 * Checks what can be checked **without execution**. Deliberately no security check: the
 * security lies solely in the sandbox (ADR 0068). A pattern check for “dangerous”
 * constructs would be exactly the blocklist on which audit finding S-01 failed — it creates
 * a feeling of protection without offering any.
 */
function assertValidCode(code: string): void {
  if (Buffer.byteLength(code, 'utf8') > MAX_CODE_BYTES) {
    throw new AppError(400, 'VALIDATION_ERROR', `code exceeds ${MAX_CODE_BYTES} bytes`);
  }
  if (!/function\s+transform\s*\(/.test(code)) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'code must define a function named transform(input)'
    );
  }
}

function normaliseTimeout(ms: number | undefined): number {
  if (ms === undefined) return 1000;
  if (!Number.isInteger(ms) || ms < MIN_TIMEOUT_MS || ms > MAX_TIMEOUT_MS) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      `timeoutMs must be an integer between ${MIN_TIMEOUT_MS} and ${MAX_TIMEOUT_MS}`
    );
  }
  return ms;
}

export async function listJsFunctions(appId: number): Promise<JsFunctionSummary[]> {
  const res = await pool.query<JsFunctionSummary>(
    `SELECT id, app_id, name, description, code_hash, input_example, timeout_ms, is_active,
            updated_at, updated_by
       FROM app.application_js_function
      WHERE app_id = $1
      ORDER BY name`,
    [appId]
  );
  return res.rows;
}

export async function getJsFunction(appId: number, name: string): Promise<JsFunctionRow | null> {
  const res = await pool.query<JsFunctionRow>(
    `SELECT id, app_id, name, description, code, code_hash, input_example, timeout_ms, is_active,
            updated_at, updated_by
       FROM app.application_js_function
      WHERE app_id = $1 AND name = $2`,
    [appId, name]
  );
  return res.rows[0] ?? null;
}

export async function upsertJsFunction(
  appId: number,
  input: JsFunctionInput,
  username: string
): Promise<JsFunctionRow> {
  assertValidCode(input.code);
  const timeoutMs = normaliseTimeout(input.timeoutMs);
  const res = await pool.query<JsFunctionRow>(
    `INSERT INTO app.application_js_function
       (app_id, name, description, code, code_hash, input_example, timeout_ms, is_active,
        created_by, updated_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9)
     ON CONFLICT (app_id, name) DO UPDATE
       SET description = EXCLUDED.description,
           code = EXCLUDED.code,
           code_hash = EXCLUDED.code_hash,
           input_example = EXCLUDED.input_example,
           timeout_ms = EXCLUDED.timeout_ms,
           is_active = EXCLUDED.is_active,
           updated_at = NOW(),
           updated_by = EXCLUDED.updated_by
     RETURNING id, app_id, name, description, code, code_hash, input_example, timeout_ms,
               is_active, updated_at, updated_by`,
    [
      appId,
      input.name,
      input.description ?? null,
      input.code,
      hashCode(input.code),
      input.inputExample === undefined ? null : JSON.stringify(input.inputExample),
      timeoutMs,
      input.isActive ?? true,
      username,
    ]
  );
  return res.rows[0]!;
}

export async function deleteJsFunction(appId: number, name: string): Promise<boolean> {
  const res = await pool.query(
    'DELETE FROM app.application_js_function WHERE app_id = $1 AND name = $2',
    [appId, name]
  );
  return (res.rowCount ?? 0) > 0;
}

/**
 * Executes a stored function. Returns the hash along, so that the caller (step as well as
 * test run) can log **which** version computed.
 */
export async function runJsFunction(
  appId: number,
  name: string,
  input: unknown
): Promise<JsRunResult & { codeHash: string }> {
  const fn = await getJsFunction(appId, name);
  if (!fn) {
    throw new AppError(404, 'NOT_FOUND', `js function '${name}' not found in this app`);
  }
  if (!fn.is_active) {
    // Deactivating is the quick latch when a rule turns out to be wrong —
    // without deleting it and thereby losing traceability.
    throw new AppError(400, 'VALIDATION_ERROR', `js function '${name}' is inactive`);
  }
  const result = await runJsTransform(fn.code, input, { timeoutMs: fn.timeout_ms });
  return { ...result, codeHash: fn.code_hash };
}
