import { resolveStructuredTokenValue, resolveTokens } from '@morfira/token-resolver';
import { actionStepSchema, type StepTypeParam } from '@morfira/zod-schemas';
import { pool } from '../../db/pool.js';
import { assertStepWithinGrants } from '../skills/capabilities.js';
import { applyResultKey, getStepHandler, registerStep } from './registry.js';
import type { MacroStep } from './step-types.js';
import type { StepContext, StepResult } from './types.js';

/**
 * Runtime macro step (G7 v2). The one generic `macro` step expands an
 * `action_step_type_manifest` at runtime: the token-resolved `params` are set as
 * run variables (`${vars.<key>}`), then the manifest's body core steps run linearly
 * on the **same** transaction/context (`ctx`). Codeless — no eval, no branching/recursion
 * (the manifest schema forbids macro/condition/switch in the body). A new step type is thus
 * data (manifest), not engine code — target state of the G7 seam for step types.
 */

interface MacroManifest {
  typeKey: string;
  params: StepTypeParam[];
  body: unknown[];
  createdBy: string;
}

// Process cache of the active manifests + skill grants; invalidated after CRUD via clearMacroCache().
let cache: Map<string, MacroManifest> | null = null;
let grantsCache: Map<string, Set<string>> | null = null;

export function clearMacroCache(): void {
  cache = null;
  grantsCache = null;
}

async function loadManifests(): Promise<Map<string, MacroManifest>> {
  if (cache) return cache;
  const res = await pool.query<{
    type_key: string;
    params: StepTypeParam[];
    body: unknown[];
    created_by: string;
  }>(
    'SELECT type_key, params, body, created_by FROM app.action_step_type_manifest WHERE is_active = true'
  );
  const map = new Map<string, MacroManifest>();
  for (const r of res.rows) {
    map.set(r.type_key, {
      typeKey: r.type_key,
      params: r.params ?? [],
      body: r.body ?? [],
      createdBy: r.created_by ?? '',
    });
  }
  cache = map;
  return map;
}

/** Capabilities per active skill (`skill_grant`), for runtime enforcement (AL3). */
async function loadSkillGrants(): Promise<Map<string, Set<string>>> {
  if (grantsCache) return grantsCache;
  const res = await pool.query<{ key: string; capability: string }>(
    `SELECT s.key, g.capability FROM app.skill s JOIN app.skill_grant g ON g.skill_id = s.id
     WHERE s.status = 'active'`
  );
  const map = new Map<string, Set<string>>();
  for (const r of res.rows) {
    if (!map.has(r.key)) map.set(r.key, new Set());
    map.get(r.key)!.add(r.capability);
  }
  grantsCache = map;
  return map;
}

/**
 * Grants for a skill-owned macro (created_by = `skill:<key>`); `undefined` for admin-created
 * macros (no capability gate — those were created directly through the trusted admin UI).
 * Fail-closed: a skill-owned macro without loadable grants gets an empty set (guarded steps
 * then fail deterministically).
 */
async function skillGrantsFor(createdBy: string): Promise<Set<string> | undefined> {
  if (!createdBy.startsWith('skill:')) return undefined;
  const grants = await loadSkillGrants();
  return grants.get(createdBy.slice('skill:'.length)) ?? new Set();
}

/** Resolve action vars into the token tree before a step so `${vars.*}` is current. */
function syncVars(ctx: StepContext): void {
  ctx.context.vars = ctx.vars;
}

/**
 * Where the param values of a macro call come from.
 *
 * - `vorlage` — a macro step in an action: the author writes `${page.elements.x.value}` into
 *   the params, the engine resolves them. That is the normal case.
 * - `wert` — the runtime agent (`/ai/agent`, ADR 0184): the values were written by a model that
 *   the user steers with their message. They are **text**, never a template — otherwise
 *   `${app.GEHEIM}` as a tool input would be a lookup of the app variable, and the result (including
 *   `vars`) would go back to the model and thus to the user (ADR 0173: substituted values stay
 *   values).
 *
 * The **default** of a param comes from the manifest in both cases, that is from the author — it stays
 * a template.
 */
export type MacroParamHerkunft = 'vorlage' | 'wert';

/** Run the macro — the step handler and the runtime agent (`runSkillMacro`) share it. */
export async function executeMacro(
  step: MacroStep,
  ctx: StepContext,
  herkunft: MacroParamHerkunft = 'vorlage'
): Promise<StepResult> {
  const manifests = await loadManifests();
  const manifest = manifests.get(step.macroType);
  if (!manifest) throw new Error(`unknown macro step type: ${step.macroType}`);

  // Skill provenance: skill-owned macros are capability-gated (AL3), admin-owned ones are not.
  const grants = await skillGrantsFor(manifest.createdBy);

  // Provide declared params, token-resolved, as run variables.
  syncVars(ctx);
  for (const param of manifest.params) {
    const wert = step.params[param.key];
    ctx.vars[param.key] =
      herkunft === 'wert' && wert !== undefined
        ? wert
        : (resolveStructuredTokenValue(wert ?? '', ctx.context, ctx.isAdmin) ??
          resolveTokens(wert ?? param.default ?? '', ctx.context, ctx.isAdmin));
  }

  // Run body core steps linearly on the same context (mirror engine resultKey semantics).
  for (const rawStep of manifest.body) {
    const bodyStep = actionStepSchema.parse(rawStep);
    // Runtime enforcement: a skill-owned step without a matching grant fails with status:error.
    if (grants) assertStepWithinGrants(bodyStep, grants);
    const handler = getStepHandler(bodyStep.type);
    if (!handler) throw new Error(`macro body: no handler for step type '${bodyStep.type}'`);
    syncVars(ctx);
    const result = await handler(bodyStep, ctx);
    applyResultKey(bodyStep, result, ctx.vars);
  }

  return { output: { macro: step.macroType } };
}

registerStep<MacroStep>('macro', (step, ctx) => executeMacro(step, ctx));
