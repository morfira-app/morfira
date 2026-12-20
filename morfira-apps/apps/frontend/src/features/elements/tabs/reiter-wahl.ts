/**
 * Choose tabs from outside and count tabs (ADR 0483) — pure, so the rules can be tested without a DOM.
 */

export interface ReiterDef {
  label: string;
  /** Element IDs of this tab, in display order. */
  children?: number[];
  /** Identifier for the address (`#<urlKey>=<key>`); without it the position applies, from 1. */
  key?: string;
  /**
   * Counter next to the label (from look generation 2): `true` = rows of the first element with a
   * data source in this tab; a text = value from the page (`${page.elements.kennzahlen.value.n}`).
   */
  count?: boolean | string;
  /**
   * Tone of the counter (ADR 0484): `kritisch`, `warnung`, `gut`, `info` — colors the badge as long
   * as the counter shows more than 0. Neutral without it.
   */
  countTone?: string;
}

/** The identifier under which a tab appears in the address: `key`, otherwise the position from 1. */
export function reiterKennung(tab: Pick<ReiterDef, 'key'>, index: number): string {
  const key = typeof tab.key === 'string' ? tab.key.trim() : '';
  return key !== '' ? key : String(index + 1);
}

/**
 * Which tab is meant by this value? First the identifier (`key`), then — only if no identifier
 * reads that way — the position from 1. Unknown values yield `null`: the tab stays where it is,
 * instead of silently jumping to the first one.
 */
export function reiterIndex(
  tabs: readonly Pick<ReiterDef, 'key'>[],
  wert: string | null
): number | null {
  if (wert === null) return null;
  const gesucht = wert.trim();
  if (gesucht === '') return null;
  const nachKennung = tabs.findIndex(
    (t) => typeof t.key === 'string' && t.key.trim() !== '' && t.key.trim() === gesucht
  );
  if (nachKennung >= 0) return nachKennung;
  if (/^\d+$/.test(gesucht)) {
    const n = Number(gesucht);
    if (n >= 1 && n <= tabs.length) return n - 1;
  }
  return null;
}

/** What the counter of a tab shows — or `null` if it does not (yet) know anything certain. */
export interface ZeilenQuelle {
  /** Does the element have a data source? */
  hatQuelle: (id: number) => boolean;
  /** The element's rows — `undefined` as long as they are not loaded. */
  zeilen: (id: number) => readonly unknown[] | undefined;
  /** Has its source failed? */
  gescheitert: (id: number) => boolean;
  /** Did its source cut off at a limit (ADR 0307)? Then the limit. */
  gekappt: (id: number) => number | undefined;
}

/**
 * The row count of a tab: that of the **first** child with a data source. What is counted are the
 * rows of the page load or of the last reload — the same ones the element shows before anyone
 * filters in it. A tab that is not open loads nothing for it: when loading, the server resolves
 * every source of the page, also those of the hidden tabs (`initialData`).
 *
 * `null` (no counter): no child with a source, rows not there yet (deferred source, ADR 0097),
 * source failed — a wrong zero would be worse than no number. Capped: the limit with `+`.
 */
export function reiterZeilenzahl(
  kinder: readonly number[],
  quelle: ZeilenQuelle
): { anzahl: number; mehr: boolean } | null {
  const id = kinder.find((k) => quelle.hatQuelle(k));
  if (id === undefined) return null;
  if (quelle.gescheitert(id)) return null;
  const zeilen = quelle.zeilen(id);
  if (zeilen === undefined) return null;
  const grenze = quelle.gekappt(id);
  return { anzahl: zeilen.length, mehr: grenze !== undefined };
}
