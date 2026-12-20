import { z } from 'zod';

/**
 * Help system: per builder element (page element, action step, report block, workflow step)
 * a Markdown help text. The category + the type key come from the route (path), the
 * body carries only title + Markdown content. Validates the shape of the admin edits (PUT).
 */
export const HELP_CATEGORIES = [
  'element',
  'action_step',
  'report_block',
  'workflow_step',
  // Guides instead of building-block reference (ADR 0088): design knowledge for building — no config_schema types.
  'design',
  // Industry guides (U17, ADR 0398): interpretive knowledge of an industry — MHD, § 35a, HOAI …
  'branche',
  'anleitung',
] as const;
export type HelpCategory = (typeof HELP_CATEGORIES)[number];

export const helpCategorySchema = z.enum(HELP_CATEGORIES);

/**
 * The languages a help text exists in (Mehrsprachigkeit AP6, ADR 0060). German is the source, English
 * the translation; the column `app.help_doc.lang` carries the same set as a CHECK (Mig. 318).
 */
export const HELP_LANGUAGES = ['de', 'en'] as const;
export type HelpLanguage = (typeof HELP_LANGUAGES)[number];

export const helpLanguageSchema = z.enum(HELP_LANGUAGES);

export const helpDocUpdateSchema = z.object({
  /** H1 title of the help (display + full-text search). */
  title: z.string().min(1).max(200),
  /** Markdown content (fixed structure). Empty allowed → help “not yet filled in”. */
  content: z.string().max(100_000),
  /** Language of this version; without it the German one (the only one before AP6). */
  lang: helpLanguageSchema.default('de'),
});
export type HelpDocUpdateInput = z.infer<typeof helpDocUpdateSchema>;
