/**
 * Back and forward in the notebook (ADR 0523).
 *
 * No second stack next to the browser's, but a **label** on its entries: the router
 * numbers every entry (`__TSR_index`), and the element remembers per number which page and
 * which section was open there. ← and → call the browser history; because the element reads its page
 * from the address, there is only **one** history, and the two cannot drift apart.
 * A button is active only if the neighboring entry is a notebook entry — so ← never leads
 * out of the notebook.
 */

export interface VerlaufEintrag {
  /** Open page; `null` = the page list without an open page. */
  note: string | null;
  /** Chosen section; `null` = top level. */
  section: string | null;
}

/** Number of the browser entry → what was open there in the notebook. */
export type Verlauf = Readonly<Record<number, VerlaufEintrag>>;

/** The kinds of movement of the history library, plus `LOAD` for the mounting of the element. */
export type Bewegung = 'PUSH' | 'REPLACE' | 'BACK' | 'FORWARD' | 'GO' | 'LOAD';

/** Nobody needs more entries to page back; the session storage stays small. */
export const MAX_EINTRAEGE = 200;

/**
 * Record the entry at number `index`. A PUSH cuts off everything behind it — the browser has
 * discarded the forward branch at the same moment, and a lingering entry would promise “forward” to a page
 * that no longer exists in the history.
 */
export function merke(
  v: Verlauf,
  index: number,
  eintrag: VerlaufEintrag,
  bewegung: Bewegung
): Verlauf {
  const alt = v[index];
  if (bewegung !== 'PUSH' && alt && alt.note === eintrag.note && alt.section === eintrag.section)
    return v;
  const neu: Record<number, VerlaufEintrag> = {};
  for (const [k, e] of Object.entries(v)) {
    const n = Number(k);
    if (bewegung === 'PUSH' && n > index) continue;
    neu[n] = e;
  }
  neu[index] = eintrag;
  const nummern = Object.keys(neu)
    .map(Number)
    .sort((a, b) => a - b);
  for (const n of nummern.slice(0, Math.max(0, nummern.length - MAX_EINTRAEGE))) delete neu[n];
  return neu;
}

/**
 * The element leaves the app's page. How, it does not know: if a new entry led out, the
 * browser discarded everything behind it — and if the person later comes back through another new
 * entry, the old numbers would stand for foreign pages. That is why everything behind the
 * current entry is dropped; at worst that costs a “forward”, never a wrong “back”.
 */
export function verlassen(v: Verlauf, index: number): Verlauf {
  const neu: Record<number, VerlaufEintrag> = {};
  for (const [k, e] of Object.entries(v)) if (Number(k) <= index) neu[Number(k)] = e;
  return neu;
}

export const kannZurueck = (v: Verlauf, index: number) => v[index - 1] !== undefined;
export const kannVor = (v: Verlauf, index: number) => v[index + 1] !== undefined;

/** Storage per page of the app and element: survives reloading, not signing out (like the draft). */
export const verlaufSchluessel = (pfad: string, elementId: number) =>
  `morfira-notebook-verlauf:${pfad}:${elementId}`;

/** Read the stored history — what does not fit is dropped, instead of disturbing the element. */
export function verlaufLesen(roh: string | null): Verlauf {
  if (!roh) return {};
  let daten: unknown;
  try {
    daten = JSON.parse(roh);
  } catch {
    return {};
  }
  if (!daten || typeof daten !== 'object' || Array.isArray(daten)) return {};
  const out: Record<number, VerlaufEintrag> = {};
  for (const [k, e] of Object.entries(daten as Record<string, unknown>)) {
    const n = Number(k);
    if (!Number.isInteger(n) || n < 0 || !e || typeof e !== 'object') continue;
    const { note, section } = e as Record<string, unknown>;
    if (note !== null && typeof note !== 'string') continue;
    if (section !== null && typeof section !== 'string') continue;
    out[n] = { note, section };
  }
  return out;
}
