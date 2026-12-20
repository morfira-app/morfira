import { ergaenzeVoraussetzungen } from '@morfira/builder-shared';
import type { ConfigSchemaField } from '@morfira/types';
import { pool } from '../../db/pool.js';
import { logger } from '../../logger.js';
import { eigeneSprungzieleNeutral } from '../app-pfade.js';

/**
 * What `add_element`/`update_element` correct themselves on writing (ADR 0500, follow-up G1–G3).
 *
 * Measurements M2–M4 (2026-11-21) found three errors of the assistant whose fix is unambiguous —
 * each cost it another move or stayed silent:
 * - **G1** `options.pageSize` without `options.pagination` (S1: 6 of 7 runs, three tables each; then
 *   three `update_element` after `check_app`). The `config_schema` says what is missing (`requires`).
 * - **G2** `formatter.type: "date"` (O1: 2 of 3 runs) — a format that does not exist; the column
 *   showed the raw date. What is meant is `datetime`, which without `timeStyle` writes only the date.
 * - **G3** fixed jump targets with the app's own short name (`/m2-elektro/auftraege`, M2c 4×) — after
 *   import, copy or renaming they lead to the old app. `/${app.APP_SLUG}/…` holds under any of them.
 *
 * Not in the read schema and not in the linter, but here: the correct version is stored, and
 * the tool response says under `adjusted` what was changed — the assistant reads it where it
 * needs it, instead of working off a finding in `check_app`. For `update_element` this applies only to
 * what the call itself writes (like `configWarnungen`): legacy issues in existing data stay.
 */

/** A format that does not exist, and the one meant (G2). Only unambiguous cases — `date` has exactly one. */
const FORMAT_GEMEINT: Readonly<Record<string, string>> = { date: 'datetime' };

/** G2: `formatter.type` everywhere in the config (columns, tile, metrics group, detail card). */
export function formateRichtigstellen(config: unknown): { config: unknown; adjusted: string[] } {
  const adjusted: string[] = [];
  const walk = (node: unknown, pfad: string): unknown => {
    if (Array.isArray(node)) return node.map((x, i) => walk(x, `${pfad}[${i}]`));
    if (!node || typeof node !== 'object') return node;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      const hier = pfad ? `${pfad}.${k}` : k;
      const typ = (v as { type?: unknown } | null)?.type;
      if (k === 'formatter' && v && typeof v === 'object' && !Array.isArray(v)) {
        const gemeint = typeof typ === 'string' ? FORMAT_GEMEINT[typ] : undefined;
        if (gemeint) {
          adjusted.push(
            `${hier}.type "${String(typ)}" → "${gemeint}" (there is no "${String(typ)}" format; ` +
              `"${gemeint}" without timeStyle shows the date only).`
          );
          out[k] = { ...(v as Record<string, unknown>), type: gemeint };
          continue;
        }
      }
      out[k] = walk(v, hier);
    }
    return out;
  };
  const neu = walk(config, '');
  return { config: adjusted.length > 0 ? neu : config, adjusted };
}

/** G3: fixed paths with the app's own short name → `/${app.APP_SLUG}/…` (only at the start of a value). */
export function sprungzieleRichtigstellen(
  config: unknown,
  appSlug: string | null
): { config: unknown; adjusted: string[] } {
  if (!appSlug) return { config, adjusted: [] };
  const r = eigeneSprungzieleNeutral(config, appSlug);
  if (r.hits === 0) return { config, adjusted: [] };
  const beispiele = r.vorher.slice(0, 3).map((v) => `"${v}"`);
  return {
    config: r.value,
    adjusted: [
      `${r.hits} link target(s) with this app's own slug (${beispiele.join(', ')}${
        r.vorher.length > 3 ? ', …' : ''
      }) now start with "/\${app.APP_SLUG}/" — a fixed slug leads to the old app after an import, ` +
        'copy or rename; the placeholder resolves to the slug the app runs under. Write it that way.',
    ],
  };
}

/** G1: spell out unambiguous `requires` — the rule is in `ergaenzeVoraussetzungen`. */
export function voraussetzungenErgaenzen(
  config: unknown,
  schema: readonly ConfigSchemaField[],
  nur?: (fieldKey: string) => boolean
): { config: unknown; adjusted: string[] } {
  const r = ergaenzeVoraussetzungen(config, schema, nur);
  return {
    config: r.config,
    adjusted: r.ergaenzt.map(
      (e) =>
        `${e.otherKey}: true added — ${e.fieldKey} needs it (config_schema "requires"); it is the ` +
        'default anyway, now it is explicit and check_app has nothing to report.'
    ),
  };
}

/** Reads a (also dotted) path — for “does the call set this field?”. */
function wertAn(config: unknown, pfad: string): unknown {
  let aktuell = config;
  for (const teil of pfad.split('.')) {
    if (typeof aktuell !== 'object' || aktuell === null) return undefined;
    aktuell = (aktuell as Record<string, unknown>)[teil];
  }
  return aktuell;
}

/** What a correction needs: the app's short name and the schema of the element type — one query. */
export async function korrekturGrundlage(
  appId: number,
  elementType: string
): Promise<{ appSlug: string | null; schema: ConfigSchemaField[] }> {
  try {
    const res = await pool.query<{ app_slug: string | null; schema: unknown }>(
      `SELECT (SELECT slug FROM app.application WHERE id = $1) AS app_slug,
              (SELECT COALESCE(jsonb_agg(jsonb_build_object('field_key', field_key,
                                                            'definition', definition)), '[]'::jsonb)
                 FROM app.config_schema WHERE scope = $2) AS schema`,
      [appId, `element.${elementType}`]
    );
    const row = res?.rows?.[0];
    const schema = Array.isArray(row?.schema)
      ? (row.schema as ConfigSchemaField[]).filter(
          (f) =>
            typeof f?.field_key === 'string' && f.definition && typeof f.definition === 'object'
        )
      : [];
    return { appSlug: typeof row?.app_slug === 'string' ? row.app_slug : null, schema };
  } catch (err) {
    // A correction must never topple saving — without a basis, what came is saved.
    logger.warn({ err, appId, elementType }, 'Bau-Korrekturen: Grundlage nicht lesbar');
    return { appSlug: null, schema: [] };
  }
}

/**
 * Correct the input of a call (G2, G3) — for `update_element` the patch, for
 * `add_element` the whole config. Before merging, so that only what was written is touched.
 */
export function eingabeRichtigstellen(
  config: Record<string, unknown>,
  appSlug: string | null
): { config: Record<string, unknown>; adjusted: string[] } {
  const formate = formateRichtigstellen(config);
  const ziele = sprungzieleRichtigstellen(formate.config, appSlug);
  return {
    config: ziele.config as Record<string, unknown>,
    adjusted: [...formate.adjusted, ...ziele.adjusted],
  };
}

/**
 * G1 on the config that is stored. `patch` (for `update_element`): only fields the
 * call itself sets trigger a completion.
 */
export function ergebnisVervollstaendigen(
  config: Record<string, unknown>,
  schema: readonly ConfigSchemaField[],
  patch?: Record<string, unknown>
): { config: Record<string, unknown>; adjusted: string[] } {
  const r = voraussetzungenErgaenzen(
    config,
    schema,
    patch ? (k) => wertAn(patch, k) !== undefined : undefined
  );
  return { config: r.config as Record<string, unknown>, adjusted: r.adjusted };
}
