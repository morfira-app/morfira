import { transformFnContentSchema, type TransformFnContent } from '@morfira/zod-schemas';
import { AppError } from '../../../middleware/error-handler.js';
import { registerSkillSeam } from '../seam-registry.js';

/**
 * Skill seam `transform-fn` (level C / AL5). A skill provides a pure WASM transform function;
 * it is stored in `skill_wasm_fn` (FK to the skill) and executed at runtime by the
 * `wasm_transform` step **sandboxed**. The manifest must declare `compute:wasm`
 * (enforced via `manifestUsedCapabilities`). The WASM bytes are checked here only **structurally**
 * (valid base64); the strict module/import validation happens in the sandbox runner.
 */
registerSkillSeam<TransformFnContent>('transform-fn', {
  schema: transformFnContentSchema,
  apply: async (db, content, ctx) => {
    let bytes: Buffer;
    try {
      bytes = Buffer.from(content.wasm, 'base64');
    } catch {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        `transform-fn '${content.fnKey}': invalid base64 wasm`
      );
    }
    if (bytes.length === 0) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        `transform-fn '${content.fnKey}': empty wasm module`
      );
    }
    await db.query('INSERT INTO app.skill_wasm_fn (skill_id, fn_key, wasm) VALUES ($1, $2, $3)', [
      ctx.skillId,
      content.fnKey,
      content.wasm,
    ]);
    return `transform-fn:${content.fnKey}`;
  },
  remove: async (db, content) => {
    await db.query('DELETE FROM app.skill_wasm_fn WHERE fn_key = $1', [content.fnKey]);
  },
});
