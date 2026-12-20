/**
 * Which column of a table yields first to the detail row on a narrow screen —
 * `responsivePriority`, **higher number yields first** (ADR 0494, A9; revised with ADR 0501, GL8).
 *
 * One source for two consumers: the table's runtime (default from look generation 2 when the
 * configuration names no rank) and `generate_crud_page`, which gives every column except the first a
 * rank (GL11). Pure and without dependencies.
 *
 * **What the "Grünwerk" demo run showed (GL8):** The first version (A9) ranked only by format —
 * status, then amounts, then text. On the tablet, for the offers, number, status and amounts stayed,
 * but not **who** the offer is for; for the maintenance appointments the "Kolonne" column, in which
 * assignment happens, was missing. Besides its identifier, a list almost always carries a column that names the row
 * (customer, designation, foreman) — it matters more to a human than an amount. Hence now:
 *
 * 1. Status badges, **editable** columns (work is done on the device there) and the **naming**
 *    column (the first text column after the first column that is not an identifier) — rank 1.
 * 2. Amounts, quantities, percent, progress — rank 2.
 * 3. Further text, highlighting — rank 3; a reference text (`…_label`) stays ahead of it (2).
 * 4. Date and time — rank 4. 5. References/symbols — 5. 6. Identifiers (`…nr`, `nummer`, `…_id`, `code`)
 *    and technical formats — 6: a second number next to the first column says little on the tablet.
 *
 * At equal rank the column further to the right yields first (`rank × 100 + position`). The first column
 * always stays (it names the row), and so do frozen columns (`frozen`).
 */

const FORMAT_RANG: Readonly<Record<string, number>> = {
  badge: 1,
  traffic: 1,
  money: 2,
  number: 2,
  percent: 2,
  progress: 2,
  highlight: 3,
  datetime: 4,
  relativeTime: 4,
  link: 5,
  downloadLink: 5,
  tickCross: 5,
  star: 5,
  color: 5,
  image: 5,
  shortId: 6,
  rownum: 6,
  bytes: 6,
  duration: 6,
};
/** Column without a format: plain text. */
const TEXT_RANG = 3;
const VERWEIS_RANG = 2;
const KENNUNG_RANG = 6;

/** Field names that carry an identifier: `kundennr`, `artikel_nr`, `nummer`, `record_key`, `code`. */
const KENNUNG = /(?:nr|_no|nummer|_id|_key|^id|^key|code|kennung)$/i;

export interface RangSpalte {
  field: string;
  formatter?: { type: string } | undefined;
  frozen?: string | undefined;
  /** Cell editing (`edit`) — if set, it means: work is done in this column. */
  edit?: unknown;
}

/** Is the column an identifier (by its field name)? */
export function istKennungsSpalte(field: string): boolean {
  return KENNUNG.test(field);
}

/** The base rank of a column (without position) — `benennend` comes from the caller. */
function grundRang(s: RangSpalte, benennend: boolean): number {
  const typ = s.formatter?.type;
  const bearbeitbar = s.edit !== undefined && s.edit !== null && s.edit !== false;
  if (typ === 'badge' || typ === 'traffic' || bearbeitbar || benennend) return 1;
  if (typ) return FORMAT_RANG[typ] ?? TEXT_RANG;
  if (istKennungsSpalte(s.field)) return KENNUNG_RANG;
  if (/_label$/.test(s.field)) return VERWEIS_RANG;
  return TEXT_RANG;
}

/**
 * Default for `responsivePriority` per column (key = `field`). First and frozen columns get
 * no rank — they never yield. Fewer than two columns: nothing to decide.
 */
export function vorgabeRangfolge(spalten: readonly RangSpalte[]): Record<string, number> {
  if (spalten.length < 2) return {};
  const benennendeIndex = spalten.findIndex(
    (s, i) => i > 0 && !s.frozen && !s.formatter && !istKennungsSpalte(s.field)
  );
  const rang: Record<string, number> = {};
  spalten.forEach((s, i) => {
    if (i === 0 || s.frozen) return;
    rang[s.field] = grundRang(s, i === benennendeIndex) * 100 + i;
  });
  return rang;
}

/**
 * Ranks for a table in which **some** columns carry their own rank (GL11, from generation 2):
 * the others yield as well — but only **after** all ranked ones, in the order of the default.
 * Before, a column without a rank never yielded, and a master-data list with four ranked of eleven columns
 * ran 700 px wide on the tablet. Whatever someone ranked still yields first and in their order.
 *
 * Return: only the columns **without** their own rank (`field` → rank below every own one).
 */
export function ergaenzendeRangfolge(
  spalten: readonly (RangSpalte & { responsivePriority?: number | undefined })[]
): Record<string, number> {
  const eigene = spalten
    .map((s) => s.responsivePriority)
    .filter((r): r is number => typeof r === 'number');
  if (eigene.length === 0) return vorgabeRangfolge(spalten);
  const boden = Math.min(...eigene);
  const vorgabe = vorgabeRangfolge(spalten);
  const groesste = Math.max(0, ...Object.values(vorgabe));
  const aus: Record<string, number> = {};
  for (const s of spalten) {
    const v = vorgabe[s.field];
    if (typeof s.responsivePriority === 'number' || v === undefined) continue;
    // Below the smallest own rank — and among themselves like the default (higher yields first).
    aus[s.field] = boden - 1 - (groesste - v);
  }
  return aus;
}
