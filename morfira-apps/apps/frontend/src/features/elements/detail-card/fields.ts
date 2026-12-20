/**
 * The field list of the detail card — in every notation that occurs in existing data (ADR 0126).
 *
 * The card expected `[{ column, label }]`. Two agent runs wrote two other forms, and
 * both are understandable:
 *
 *  - `["nr", "titel"]` — the shortest form one would expect;
 *  - `[{ field: "title" }]` — the notation of the **table**, which stands in the same context and
 *    calls its columns `field`/`title`.
 *
 * Two further runs brought two further forms: `[{ key: "title" }]` and `[{ name: "title" }]`
 * (ADR 0127). That makes four notations for the same specification — that is no longer a series of
 * slips, but proof that the specification has **no obvious name**.
 *
 * That two elements of the same application name the same thing differently is the actual
 * reason for both failed attempts. Unifying the naming afterwards would mean rewriting every
 * existing configuration; teaching the card to read both costs ten lines.
 *
 * **Why tolerance is right here and not for `children`:** Here every form maps unambiguously to
 * the same intent. For `children` (ID or ref name?) guessing would be dangerous — there
 * rejection belongs (ADR 0124).
 */

export interface FieldDef {
  column: string;
  label?: string;
  /**
   * Cell format as in the table (O7/O9).
   *
   * Without it, “Datenbank: true” stood in the system-health card — the raw value from the response.
   * Taking the same formats as in the table is the only choice that does not open a second
   * format world.
   */
  formatter?: { type: string; params?: Record<string, unknown> };
}

/** An entry of the field list, as it can stand in a stored config. */
type RohesFeld =
  | string
  | {
      column?: unknown;
      field?: unknown;
      key?: unknown;
      name?: unknown;
      label?: unknown;
      title?: unknown;
      formatter?: unknown;
    };

/** The names under which a column name can occur — in this order of precedence. */
const SPALTEN_NAMEN = ['column', 'field', 'key', 'name'] as const;

/**
 * Normalizes the field list. Entries without a recognizable column name drop out — an empty
 * label next to an empty value would be worse than one row less.
 */
export function normalizeFields(roh: unknown): FieldDef[] {
  if (!Array.isArray(roh)) return [];
  const out: FieldDef[] = [];
  for (const eintrag of roh as RohesFeld[]) {
    if (typeof eintrag === 'string') {
      if (eintrag.trim() !== '') out.push({ column: eintrag });
      continue;
    }
    if (!eintrag || typeof eintrag !== 'object') continue;
    // The own notation first, then that of the table, then what agents otherwise wrote.
    const werte = eintrag as Record<string, unknown>;
    const spalte = SPALTEN_NAMEN.map((n) => werte[n]).find(
      (v): v is string => typeof v === 'string' && v.trim() !== ''
    );
    if (spalte === undefined) continue;
    const beschriftung = typeof werte['label'] === 'string' ? werte['label'] : werte['title'];
    const fmt = werte['formatter'];
    out.push({
      column: spalte,
      ...(typeof beschriftung === 'string' && beschriftung !== '' ? { label: beschriftung } : {}),
      ...(fmt && typeof fmt === 'object' && typeof (fmt as { type?: unknown }).type === 'string'
        ? { formatter: fmt as NonNullable<FieldDef['formatter']> }
        : {}),
    });
  }
  return out;
}
