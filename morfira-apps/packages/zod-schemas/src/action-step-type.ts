import { z } from 'zod';
import { actionStepSchema } from './action.js';

/**
 * Runtime action step types (G7 v2). A manifest defines a **derived** step type (macro) as pure
 * data: declared `params` (input fields that become available in the body as `${vars.<key>}`) + a
 * `body` made of existing core steps. **No code slot.** Body steps must not branch themselves or be
 * a macro recursively (linear run, no chains).
 */
export const stepTypeKeySchema = z
  .string()
  .min(2)
  .max(50)
  .regex(
    /^[a-z][a-z0-9_]*$/,
    'typeKey must be snake_case (lowercase letters, digits, underscores)'
  );

export const stepTypeParamSchema = z.object({
  key: z
    .string()
    .min(1)
    .max(50)
    .regex(/^[A-Za-z][A-Za-z0-9_]*$/, 'param key must be alphanumeric/underscore'),
  label: z.string().min(1).max(100),
  default: z.string().optional(),
});
export type StepTypeParam = z.infer<typeof stepTypeParamSchema>;

/**
 * Body steps: core steps without branching/recursion (no macro/condition/switch) — and without
 * `connector_call` (ADR 0440): a macro belongs to the whole instance, a connector identifier to one app;
 * transfer, reference search and reference check do not know macros. Until that is supported, a
 * macro calls no operation.
 */
const bodyStepSchema = actionStepSchema
  .refine((s) => s.type !== 'macro' && s.type !== 'condition' && s.type !== 'switch', {
    message: 'macro body may not contain macro/condition/switch steps',
  })
  .refine((s) => s.type !== 'connector_call', {
    message:
      'macro body may not contain connector_call — a macro belongs to the whole instance, a connector to an app; use the step in the action itself',
  });

export const createActionStepTypeSchema = z.object({
  typeKey: stepTypeKeySchema,
  label: z.string().min(1).max(100),
  description: z.string().max(500).optional(),
  params: z.array(stepTypeParamSchema).max(50).default([]),
  body: z.array(bodyStepSchema).min(1).max(50),
});
export type CreateActionStepTypeInput = z.infer<typeof createActionStepTypeSchema>;

// typeKey is immutable (actions reference it); everything else can be updated.
export const updateActionStepTypeSchema = z
  .object({
    label: z.string().min(1).max(100).optional(),
    description: z.string().max(500).optional(),
    params: z.array(stepTypeParamSchema).max(50).optional(),
    body: z.array(bodyStepSchema).min(1).max(50).optional(),
    isActive: z.boolean().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), {
    message: 'at least one field is required',
  });
export type UpdateActionStepTypeInput = z.infer<typeof updateActionStepTypeSchema>;
