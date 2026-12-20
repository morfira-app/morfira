import { hatSteuerzeichen, skillManifestSchema, type SkillManifest } from '@morfira/zod-schemas';
import type { ZodError } from 'zod';
import { AppError } from '../../middleware/error-handler.js';
import { getSkillSeam } from './seam-registry.js';

/**
 * Pure manifest validation (level A / ADR 0032). First validates the **structure** via the
 * Zod schema (single source of truth) and then every `provides[].content` strictly against the schema
 * of the registered seam. An unknown seam or invalid content ⇒ `AppError`
 * (`VALIDATION_ERROR`) — no partial apply, because validation precedes installation.
 *
 * No DB, no side effect — testable with registered seams (side-effect import in `index.ts`).
 */

export interface ParsedSkillProvide {
  seam: string;
  content: unknown;
}

export interface ParsedSkill {
  manifest: SkillManifest;
  provides: ParsedSkillProvide[];
}

function formatZodError(err: ZodError): string {
  return err.issues
    .map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`)
    .slice(0, 5)
    .join('; ');
}

/**
 * `pruefen: false` only for **removing** stored content (deactivating, uninstalling, the
 * old one when updating/rolling back): then only the schemas run, not the strict seam checks —
 * otherwise a skill whose content no longer passes a later rule could never be removed again.
 */
export function parseSkillManifest(raw: unknown, opts: { pruefen?: boolean } = {}): ParsedSkill {
  const structural = skillManifestSchema.safeParse(raw);
  if (!structural.success) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      `Invalid skill manifest: ${formatZodError(structural.error)}`
    );
  }
  const manifest = structural.data;

  const provides: ParsedSkillProvide[] = manifest.provides.map((provide, i) => {
    const seam = getSkillSeam(provide.seam);
    if (!seam) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        `provides[${i}]: unknown seam '${provide.seam}' (Stufe A is declarative-only)`
      );
    }
    const content = seam.schema.safeParse(provide.content);
    if (!content.success) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        `provides[${i}] (${provide.seam}): ${formatZodError(content.error)}`
      );
    }
    return { seam: provide.seam, content: content.data };
  });

  if (opts.pruefen !== false) {
    // What a human reads about the skill — name, version, author, description — carries no control
    // or direction character (K1; same rule as for texts of a connector template). A U+202E in the
    // name would reverse what appears in selection, origin and follow-up question. Not checked on removal.
    const meta = manifest.meta as Record<string, unknown>;
    const zeichen = ['name', 'version', 'author', 'description', 'engineVersion'].filter(
      (k) =>
        typeof meta[k] === 'string' && hatSteuerzeichen((meta[k] as string).replace(/[\n\t]/g, ''))
    );
    // Likewise the displayed capabilities (`requires`): they appear verbatim in the follow-up question on activation.
    manifest.requires.forEach((r, i) => {
      if (hatSteuerzeichen(r)) zeichen.push(`requires.${i}`);
    });
    if (zeichen.length > 0)
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        `${zeichen[0]!.startsWith('requires') ? '' : 'meta.'}${zeichen[0]}: contains a control or bidi character`,
        {
          skillBefunde: zeichen.map((k) => ({
            provide: -1,
            seam: 'meta',
            message: `${k}: control or bidi character`,
            feld: k.startsWith('requires') ? k : `meta.${k}`,
          })),
        }
      );
    const befunde: Array<{ provide: number; seam: string; message: string; details?: unknown }> =
      [];
    for (const seamTyp of new Set(provides.map((p) => p.seam))) {
      const pruefen = getSkillSeam(seamTyp)?.pruefen;
      if (!pruefen) continue;
      const stellen = provides
        .map((p, i) => ({ p, i }))
        .filter(({ p }) => p.seam === seamTyp)
        .map(({ i }) => i);
      for (const b of pruefen(stellen.map((i) => provides[i]!.content)))
        befunde.push({
          provide: stellen[b.index] ?? -1,
          seam: seamTyp,
          message: b.message,
          ...(b.details !== undefined ? { details: b.details } : {}),
        });
    }
    if (befunde.length > 0)
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        befunde
          .slice(0, 3)
          .map((b) => `provides[${b.provide}] (${b.seam}): ${b.message}`)
          .join('; '),
        { skillBefunde: befunde }
      );
  }

  return { manifest, provides };
}
