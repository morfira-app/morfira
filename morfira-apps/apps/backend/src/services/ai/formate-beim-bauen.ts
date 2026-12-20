import {
  formateAusDatenmodell,
  formatHinweisText,
  spaltenTabelle,
  type FormatSpalte,
} from '@morfira/builder-shared';
import { pool } from '../../db/pool.js';
import { logger } from '../../logger.js';
import { loadCollectionSchema } from '../records/record-store.js';

/**
 * Format from the data model when building (ADR 0477).
 *
 * `add_element` and `update_element` use this to save a table the way a human would get it in the editor
 * with “Formate aus dem Datenmodell übernehmen” (apply formats from the data model): every column without a `formatter` whose field the
 * data model of the `record` source knows receives its format (`formateAusDatenmodell`). The
 * result is ordinary, stored configuration — visible in the tool result and in the
 * editor, changeable like any other. At runtime nothing happens.
 *
 * Three rules for `update_element` (columns are replaced as a whole there, ADR 0404):
 * 1. **Only new columns are derived** — a column whose field the table already showed never
 *    silently gets a format added that the call did not ask for.
 * 2. **A format stays if the call sends the column again without `formatter`.** The assistant
 *    does not know the formats that were added on creation; if it sends its columns with a new one
 *    added, it would otherwise silently lose them all (seen that way on the test stack on the first run). The
 *    response names them (`keptFormats`).
 * 3. **`formatter: null` removes a format** — like `null` for the options (ADR 0404). The column is then
 *    stored without `formatter`.
 */

/** What is in the tool result — field → format kind, plus the hints as sentences. */
export interface FormatMeldung {
  added?: Record<string, string>;
  notes?: string[];
}

export interface FormateBeimBauenEingabe {
  appId: number;
  elementType: string;
  /** The config that is to be stored (for `update_element` the merged one). */
  config: Record<string, unknown>;
  dataSource: unknown;
  /**
   * The columns before the call (`update_element`). If given, only columns with a field
   * that did not occur in it yet are derived, and columns sent again keep their format; without
   * it (new element) all are derived.
   */
  vorher?: unknown;
}

export interface FormateBeimBauenErgebnis {
  config: Record<string, unknown>;
  meldung?: FormatMeldung;
  /** Fields whose previous format stayed although the call sent the column without `formatter`. */
  behalten?: string[];
}

type Spalte = FormatSpalte & Record<string, unknown>;

const alsSpalten = (wert: unknown): Spalte[] =>
  (Array.isArray(wert) ? wert : []).filter(
    (s): s is Spalte => typeof s === 'object' && s !== null && !Array.isArray(s)
  );

const feldVon = (s: Spalte): string | null =>
  typeof s.field === 'string' && s.field !== '' ? s.field : null;

/**
 * Rule 2: a column sent again without `formatter` takes over the format of the previous column
 * with the same field — including its alignment, if it names none itself.
 */
function formateErhalten(
  spalten: Spalte[],
  vorher: Spalte[]
): { spalten: Spalte[]; behalten: string[] } {
  const alt = new Map<string, Spalte>();
  for (const s of vorher) {
    const f = feldVon(s);
    if (f && !alt.has(f) && s.formatter !== undefined && s.formatter !== null) alt.set(f, s);
  }
  const behalten: string[] = [];
  const aus = spalten.map((s) => {
    const f = feldVon(s);
    const quelle = f ? alt.get(f) : undefined;
    if (!quelle || s.formatter !== undefined) return s;
    behalten.push(f as string);
    return {
      ...s,
      formatter: quelle.formatter,
      ...(s.align === undefined && quelle.align !== undefined ? { align: quelle.align } : {}),
    };
  });
  return { spalten: aus, behalten };
}

/** Rule 3: `formatter: null` means “no format” and is not stored. */
function ohneNullFormate(spalten: Spalte[]): Spalte[] {
  return spalten.map((s) => {
    if (s.formatter !== null) return s;
    const rest: Spalte = { ...s };
    delete rest.formatter;
    return rest;
  });
}

/** The columns that may be derived: field known, no format, not computed, new. */
function kandidaten(spalten: Spalte[], bekannt: Set<string> | null): Spalte[] {
  return spalten.filter((s) => {
    const f = feldVon(s);
    return (
      f !== null &&
      s.formatter === undefined &&
      (s.computed === undefined || s.computed === null) &&
      (!bekannt || !bekannt.has(f))
    );
  });
}

/**
 * Adds the formats and says what it did. If loading the data model fails, it stays
 * with rules 2 and 3 — a format must never topple saving.
 */
export async function formateBeimBauen(
  e: FormateBeimBauenEingabe
): Promise<FormateBeimBauenErgebnis> {
  const roh = (e.config as Record<string, unknown> | null | undefined)?.['columns'];
  if (e.elementType !== 'table' || !Array.isArray(roh)) return { config: e.config };
  // Only a list of column objects is touched; everything else stays as it came.
  if (!roh.every((s) => typeof s === 'object' && s !== null && !Array.isArray(s))) {
    return { config: e.config };
  }

  const vorher = e.vorher === undefined ? null : alsSpalten(e.vorher);
  let spalten = roh as Spalte[];
  let behalten: string[] = [];
  if (vorher) ({ spalten, behalten } = formateErhalten(spalten, vorher));

  const bekannt = vorher
    ? new Set(vorher.map(feldVon).filter((f): f is string => f !== null))
    : null;
  const offen = kandidaten(spalten, bekannt);
  let meldung: FormatMeldung | undefined;

  const collection = offen.length > 0 ? spaltenTabelle(e.dataSource) : null;
  if (offen.length > 0 && !collection) {
    // A SQL column does not know its field — the assistant learns that the format is up to it.
    if ((e.dataSource as { type?: unknown } | null | undefined)?.type === 'sql') {
      meldung = {
        notes: [
          `${offen.length} column(s) without formatter on an SQL source — the platform cannot ` +
            'tell which data-model field a query column comes from, so set formatter yourself where ' +
            'a column is money, a date, a select (badge with labels) or yes/no.',
        ],
      };
    }
  } else if (collection) {
    let felder;
    try {
      felder = (await loadCollectionSchema(pool, e.appId, collection))?.fields;
    } catch (err) {
      logger.warn(
        { err, appId: e.appId, collection },
        'Formate aus dem Datenmodell: Schema nicht lesbar'
      );
    }
    if (felder && felder.length > 0) {
      const r = formateAusDatenmodell(
        spalten,
        felder,
        bekannt ? { nur: (feld) => !bekannt.has(feld) } : {}
      );
      spalten = r.spalten;
      if (r.ergaenzt.length > 0 || r.hinweise.length > 0) {
        meldung = {
          ...(r.ergaenzt.length > 0
            ? { added: Object.fromEntries(r.ergaenzt.map((x) => [x.feld, x.format])) }
            : {}),
          ...(r.hinweise.length > 0 ? { notes: r.hinweise.map(formatHinweisText) } : {}),
        };
      }
    }
  }

  spalten = ohneNullFormate(spalten);
  const geaendert = JSON.stringify(spalten) !== JSON.stringify(roh);
  return {
    config: geaendert ? { ...e.config, columns: spalten } : e.config,
    ...(meldung ? { meldung } : {}),
    ...(behalten.length > 0 ? { behalten } : {}),
  };
}
