import { z } from 'zod';

/**
 * App variables (persistent `app` scope). Admin-maintainable constants per app, referenced as
 * `${app.KEY}`. The key follows the token scope convention UPPER_SNAKE (coding rule 13) and must
 * not collide with the reserved system keys `APP_ID`/`APP_NAME`/`APP_SLUG`. The value is a
 * plain string (JSON-first, no recursive token resolution).
 */

const RESERVED_KEYS = new Set(['APP_ID', 'APP_NAME', 'APP_SLUG']);

export const appVariableKeySchema = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[A-Z][A-Z0-9_]*$/, 'Key muss UPPER_SNAKE sein (z. B. REPORT_TITLE)')
  .refine((k) => !RESERVED_KEYS.has(k), {
    message: 'Key ist reserviert (APP_ID/APP_NAME/APP_SLUG)',
  });

export const appVariableSchema = z.object({
  key: appVariableKeySchema,
  value: z.string().max(10_000).default(''),
  description: z.string().max(500).optional(),
});
export type AppVariable = z.infer<typeof appVariableSchema>;

/**
 * Full replacement of all variables of an app (save strategy like pages: one PUT replaces the set).
 * Keys must be unique within the app.
 */
export const setAppVariablesSchema = z.object({
  variables: z
    .array(appVariableSchema)
    .refine((arr) => new Set(arr.map((v) => v.key)).size === arr.length, {
      message: 'Doppelte Variablen-Keys',
    }),
});
export type SetAppVariablesInput = z.infer<typeof setAppVariablesSchema>;
