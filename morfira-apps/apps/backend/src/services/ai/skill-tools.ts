import type { ContextTree } from '@morfira/types';
import type { StepTypeParam } from '@morfira/zod-schemas';
import { pool } from '../../db/pool.js';
import type { LlmToolDef } from './providers/types.js';
import { runSkillMacro } from './skill-runtime.js';

/**
 * Dynamic tool composition for the runtime agent (agentic low code, stage D / AL8). The tool set is
 * built **at runtime** from the installed, **active** skills: every skill-provided macro step
 * (`action_step_type_manifest`, `created_by='skill:<key>'`) becomes a schema-typed agent tool. No raw
 * write path — execution runs exclusively via `runSkillMacro` (existing macro handler + AL3
 * capability gate + audit). A new skill ⇒ a new tool **without a core change**.
 */

export interface RuntimeAgentContext {
  appId: number;
  username: string;
  isAdmin: boolean;
  context: ContextTree;
  dryRun?: boolean;
}

export interface SkillAgentTool {
  definition: LlmToolDef;
  /** Skill key + macro type (for audit/display). */
  skillKey: string;
  macroType: string;
  handler: (input: Record<string, unknown>, ctx: RuntimeAgentContext) => Promise<string>;
}

export interface SkillMacroRow {
  typeKey: string;
  label: string;
  description: string | null;
  params: StepTypeParam[];
  skillKey: string;
}

/** Pure: derives the JSON Schema tool definition from a skill macro manifest (tested). */
export function macroToToolDef(macro: SkillMacroRow): LlmToolDef {
  const properties: Record<string, unknown> = {};
  const required: string[] = [];
  for (const p of macro.params) {
    properties[p.key] = {
      type: 'string',
      ...(p.label ? { description: p.label } : {}),
    };
    if (p.default === undefined) required.push(p.key);
  }
  const desc =
    (macro.description ? `${macro.label} — ${macro.description}` : macro.label) +
    ` (Skill: ${macro.skillKey})`;
  return {
    name: macro.typeKey,
    description: desc,
    input_schema: {
      type: 'object',
      properties,
      ...(required.length > 0 ? { required } : {}),
    },
  };
}

/** Pure: turns a macro row into an executable agent tool (handler delegates to runSkillMacro). */
export function macroToTool(macro: SkillMacroRow): SkillAgentTool {
  return {
    definition: macroToToolDef(macro),
    skillKey: macro.skillKey,
    macroType: macro.typeKey,
    handler: async (input, ctx) => {
      // Tool inputs travel as strings into the macro params (the body resolves them as ${vars.*}).
      const params: Record<string, string> = {};
      for (const p of macro.params) {
        const v = input[p.key];
        if (v !== undefined && v !== null) params[p.key] = String(v);
      }
      const result = await runSkillMacro({
        appId: ctx.appId,
        macroType: macro.typeKey,
        params,
        context: ctx.context,
        isAdmin: ctx.isAdmin,
        username: ctx.username,
        ...(ctx.dryRun !== undefined ? { dryRun: ctx.dryRun } : {}),
      });
      return JSON.stringify(result);
    },
  };
}

/**
 * Loads the active, skill-provided macros (active skills only) and builds the tools from them.
 * RBAC/capability: the route gates on `editor`; capability enforcement stays in the macro handler at
 * runtime (AL3). Order stable (typeKey) for reproducible tool lists.
 */
export async function listSkillMacros(): Promise<SkillMacroRow[]> {
  const res = await pool.query<{
    type_key: string;
    label: string;
    description: string | null;
    params: StepTypeParam[] | null;
    skill_key: string;
  }>(
    `SELECT m.type_key, m.label, m.description, m.params, s.key AS skill_key
       FROM app.action_step_type_manifest m
       JOIN app.skill s ON ('skill:' || s.key) = m.created_by
      WHERE m.is_active = true AND s.status = 'active'
      ORDER BY m.type_key`
  );
  return res.rows.map((r) => ({
    typeKey: r.type_key,
    label: r.label,
    description: r.description,
    params: r.params ?? [],
    skillKey: r.skill_key,
  }));
}

export async function buildSkillTools(): Promise<SkillAgentTool[]> {
  return (await listSkillMacros()).map(macroToTool);
}
