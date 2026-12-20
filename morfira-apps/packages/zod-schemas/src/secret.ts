import { z } from 'zod';

/**
 * Secrets-provider seam (G1). A **secret ref** is a scheme-prefixed string
 * `"<provider>:<key>"` (e.g. `env:MY_DB_PW`, `db:my_db_pw`). A string **without a prefix**
 * counts as an `env` reference — backward compatible with the earlier `secret_env_key`. The plaintext
 * of a secret **never** lives in config/DB metadata/export, only the reference. New sources are data
 * (enum value + registered provider), not a special path (coding rule 15e).
 */
export const secretProviderTypeSchema = z.enum(['env', 'db']);
export type SecretProviderType = z.infer<typeof secretProviderTypeSchema>;

/** A stored secret reference (scheme-prefixed string; bare = legacy env reference). */
export const secretRefSchema = z.string().min(1);

/**
 * Admin write-payload for a DB-backed (encrypted-at-rest) secret. The `value` is **write-only** —
 * it is encrypted on store and never returned by any GET.
 */
export const createSecretSchema = z.object({
  key: z
    .string()
    .min(1)
    .max(100)
    .regex(/^[A-Za-z0-9_.-]+$/, 'Key may only contain letters, digits, _, . and -'),
  value: z.string().min(1),
});
export type CreateSecretInput = z.infer<typeof createSecretSchema>;

/** Metadata returned when listing DB secrets — never the value. */
export interface SecretMeta {
  key: string;
  updatedAt: string;
}
