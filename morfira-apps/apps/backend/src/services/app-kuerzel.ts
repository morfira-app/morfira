import { newAppSlugSchema } from '@morfira/zod-schemas';
import type { PoolClient } from 'pg';
import { AppError } from '../middleware/error-handler.js';

/**
 * The first free shortcode for a **new** app: `basis`, otherwise `basis-2`, `basis-3` …
 *
 * Whoever adopts a template should not be asked for a technical term — the gallery asked
 * for the "slug" via a browser dialog, and a second app from the same template failed on the
 * already assigned shortcode. An expressly chosen shortcode bypasses this function: silently
 * taking another would mean overriding the choice (as with the database schema, ADR 0210).
 */
export async function freiesAppKuerzel(
  db: Pick<PoolClient, 'query'>,
  basis: string
): Promise<string> {
  const start = basis.trim() || 'app';
  for (let n = 1; n < 1000; n++) {
    const anhang = n === 1 ? '' : `-${n}`;
    const kandidat = `${start.slice(0, 100 - anhang.length)}${anhang}`;
    if (!newAppSlugSchema.safeParse(kandidat).success) continue;
    const r = await db.query('SELECT 1 FROM app.application WHERE slug = $1', [kandidat]);
    if (!r.rowCount) return kandidat;
  }
  throw new AppError(409, 'CONFLICT', `No free app slug for '${basis}'`);
}
