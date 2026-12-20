import { pool } from '../../db/pool.js';
import { logger } from '../../logger.js';
import { endUserHeaders } from '../ai/end-user-context.js';
import { findCoreConnection } from '../ai/core-status.js';
import { buildProviderConfig, listLlmConnections } from '../ai/llm-connections.js';
import { appAnchor, fieldAnchor, tableAnchor } from './anchors.js';

/**
 * Carry anchors along when Apps renames (Knowledge expansion M4, ADR 0349; Core ADR-063).
 *
 * Renaming in Apps carries along every place that bears the name (ADR 0235, 0269). A note that
 * hangs on `app:dach/auftraege` is such a place — it lives only in Core. Without this step
 * it would be a dead entry after the first rename.
 *
 * **The Core connection of the instance is asked** (`findCoreConnection`, the same as in the
 * commissioning status), not the connector of an app: anchors are a matter of the instance — a note
 * can hang on an app that has set up no knowledge itself. Its key carries
 * `act_as`, and only that may rename in Core. The identity of the renamer travels along; Core
 * writes it onto the new version of every note.
 *
 * **Advisory, never blocking** (V7, model ADR 0030): the rename in Apps is already locked in at
 * this point. An error here is reported and logged, it does not undo it —
 * one anchor too few is better than a half-renamed table.
 */

export type AnchorFollow =
  | { status: 'done' | 'planned'; notes: number; unproven: number }
  | { status: 'no-core' }
  | { status: 'failed'; reason: string };

/** A rename takes seconds, not minutes — but more than the status query. */
const TIMEOUT_MS = 15_000;

/** A rename in Core: `old` and `new` are anchors of the same level. */
export async function renameAnchorsInCore(
  old: string,
  neu: string,
  opts: { dryRun?: boolean; fetchImpl?: typeof fetch } = {}
): Promise<AnchorFollow> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  try {
    const core = findCoreConnection(await listLlmConnections(null, { activeOnly: true }));
    if (!core) return { status: 'no-core' };
    const cfg = await buildProviderConfig(core);
    if (!cfg.baseUrl) return { status: 'failed', reason: 'no base URL' };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const res = await fetchImpl(`${cfg.baseUrl.replace(/\/$/, '')}/morfira/anchors/rename`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {}),
          ...endUserHeaders(),
        },
        body: JSON.stringify({ from: old, to: neu, dry_run: opts.dryRun === true }),
        signal: controller.signal,
      });
      if (!res.ok) return { status: 'failed', reason: `HTTP ${res.status}` };
      const body = (await res.json()) as { notes?: unknown; unproven?: unknown };
      return {
        status: opts.dryRun ? 'planned' : 'done',
        notes: typeof body.notes === 'number' ? body.notes : 0,
        unproven: typeof body.unproven === 'number' ? body.unproven : 0,
      };
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    return { status: 'failed', reason: err instanceof Error ? err.message : 'request failed' };
  }
}

async function slugOf(appId: number): Promise<string | null> {
  const res = await pool.query<{ slug: string }>('SELECT slug FROM app.application WHERE id = $1', [
    appId,
  ]);
  return res.rows[0]?.slug ?? null;
}

/** Logs what did not work — the rename itself is already locked in by then. */
function melde(what: string, result: AnchorFollow): AnchorFollow {
  if (result.status === 'failed') {
    logger.warn({ what, reason: result.reason }, 'knowledge anchors not renamed in Core');
  } else if ((result.status === 'done' || result.status === 'planned') && result.unproven > 0) {
    logger.warn({ what, unproven: result.unproven }, 'knowledge anchors not provably renamable');
  }
  return result;
}

/** A table was renamed (ADR 0235). */
export async function followTableRename(
  appId: number,
  from: string,
  to: string,
  opts: { dryRun?: boolean } = {}
): Promise<AnchorFollow> {
  const slug = await slugOf(appId);
  if (!slug) return { status: 'failed', reason: 'app not found' };
  const what = `${slug}/${from} → ${to}`;
  return melde(
    what,
    await renameAnchorsInCore(tableAnchor({ slug, table: from }), tableAnchor({ slug, table: to }), opts)
  );
}

/** Fields of a table were renamed (`RENAME COLUMN`, ADR 0212). */
export async function followFieldRenames(
  appId: number,
  table: string,
  renames: Array<{ from: string; to: string }>
): Promise<AnchorFollow[]> {
  if (renames.length === 0) return [];
  const slug = await slugOf(appId);
  if (!slug) return [{ status: 'failed', reason: 'app not found' }];
  const out: AnchorFollow[] = [];
  for (const r of renames) {
    out.push(
      melde(
        `${slug}/${table}/${r.from} → ${r.to}`,
        await renameAnchorsInCore(
          fieldAnchor({ slug, table }, r.from),
          fieldAnchor({ slug, table }, r.to)
        )
      )
    );
  }
  return out;
}

/** The short code of an app was changed (ADR 0269). */
export async function followSlugRename(
  from: string,
  to: string,
  opts: { dryRun?: boolean } = {}
): Promise<AnchorFollow> {
  return melde(`${from} → ${to}`, await renameAnchorsInCore(appAnchor(from), appAnchor(to), opts));
}
