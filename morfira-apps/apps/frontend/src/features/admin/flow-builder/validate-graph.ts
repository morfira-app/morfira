import type { ZodSchema } from 'zod';

/**
 * Client-side pre-validation of a graph config against the **same** Zod schema the backend uses
 * (`@morfira/zod-schemas`), so a step with missing/invalid fields is reported with a precise field
 * path before the request — instead of the backend's generic "Invalid request body". Returns the
 * first issue as `"<path>: <message>"`, or `null` when the config is valid.
 */
export function firstConfigIssue(schema: ZodSchema, config: unknown): string | null {
  const result = schema.safeParse(config);
  if (result.success) return null;
  const issue = result.error.issues[0];
  if (!issue) return 'invalid';
  const path = issue.path.join('.');
  return path ? `${path}: ${issue.message}` : issue.message;
}
