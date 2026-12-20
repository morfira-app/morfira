/**
 * The section card (ADR 0479).
 *
 * Until now the data surfaces of a page had no canon: tile, form, calendar and task list each
 * brought their own card (each with slightly different classes), table and chart lay bare on the
 * page background. From appearance generation 2, every data surface stands on the **same** card —
 * surface, border, rounding, shadow and padding from its own tokens (frontend
 * `features/elements/abschnitt.tsx`), whose fallback values are the “sachlich” style; the style
 * control (AP 2.4) assigns the same tokens for “weich” (soft), just differently.
 *
 * This file holds what frontend, backend (help, migration) and tests must understand the same way:
 * **which types** get the card and **when** it applies. Pure, without React.
 */

/**
 * How the card meets the content of a type:
 *
 * - `buendig` — the card wraps the element without padding; the content reaches the edge
 *   (table: header row and rows run across the full width, the bar carries the padding).
 * - `innen` — the card wraps the element with padding (chart, tab).
 * - `eigen` — the element already had a card of its own; it only swaps its surface classes for the
 *   tokens (tile, form, calendar, task list, workflow building blocks). The content stays.
 * - `kacheln` — the tiles of a key-figure group are one card each; the group itself is not.
 */
export type AbschnittBauform = 'buendig' | 'innen' | 'eigen' | 'kacheln';

/**
 * The types that stand on the section card from appearance generation 2, with their build form.
 *
 * Decided per type in ADR 0479 (table “Who gets the surface”). Everything missing here stays in
 * generation 2 as it was in generation 1 — text and header, buttons, links, input fields,
 * containers and dialogs explicitly, the remaining data building blocks until their own look.
 */
export const ABSCHNITTSKARTE_TYPEN: Readonly<Record<string, AbschnittBauform>> = {
  table: 'buendig',
  chart: 'innen',
  tabs: 'innen',
  kpi: 'eigen',
  'record-form': 'eigen',
  calendar: 'eigen',
  'task-list': 'eigen',
  'approval-inbox': 'eigen',
  'workflow-status': 'eigen',
  'workflow-interaction': 'eigen',
  'workflow-trigger': 'eigen',
  'metric-group': 'kacheln',
  // ADR 0495: from the exception list, with tone and accent.
  status: 'eigen',
  progress: 'eigen',
  timeline: 'eigen',
};

/** The key on the element with which the card is deselected (`false`); without a value it applies. */
export const ABSCHNITTSKARTE_FELD = 'sectionCard';

/** From this appearance generation the card applies (ADR 0474). */
export const ABSCHNITTSKARTE_AB_GENERATION = 2;

export function abschnittBauform(typ: string): AbschnittBauform | null {
  return Object.prototype.hasOwnProperty.call(ABSCHNITTSKARTE_TYPEN, typ)
    ? ABSCHNITTSKARTE_TYPEN[typ]!
    : null;
}

/**
 * Does this element carry the section card?
 *
 * - only from generation 2 and only for the types in {@link ABSCHNITTSKARTE_TYPEN},
 * - not if the element deselects it (`sectionCard: false`),
 * - not **inside a surface** — no card in the card: the children of a tab with a card, of a dialog,
 *   of a form container (`form`), of an assistant (`wizard`) or of a container with its own
 *   background or border already stand on a surface. A plain container is transparent; its
 *   children get their card as in the grid.
 * - not for a table as cards (`options.cards`) — there every row is already a card, and cards on a
 *   white card would lose their edge.
 */
export function abschnittskarteAktiv(arg: {
  typ: string;
  config: Record<string, unknown> | null | undefined;
  generation: number;
  innerhalbFlaeche: boolean;
}): boolean {
  if (arg.generation < ABSCHNITTSKARTE_AB_GENERATION) return false;
  if (abschnittBauform(arg.typ) === null) return false;
  if (arg.innerhalbFlaeche) return false;
  const config = arg.config ?? {};
  if (config[ABSCHNITTSKARTE_FELD] === false) return false;
  if (arg.typ === 'table') {
    const options = config['options'] as Record<string, unknown> | undefined;
    if (options?.['cards'] === true) return false;
  }
  return true;
}

/**
 * Does a container have a surface of its own? Then its children already stand on a background and
 * get no card — a plain container (arrangement only) is transparent.
 */
export function containerHatFlaeche(config: Record<string, unknown> | null | undefined): boolean {
  const c = config ?? {};
  const gesetzt = (v: unknown) => typeof v === 'string' && v.trim() !== '' && v.trim() !== 'none';
  return gesetzt(c['background']) || gesetzt(c['border']);
}
