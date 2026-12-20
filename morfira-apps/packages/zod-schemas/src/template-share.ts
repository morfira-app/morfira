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
  name: z.string().min(1).max(200),
  description: z.string().max(2000).nullable().optional(),
  category: z.string().min(1).max(100).default('general'),
  /** SHA-256 (hex) over the canonical JSON form of the bundle — verified on import. */
  checksum: z.string().min(1),
  // A shipped template may name its data model in several languages (Mehrsprachigkeit AP5d).
  bundle: templateBundleSchema,
});
export type TemplateShare = z.infer<typeof templateShareSchema>;
