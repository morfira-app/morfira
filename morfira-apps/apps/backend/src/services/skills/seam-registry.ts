import type { PoolClient } from 'pg';
import type { ZodTypeAny } from 'zod';

/**
 * Skill seam registry (Agentic Low Code, level A / ADR 0032). The skill mechanism is **itself a
 * seam**, not a second special path: every `provides[].seam` type is registered here with (1) a
 * Zod `schema` that validates the `content` strictly, and (2) an `apply`/`remove` pair that creates
 * or removes the artifact via the **existing** manifest tables — within the transaction
 * driven by the installer (which is why it takes the caller's `db` handle, no BEGIN/COMMIT of its own).
 * That keeps installation transactional and free of a parallel apply mechanism.
 *
 * A new seam type is thus a registry entry, not a core special case. Code levels (WASM,
 * out-of-process) of level C dock on **additively** as further seams, without changing this core.
 */

export type SkillSeamDb = Pick<PoolClient, 'query'>;

export interface SkillSeamContext {
  /** Skill key (for audit/diagnosis + `created_by='skill:<key>'` provenance). */
  skillKey: string;
  /** DB id of the skill (for FK-bound artifacts such as `skill_wasm_fn`). */
  skillId: number;
  username: string;
}

export interface SkillSeamHandler<C = unknown> {
  /** Zod schema that validates `provides[].content` for this seam. */
  schema: ZodTypeAny;
  /** Applies the artifact in the caller's transaction; returns an artifact reference (for audit). */
  apply: (db: SkillSeamDb, content: C, ctx: SkillSeamContext) => Promise<string>;
  /** Removes the artifact created by `apply` (idempotent). */
  remove: (db: SkillSeamDb, content: C, ctx: SkillSeamContext) => Promise<void>;
  /**
   * Optional **strict** check of all contents of this seam in a manifest (in their order) —
   * for rules that can tighten with the product or go beyond a single entry (count,
   * duplicate identifiers). Runs where content comes in new or goes live (create, update,
   * activate, roll back, check by the assistant), **not** on removal: a skill whose
   * content no longer passes a later rule stays removable (ADR 0449). `schema` therefore stays
   * lenient enough that content that was once accepted passes it again and again.
   */
  pruefen?: (contents: C[]) => SkillSeamBefund[];
}

/** A finding of the strict check — `index` counts in the list that `pruefen` received. */
export interface SkillSeamBefund {
  index: number;
  message: string;
  /** Details for the UI (e.g. locations in a connector template). */
  details?: unknown;
}

const registry = new Map<string, SkillSeamHandler>();

export function registerSkillSeam<C>(seam: string, handler: SkillSeamHandler<C>): void {
  registry.set(seam, handler as SkillSeamHandler);
}

export function getSkillSeam(seam: string): SkillSeamHandler | undefined {
  return registry.get(seam);
}

export function listSkillSeams(): string[] {
  return [...registry.keys()].sort();
}
