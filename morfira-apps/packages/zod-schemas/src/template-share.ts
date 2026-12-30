import { z } from 'zod';
import { templateBundleSchema } from './app-transfer.js';

/**
 * Portable, **versioned** template-share format (N6). Unlike the raw app export (`morfiraExport`),
 * this is a self-describing, integrity-checked envelope for **sharing templates as a file**
 * (download/upload) across instance boundaries — the counterpart of n8n's "template engine". It contains the template
 * metadata (name/description/category), a format discriminator and a `checksum` over the bundle
 * (tamper/corruption detection on import). **No secrets** — the bundle carries only `secret_ref`.
 */
export const templateShareSchema = z.object({
  morfiraTemplate: z.literal(1),
  exportedAt: z.string().optional(),
  /**
   * The Morfira version that wrote the file (ADR 0638), as `SUITE_VERSION` names it: `v0.9.0`, or
   * `v0.9.0-12-gabc1234` between two releases. It stands in the envelope and not in the bundle: the
   * checksum stays the one of the content, and v0.9.0 — which does not know the field — reads the file
   * as before. Missing in files written by v0.9.0 or earlier.
   */
  morfiraVersion: z.string().trim().min(1).max(100).optional(),
  name: z.string().min(1).max(200),
  description: z.string().max(2000).nullable().optional(),
  category: z.string().min(1).max(100).default('general'),
  /** SHA-256 (hex) over the canonical JSON form of the bundle — verified on import. */
  checksum: z.string().min(1),
  // A shipped template may name its data model in several languages (Mehrsprachigkeit AP5d).
  bundle: templateBundleSchema,
});
export type TemplateShare = z.infer<typeof templateShareSchema>;
