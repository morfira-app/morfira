import { createActionStepTypeSchema, type CreateActionStepTypeInput } from '@morfira/zod-schemas';
import { AppError } from '../../../middleware/error-handler.js';
import { clearMacroCache } from '../../actions/macro-steps.js';
import { registerSkillSeam } from '../seam-registry.js';

/**
 * Skill seam `action-step-macro` (level A). Applies a codeless macro step type (G7 v2) via the
 * **same** table as the admin path: `action_step_type_manifest`. At runtime the
 * one generic `macro` step expands the manifest — no eval, no new engine slot. After the apply the
 * macro cache is invalidated, so that the new step is selectable in every action **without a redeploy**.
 */
registerSkillSeam<CreateActionStepTypeInput>('action-step-macro', {
  schema: createActionStepTypeSchema,
  apply: async (db, content, ctx) => {
    try {
      await db.query(
        `INSERT INTO app.action_step_type_manifest (type_key, label, description, params, body, created_by)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          content.typeKey,
          content.label,
          content.description ?? null,
          JSON.stringify(content.params),
          JSON.stringify(content.body),
          `skill:${ctx.skillKey}`,
        ]
      );
    } catch (err) {
      if (typeof err === 'object' && err !== null && (err as { code?: string }).code === '23505') {
        throw new AppError(409, 'CONFLICT', `Step type '${content.typeKey}' already exists`);
      }
      throw err;
    }
    clearMacroCache();
    return `action-step-macro:${content.typeKey}`;
  },
  remove: async (db, content) => {
    await db.query('DELETE FROM app.action_step_type_manifest WHERE type_key = $1', [
      content.typeKey,
    ]);
    clearMacroCache();
  },
});
