import { remoteStepContentSchema, type RemoteStepContent } from '@morfira/zod-schemas';
import { registerSkillSeam } from '../seam-registry.js';

/**
 * Skill seam `remote-step` (level C / AL6). A skill provides a step whose logic runs in its
 * **own service** (container); the definition (`service_url` + optional `secret_ref`) is stored
 * in `skill_remote_step` (FK to the skill). At runtime the `remote_call` step delegates
 * via the HTTP contract to the service URL, capability-gated by `net:plugin:<host>`. The
 * service URL is validated here only structurally (http(s)); the SSRF/capability check happens at the
 * adapter (`steps-remote.ts`).
 */
registerSkillSeam<RemoteStepContent>('remote-step', {
  schema: remoteStepContentSchema,
  apply: async (db, content, ctx) => {
    await db.query(
      'INSERT INTO app.skill_remote_step (skill_id, step_key, service_url, secret_ref) VALUES ($1, $2, $3, $4)',
      [ctx.skillId, content.stepKey, content.serviceUrl, content.secretRef ?? null]
    );
    return `remote-step:${content.stepKey}`;
  },
  remove: async (db, content) => {
    await db.query('DELETE FROM app.skill_remote_step WHERE step_key = $1', [content.stepKey]);
  },
});
