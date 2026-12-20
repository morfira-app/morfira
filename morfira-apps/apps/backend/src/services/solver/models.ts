import { createHash } from 'node:crypto';

import {
  checkSolverModel,
  solverModelStructureSchema,
  type CreateSolverModelInput,
  type SolverModelIssue,
  type SolverModelStructure,
  type UpdateSolverModelInput,
} from '@morfira/zod-schemas';

import { pool } from '../../db/pool.js';
import { AppError } from '../../middleware/error-handler.js';

/**
 * Stored optimization models (`application_solver_model`, migration 139, ADR 0147) — the data
 * behind the later `solve` step.
 *
 * The structure lies in the database as a **frozen artifact**, not as JSON in the step.
 * Rationale in the migration; in short: a language model fills in the values, it does not write the
 * model. The service is thus the place where a structure becomes a checkable artifact
 * — Zod shape, cross-references (`checkSolverModel`) and hash in one operation.
 */

export interface SolverModelRow {
  id: number;
  app_id: number;
  name: string;
  label: string;
  description: string | null;
  structure: SolverModelStructure;
  structure_hash: string;
  engine_default: string;
  time_budget_ms: number;
  seed: number;
  value_example: unknown;
  is_active: boolean;
  updated_at: string;
  updated_by: string | null;
}

/** View without the structure — for lists (a structure can be large). */
export type SolverModelSummary = Omit<SolverModelRow, 'structure' | 'value_example'>;

/**
 * Canonical serialization: keys recursively sorted.
 *
 * Without it the hash would depend on the key order of `JSON.stringify` — two
 * *identical* models would get different hashes as soon as the editor writes fields in a different order.
 * A hash that moves for the same structure proves nothing.
 */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      out[key] = canonical((value as Record<string, unknown>)[key]);
    }
    return out;
  }
  return value;
}

export function hashStructure(structure: SolverModelStructure): string {
  return createHash('sha256')
    .update(JSON.stringify(canonical(structure)), 'utf8')
    .digest('hex');
}

/**
 * Checks a structure completely: first the shape (Zod), then the references (`checkSolverModel`).
 *
 * The order is not a matter of taste — the reference check presupposes a shape-valid structure.
 * Both kinds of findings come back as **one** list, because the builder does not
 * distinguish them: for them both are "row 12 is wrong".
 */
export function validateStructure(raw: unknown): {
  ok: boolean;
  issues: SolverModelIssue[];
  structure?: SolverModelStructure;
} {
  const parsed = solverModelStructureSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      issues: parsed.error.issues.map((i) => ({
        path: i.path.join('.') || '(root)',
        code: 'invalid_shape' as const,
        message: i.message,
      })),
    };
  }
  const check = checkSolverModel(parsed.data);
  return check.ok
    ? { ok: true, issues: [], structure: parsed.data }
    : { ok: false, issues: check.issues };
}

/** Throws with the findings as `details` — the UI shows them at the location. */
function assertValidStructure(raw: unknown): SolverModelStructure {
  const result = validateStructure(raw);
  if (!result.ok || !result.structure) {
    throw new AppError(400, 'VALIDATION_ERROR', 'solver model structure is invalid', {
      issues: result.issues,
    });
  }
  return result.structure;
}

export async function listSolverModels(appId: number): Promise<SolverModelSummary[]> {
  const res = await pool.query<SolverModelSummary>(
    `SELECT id, app_id, name, label, description, structure_hash, engine_default, time_budget_ms,
            seed, is_active, updated_at, updated_by
       FROM app.application_solver_model
      WHERE app_id = $1
      ORDER BY label`,
    [appId]
  );
  return res.rows;
}

export async function getSolverModel(appId: number, name: string): Promise<SolverModelRow | null> {
  const res = await pool.query<SolverModelRow>(
    `SELECT id, app_id, name, label, description, structure, structure_hash, engine_default,
            time_budget_ms, seed, value_example, is_active, updated_at, updated_by
       FROM app.application_solver_model
      WHERE app_id = $1 AND name = $2`,
    [appId, name]
  );
  return res.rows[0] ?? null;
}

export async function upsertSolverModel(
  appId: number,
  input: CreateSolverModelInput,
  username: string
): Promise<SolverModelRow> {
  const structure = assertValidStructure(input.structure);
  const res = await pool.query<SolverModelRow>(
    `INSERT INTO app.application_solver_model
       (app_id, name, label, description, structure, structure_hash, engine_default,
        time_budget_ms, seed, value_example, is_active, created_by, updated_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $12)
     ON CONFLICT (app_id, name) DO UPDATE
       SET label = EXCLUDED.label,
           description = EXCLUDED.description,
           structure = EXCLUDED.structure,
           structure_hash = EXCLUDED.structure_hash,
           engine_default = EXCLUDED.engine_default,
           time_budget_ms = EXCLUDED.time_budget_ms,
           seed = EXCLUDED.seed,
           value_example = EXCLUDED.value_example,
           is_active = EXCLUDED.is_active,
           updated_at = NOW(),
           updated_by = EXCLUDED.updated_by
     RETURNING id, app_id, name, label, description, structure, structure_hash, engine_default,
               time_budget_ms, seed, value_example, is_active, updated_at, updated_by`,
    [
      appId,
      input.name,
      input.label,
      input.description ?? null,
      JSON.stringify(structure),
      hashStructure(structure),
      input.engineDefault,
      input.timeBudgetMs,
      input.seed,
      input.valueExample === undefined ? null : JSON.stringify(input.valueExample),
      input.isActive,
      username,
    ]
  );
  return res.rows[0]!;
}

/**
 * Partial change. `name` is deliberately missing from `UpdateSolverModelInput`: steps reference it, a
 * rename would be a silent break of all references — the same rule as for the `typeKey` of a macro.
 */
export async function updateSolverModel(
  appId: number,
  name: string,
  input: UpdateSolverModelInput,
  username: string
): Promise<SolverModelRow> {
  const current = await getSolverModel(appId, name);
  if (!current) throw new AppError(404, 'NOT_FOUND', `solver model '${name}' not found`);

  const structure =
    input.structure === undefined ? current.structure : assertValidStructure(input.structure);

  const res = await pool.query<SolverModelRow>(
    `UPDATE app.application_solver_model
        SET label = $3, description = $4, structure = $5, structure_hash = $6,
            engine_default = $7, time_budget_ms = $8, seed = $9, value_example = $10,
            is_active = $11, updated_at = NOW(), updated_by = $12
      WHERE app_id = $1 AND name = $2
     RETURNING id, app_id, name, label, description, structure, structure_hash, engine_default,
               time_budget_ms, seed, value_example, is_active, updated_at, updated_by`,
    [
      appId,
      name,
      input.label ?? current.label,
      input.description === undefined ? current.description : input.description,
      JSON.stringify(structure),
      hashStructure(structure),
      input.engineDefault ?? current.engine_default,
      input.timeBudgetMs ?? current.time_budget_ms,
      input.seed ?? current.seed,
      input.valueExample === undefined
        ? current.value_example === null
          ? null
          : JSON.stringify(current.value_example)
        : JSON.stringify(input.valueExample),
      input.isActive ?? current.is_active,
      username,
    ]
  );
  return res.rows[0]!;
}

export async function deleteSolverModel(appId: number, name: string): Promise<boolean> {
  const res = await pool.query(
    'DELETE FROM app.application_solver_model WHERE app_id = $1 AND name = $2',
    [appId, name]
  );
  return (res.rowCount ?? 0) > 0;
}
