import type { ContextTree } from '@morfira/types';

/**
 * **The open record** — what the “Mein Assistent” (My assistant) bar takes along on sending
 * (ADR 0557), for questions like “What about this order?”.
 *
 * The page registers a **reader**, not a value — like the diagnostics' context reader (ADR 0141):
 * a selection changes with every click, it is asked only when the person sends something.
 *
 * A record is open only if it is **unambiguous**:
 *
 * - Exactly one table of the page has exactly one row selected, and it carries a `record_key`.
 *   The table is named if the element has it as its source (`record`); not for a query.
 * - Otherwise the parameter `record_key` of the address (a detail page with `?record_key=…`).
 * - Otherwise none. Two selections (order and position) are no answer — no guessing.
 *
 * The server believes none of it unchecked: it takes the key only for a page that the
 * person sees, and the table only if they may read it.
 */

export interface OffenerDatensatz {
  /** The page on which the reader was registered — the bar compares it with its location. */
  seite: string;
  datensatz: string;
  tabelle?: string;
}

const schluessel = (v: unknown): string =>
  typeof v === 'string' && v.trim() !== '' && v.length <= 100 && !/[\r\n]/.test(v) ? v.trim() : '';

/** Pure: the open record from the context tree of a page, or `null`. */
export function datensatzAus(
  tree: Pick<ContextTree, 'page' | 'params'>,
  tabelleJeRef: ReadonlyMap<string, string>
): Omit<OffenerDatensatz, 'seite'> | null {
  const auswahl: Array<Omit<OffenerDatensatz, 'seite'>> = [];
  for (const [ref, wert] of Object.entries(tree.page?.elements ?? {})) {
    if (wert?._type !== 'table' || !Array.isArray(wert.selectedRows)) continue;
    if (wert.selectedRows.length !== 1) continue;
    const zeile = wert.selectedRows[0] as Record<string, unknown> | null;
    const key = schluessel(zeile?.['record_key']);
    if (!key) continue;
    const tabelle = tabelleJeRef.get(ref);
    auswahl.push(tabelle ? { datensatz: key, tabelle } : { datensatz: key });
  }
  if (auswahl.length === 1) return auswahl[0]!;
  if (auswahl.length > 1) return null;
  const ausAdresse = schluessel(tree.params?.['record_key']);
  return ausAdresse ? { datensatz: ausAdresse } : null;
}

let leser: (() => OffenerDatensatz | null) | null = null;

/** Registers the reader of the open page; what comes back is the deregistration (of its own entry only). */
export function registerDatensatzLeser(fn: () => OffenerDatensatz | null): () => void {
  leser = fn;
  return () => {
    if (leser === fn) leser = null;
  };
}

/** The open record of the page `seite` — `null` if none is unambiguously open there. */
export function offenerDatensatz(seite: string | undefined): OffenerDatensatz | null {
  if (!seite || !leser) return null;
  try {
    const d = leser();
    return d && d.seite === seite ? d : null;
  } catch {
    return null;
  }
}
