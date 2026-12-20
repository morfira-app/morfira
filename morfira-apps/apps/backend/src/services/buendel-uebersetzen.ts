import type { AppBundle } from '@morfira/zod-schemas';

import { rewritePaths } from './app-pfade.js';
import { renameSchemaInBundle, type RenameFinding } from './records/collection-rename.js';

/**
 * Translate a bundle to the app it is written into (ADR 0497, follow-up D1).
 *
 * A bundle carries two names of its source app: the **schema** in queries that name it explicitly
 * (`laden.artikel`), and the **slug** in fixed jump targets (`/laden/kuehlprotokoll` in tile, row and
 * header `url`, `navigate`, links). Created under another slug, both pointed at the source app —
 * the queries failed under the new app's role (`permission denied`) or read foreign data, the jumps
 * led into the old app or nowhere.
 *
 * **The import rewrites, not the export.** Bundles in circulation (files, packages, saved versions,
 * the gallery templates from migration 240) carry the names anyway; an export writing neutrally
 * would not have reached them and would not have replaced the import. A qualified name is not wrong
 * in the source app either — the assistant writes it that way.
 *
 * - Schema: the same rule as renaming an app (ADR 0269) — replace, then prove;
 *   what cannot be proven stays as it is and is reported.
 * - Slug: `/<old>` at the start of a value or as the target of a Markdown link becomes `/<new>` —
 *   as when renaming an app, and as there the **fixed** new slug: it holds at every place that
 *   previously carried the fixed path, even where no `${…}` is resolved. `${app.APP_SLUG}` stays.
 */

/** What was rewritten in a bundle's SQL (EL10) — `undefined` if nothing. */
export interface ImportSchemaRewrite {
  from: string;
  to: string;
  /** Number of rewritten places. */
  rewritten: number;
  /** Places whose SQL could not be rewritten provably — they keep pointing at `from`. */
  blocked: string[];
}

/** Was an festen Sprungzielen umgeschrieben wurde (ADR 0497) — `undefined`, wenn nichts. */
export interface ImportPathRewrite {
  from: string;
  to: string;
  rewritten: number;
}

/** The parts of a bundle that carry jump targets (like `scanPaths` when renaming, ADR 0269). */
const PFAD_TEILE = ['pages', 'actions', 'reports', 'fragments'] as const;

export function buendelFuerApp(
  bundle: AppBundle,
  ziel: { slug: string; dbSchema: string | null },
  /** The source app's schema — `null` if unknown (then the SQL stays as it is). */
  herkunftSchema: string | null
): { bundle: AppBundle; schemaRewrite?: ImportSchemaRewrite; pathRewrite?: ImportPathRewrite } {
  let out = bundle;
  let schemaRewrite: ImportSchemaRewrite | undefined;
  if (herkunftSchema && ziel.dbSchema) {
    const umbenannt = renameSchemaInBundle(out, { from: herkunftSchema, to: ziel.dbSchema });
    out = umbenannt.bundle;
    schemaRewrite = zusammenfassen(herkunftSchema, ziel.dbSchema, umbenannt.findings);
  }

  let pathRewrite: ImportPathRewrite | undefined;
  const quelle = bundle.application.slug;
  if (quelle && quelle !== ziel.slug) {
    let treffer = 0;
    const neu: AppBundle = { ...out };
    for (const teil of PFAD_TEILE) {
      if (out[teil] === undefined) continue;
      const res = rewritePaths(out[teil], quelle, ziel.slug);
      treffer += res.hits;
      (neu as Record<string, unknown>)[teil] = res.value;
    }
    if (treffer > 0) {
      out = neu;
      pathRewrite = { from: quelle, to: ziel.slug, rewritten: treffer };
    }
  }
  return {
    bundle: out,
    ...(schemaRewrite ? { schemaRewrite } : {}),
    ...(pathRewrite ? { pathRewrite } : {}),
  };
}

function zusammenfassen(
  from: string,
  to: string,
  findings: RenameFinding[]
): ImportSchemaRewrite | undefined {
  const rewritten = findings.filter((f) => f.kind === 'rewritten').length;
  const blocked = findings.filter((f) => f.kind === 'blocked').map((f) => f.path);
  return rewritten > 0 || blocked.length > 0 ? { from, to, rewritten, blocked } : undefined;
}
