import { buildTimePluginContentSchema, type BuildTimePluginContent } from '@morfira/zod-schemas';
import { AppError } from '../../../middleware/error-handler.js';
import { getLoadedPlugin, isPluginLoaded } from '../../plugins/registry.js';
import { registerSkillSeam } from '../seam-registry.js';

/**
 * Skill seam `build-time-plugin` (level C / AL7, optional, ADR 0003/0032). A skill **declares**
 * a dependency on a classic in-process npm plugin that the operator hooks into the build-time
 * registries at deployment via `BACKEND_PLUGINS` — the skill brings **no** code with it.
 *
 * The apply registers nothing itself (the plugin already did that at startup), but (1) checks that
 * the plugin is actually loaded — otherwise the skill cannot be activated — and (2) records the
 * dependency in `skill_build_time_plugin` (diagnosis/audit). Full in-process code ⇒ the
 * manifest must declare `compute:native` (enforced via `manifestUsedCapabilities`).
 */
registerSkillSeam<BuildTimePluginContent>('build-time-plugin', {
  schema: buildTimePluginContentSchema,
  apply: async (db, content, ctx) => {
    if (!isPluginLoaded(content.pluginKey)) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        `build-time plugin '${content.pluginKey}' is not loaded — deploy it via BACKEND_PLUGINS and restart before activating this skill`
      );
    }
    const loaded = getLoadedPlugin(content.pluginKey);
    await db.query(
      'INSERT INTO app.skill_build_time_plugin (skill_id, plugin_key, package_name, version) VALUES ($1, $2, $3, $4)',
      [ctx.skillId, content.pluginKey, content.packageName ?? null, content.version ?? loaded?.version ?? null]
    );
    return `build-time-plugin:${content.pluginKey}`;
  },
  remove: async (db, content) => {
    await db.query('DELETE FROM app.skill_build_time_plugin WHERE plugin_key = $1', [
      content.pluginKey,
    ]);
  },
});
