import {
  auswahlFelderMitKennungen,
  collectOberflaechenHinweise,
  kennungsFeldFix,
  oberflaechenRang,
  oberflaechenRegel,
  type FormatFeld,
  type OberflaechenElement,
  type OberflaechenKontext,
  type OberflaechenLayouts,
} from '@morfira/builder-shared';

/**
 * The surface linter in `check_app` (ADR 0486). The rules live as pure code in
 * `@morfira/builder-shared` (`collectOberflaechenHinweise`); this file only covers how `check_app` tells
 * them to the agent: under `surface`, **grouped by rule** (ADR 0491), app-wide under `dataModel`. Level
 * **hint** like `menu` (ADR 0480): it does not count toward `totalProblems` and does not run in the
 * self-repair.
 *
 * **Why grouped:** Elektro got 43 hints on eleven pages, each with its own `fix` sentence — the same
 * sentence about the empty text thirteen times, with a changing element name. As a list per page that
 * reads like 43 tasks; by rule it is eight, each with **one** way forward, the count, the locations and
 * the item in the `design.feinschliff` guide. The most important rules come first
 * ({@link oberflaechenRang}).
 */

/** One location of a rule: page, element and the details (columns, target …). */
export interface OberflaechenFundstelle {
  page: string;
  elementId?: number;
  messageParams: Record<string, string | number>;
}

/** One finding of the linter with its page — the raw form before grouping. */
export interface SeitenHinweis extends OberflaechenFundstelle {
  messageKey: string;
}

/** A rule with all its locations — this is how the assistant reads it in `check_app`. */
export interface OberflaechenRegelGruppe {
  messageKey: string;
  count: number;
  /** The item of the design help where the rule is listed (`design.feinschliff #4`). */
  guide: string;
  fix: string;
  at: OberflaechenFundstelle[];
  /** "… and n more …" — set when there are more locations than `at` shows. */
  more?: string;
}

export interface OberflaechenAusgabe {
  /** All hints together — including those behind `more`. */
  hints: number;
  rules: OberflaechenRegelGruppe[];
}

/**
 * At most this many locations per rule. Elektro has thirteen lists without an empty text; twelve names
 * in a row nobody reads as a task any more. What lies beyond that is listed with count and pages under
 * `more` — nothing is cut off without saying so.
 */
export const FUNDSTELLEN_HOECHSTENS = 8;

/** The fields per table from `application_record_schema.fields` — unknown shapes are dropped. */
export function felderJeTabelle(
  zeilen: ReadonlyArray<{ collection: string; fields: unknown }>
): Map<string, FormatFeld[]> {
  const aus = new Map<string, FormatFeld[]>();
  for (const z of zeilen) {
    const felder = Array.isArray(z.fields) ? (z.fields as unknown[]) : [];
    aus.set(
      z.collection,
      felder.filter(
        (f): f is FormatFeld =>
          !!f && typeof f === 'object' && typeof (f as { name?: unknown }).name === 'string'
      )
    );
  }
  return aus;
}

/** The key field per table, `null` for a table without one — for the rule on technical keys (ADR 0639). */
export function keyFieldsByTable(
  rows: ReadonlyArray<{ collection: string; key_field?: string | null }>
): Map<string, string | null> {
  return new Map(rows.map((r) => [r.collection, r.key_field ? r.key_field : null]));
}

/** The hints of one page, each with its address — empty when there is nothing to say. */
export function seitenHinweise(
  slug: string,
  elemente: readonly OberflaechenElement[],
  layouts: OberflaechenLayouts,
  kontext: OberflaechenKontext
): SeitenHinweis[] {
  return collectOberflaechenHinweise(elemente, layouts, kontext).map((h) => ({
    page: slug,
    messageKey: h.messageKey,
    ...(typeof h.targetId === 'number' ? { elementId: h.targetId } : {}),
    messageParams: h.messageParams ?? {},
  }));
}

/**
 * The hints of all pages grouped by rule, the most important rules first; within a rule in page
 * order. `null` when there are none.
 */
export function gruppiereOberflaeche(
  hinweise: readonly SeitenHinweis[],
  hoechstens = FUNDSTELLEN_HOECHSTENS
): OberflaechenAusgabe | null {
  if (hinweise.length === 0) return null;
  const jeRegel = new Map<string, SeitenHinweis[]>();
  for (const h of hinweise) jeRegel.set(h.messageKey, [...(jeRegel.get(h.messageKey) ?? []), h]);
  const rules = [...jeRegel.entries()]
    .sort(([a], [b]) => oberflaechenRang(a) - oberflaechenRang(b))
    .map(([messageKey, alle]) => {
      const regel = oberflaechenRegel(messageKey);
      const at = alle.slice(0, hoechstens).map(({ page, elementId, messageParams }) => ({
        page,
        ...(elementId !== undefined ? { elementId } : {}),
        messageParams,
      }));
      const rest = alle.slice(hoechstens);
      const seiten = [...new Set(rest.map((h) => h.page))];
      return {
        messageKey,
        count: alle.length,
        guide: regel?.leitfaden ?? 'design.feinschliff',
        fix: regel?.fix ?? '',
        at,
        ...(rest.length > 0
          ? {
              more: `… and ${rest.length} more on ${seiten.length === 1 ? 'page' : 'pages'} ${seiten.join(', ')} — call check_app with pages: [${seiten.map((p) => `"${p}"`).join(', ')}] to list them.`,
            }
          : {}),
      };
    });
  return { hints: hinweise.length, rules };
}

/** App-wide: select fields that store identifiers (E7, level 1). */
export function datenmodellHinweise(felder: ReadonlyMap<string, readonly FormatFeld[]>) {
  return auswahlFelderMitKennungen(felder).map((f) => ({
    severity: 'info' as const,
    messageKey: 'problems.dataSelectCodes',
    messageParams: { collection: f.collection, field: f.feld, values: f.werte.join(', ') },
    fix: kennungsFeldFix(f),
  }));
}

/**
 * The accompanying sentence — it sits where the agent reads the list (like `menuNote`) and is thus the
 * last text before its next turn (lesson from ADR 0122): what to do is stated here, not in the prompt.
 */
export const OBERFLAECHE_NOTE =
  'Finishing hints about how the pages LOOK, not errors (not counted in totalProblems, never part of self-repair): under `surface` grouped by rule, most important first — each rule with ONE fix, its places (`at`, details in messageParams) and its point in the checklist (`guide`, read it with get_config_help "design.feinschliff"); `dataModel` and `menu` belong to the same checklist. Before you finish a build, work through the rules on pages of this request, top down. A hint you deliberately leave is fine — say why in one sentence, do not loop over them, and do not change pages outside the request.';
