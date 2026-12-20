import { createElementTypeSchema, type CreateElementTypeInput } from '@morfira/zod-schemas';
import { AppError } from '../../../middleware/error-handler.js';
import { registerSkillSeam, type SkillSeamDb } from '../seam-registry.js';

/**
 * Skill seam `element-type` (level A). Applies a derived element type manifest (G7) via the
 * **same** tables as the admin path: `element_type_manifest` + `config_schema` rows for the
 * scope `element.<typeKey>`. Pure data, no code slot — the viewer renders via the core renderer.
 */

/** Core scopes = all `element.*` scopes minus the manifest-derived ones (no derivation chains). */
async function loadCoreElementScopes(db: SkillSeamDb): Promise<Set<string>> {
  const [scopes, manifests] = await Promise.all([
    db.query("SELECT DISTINCT scope FROM app.config_schema WHERE scope LIKE 'element.%'"),
    db.query('SELECT type_key FROM app.element_type_manifest'),
  ]);
  const manifestScopes = new Set(
    manifests.rows.map((r) => `element.${(r as Record<string, unknown>)['type_key'] as string}`)
  );
  return new Set(
    scopes.rows
      .map((r) => (r as Record<string, unknown>)['scope'] as string)
      .filter((s) => !manifestScopes.has(s))
  );
}

registerSkillSeam<CreateElementTypeInput>('element-type', {
  schema: createElementTypeSchema,
  apply: async (db, content, ctx) => {
    const coreScopes = await loadCoreElementScopes(db);
    if (!coreScopes.has(`element.${content.baseType}`)) {
      throw new AppError(
        400,
        'BAD_REQUEST',
        `baseType '${content.baseType}' is not a registered core element type`
      );
    }
    if (coreScopes.has(`element.${content.typeKey}`)) {
      throw new AppError(
        409,
        'CONFLICT',
        `typeKey '${content.typeKey}' collides with a core element type`
      );
    }
    await db.query(
      `INSERT INTO app.element_type_manifest (type_key, base_type, label, category, description, default_config, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        content.typeKey,
        content.baseType,
        content.label,
        content.category,
        content.description ?? null,
        JSON.stringify(content.defaultConfig),
        `skill:${ctx.skillKey}`,
      ]
    );
    for (const [i, field] of content.fields.entries()) {
      await db.query(
        'INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES ($1, $2, $3, $4)',
        [
          `element.${content.typeKey}`,
          field.fieldKey,
          JSON.stringify(field.definition),
          field.sortOrder ?? i,
        ]
      );
    }
    return `element-type:${content.typeKey}`;
  },
  remove: async (db, content) => {
    await db.query('DELETE FROM app.element_type_manifest WHERE type_key = $1', [content.typeKey]);
    await db.query('DELETE FROM app.config_schema WHERE scope = $1', [
      `element.${content.typeKey}`,
    ]);
  },
});
