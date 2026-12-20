import { z } from 'zod';

/**
 * Runtime element types (G7). A manifest defines a **derived** type:
 * `baseType` must be a build-time-registered core type (the server validates against
 * the `config_schema` scopes, minus other manifests — no derivation chains);
 * `defaultConfig` + `fields` (config_schema rows) are pure data. **No code slot.**
 */

export const elementTypeKeySchema = z
  .string()
  .min(2)
  .max(50)
  .regex(/^[a-z][a-z0-9-]*$/, 'typeKey must be kebab-case (lowercase letters, digits, dashes)');

export const elementTypeCategorySchema = z.enum([
  'data',
  'input',
  'visualization',
  'action',
  'layout',
]);

export const elementTypeFieldSchema = z.object({
  fieldKey: z.string().min(1).max(100),
  /** config_schema `definition` (label, type, options …) — interpreted by the editor ConfigForm. */
  definition: z.record(z.unknown()),
  sortOrder: z.number().int().min(0).optional(),
});

export const createElementTypeSchema = z.object({
  typeKey: elementTypeKeySchema,
  baseType: z.string().min(1).max(50),
  label: z.string().min(1).max(100),
  category: elementTypeCategorySchema.default('data'),
  description: z.string().max(500).optional(),
  defaultConfig: z.record(z.unknown()).default({}),
  fields: z.array(elementTypeFieldSchema).max(100).default([]),
});

export type CreateElementTypeInput = z.infer<typeof createElementTypeSchema>;

// typeKey is immutable (elements reference it); everything else can be updated.
export const updateElementTypeSchema = z
  .object({
    baseType: z.string().min(1).max(50).optional(),
    label: z.string().min(1).max(100).optional(),
    category: elementTypeCategorySchema.optional(),
    description: z.string().max(500).optional(),
    defaultConfig: z.record(z.unknown()).optional(),
    fields: z.array(elementTypeFieldSchema).max(100).optional(),
    isActive: z.boolean().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), {
    message: 'at least one field is required',
  });

export type UpdateElementTypeInput = z.infer<typeof updateElementTypeSchema>;
