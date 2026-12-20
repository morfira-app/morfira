import { z } from 'zod';

/**
 * Deletion concept (ADR 0045): declarative retention rules. A policy addresses either a
 * record-store collection of an app (`records`) or a curated system table (`system`) and
 * determines date anchor, period and action. Actions are registry keys (`registerRetentionAction`)
 * — system targets support only `delete` (archive/anonymization make no sense there).
 */
export const retentionTargetKindSchema = z.enum(['records', 'system']);
export type RetentionTargetKind = z.infer<typeof retentionTargetKindSchema>;

export const retentionActionSchema = z.enum(['delete', 'archive', 'anonymize']);
export type RetentionAction = z.infer<typeof retentionActionSchema>;

/** `null` = remove value, `redact` = fixed placeholder, `hash` = SHA-256 abbreviation (groupable). */
export const anonymizeStrategySchema = z.enum(['null', 'redact', 'hash']);
export type AnonymizeStrategy = z.infer<typeof anonymizeStrategySchema>;

export const retentionActionConfigSchema = z.object({
  /** anonymize: data fields to overwrite (from the collection schema). */
  fields: z.array(z.string().min(1)).optional(),
  /** anonymize: overwrite strategy (default `redact`). */
  strategy: anonymizeStrategySchema.optional(),
});
export type RetentionActionConfig = z.infer<typeof retentionActionConfigSchema>;

const policyBase = z.object({
  targetKind: retentionTargetKindSchema,
  /** records: app of the collection. */
  appId: z.number().int().positive().optional(),
  /** records: logical “table” (= application_record.collection). */
  collection: z.string().min(1).max(200).optional(),
  /** system: key from the curated SYSTEM_RETENTION_TARGETS catalog. */
  systemTable: z.string().min(1).max(100).optional(),
  /** Date anchor: `created_at` | `updated_at` | name of a date/datetime data field. */
  dateField: z.string().min(1).max(200).default('created_at'),
  retentionDays: z.number().int().min(1).max(36500),
  action: retentionActionSchema,
  actionConfig: retentionActionConfigSchema.default({}),
  /** Purpose/legal basis of the period — documentation part of the deletion concept. */
  note: z.string().max(500).optional(),
  isActive: z.boolean().default(false),
});

/** Target/action consistency — shared between create (always) and update (checked after merge). */
function refinePolicy(v: z.infer<typeof policyBase>, ctx: z.RefinementCtx): void {
  if (v.targetKind === 'records') {
    if (v.appId === undefined || !v.collection) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'records target requires appId and collection',
      });
    }
  } else if (!v.systemTable) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'system target requires systemTable' });
  }
  if (v.targetKind === 'system' && v.action !== 'delete') {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'system targets only support delete' });
  }
  if (v.action === 'anonymize' && (v.actionConfig.fields?.length ?? 0) === 0) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'anonymize requires actionConfig.fields',
    });
  }
}

export const createRetentionPolicySchema = policyBase.superRefine(refinePolicy);
export type CreateRetentionPolicyInput = z.infer<typeof createRetentionPolicySchema>;

/**
 * Update: the target (targetKind/appId/collection/systemTable) is immutable — otherwise the
 * retention_run log (deletion proof) would be retroactively assigned to a different target. The route
 * merges the patch into the existing policy and checks the result with `refineRetentionPolicy`.
 */
export const updateRetentionPolicySchema = z.object({
  dateField: z.string().min(1).max(200).optional(),
  retentionDays: z.number().int().min(1).max(36500).optional(),
  action: retentionActionSchema.optional(),
  actionConfig: retentionActionConfigSchema.optional(),
  note: z.string().max(500).nullable().optional(),
  isActive: z.boolean().optional(),
});
export type UpdateRetentionPolicyInput = z.infer<typeof updateRetentionPolicySchema>;

/** Checks a (merged) policy shape outside Zod parsing — for the update route. */
export function refineRetentionPolicy(v: {
  targetKind: RetentionTargetKind;
  appId?: number | undefined;
  collection?: string | undefined;
  systemTable?: string | undefined;
  action: RetentionAction;
  actionConfig: RetentionActionConfig;
}): string | null {
  if (v.targetKind === 'system' && v.action !== 'delete') {
    return 'system targets only support delete';
  }
  if (v.action === 'anonymize' && (v.actionConfig.fields?.length ?? 0) === 0) {
    return 'anonymize requires actionConfig.fields';
  }
  return null;
}
