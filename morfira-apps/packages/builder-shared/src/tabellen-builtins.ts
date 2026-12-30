/**
 * The standard actions of the table (ADR 0070) by key and place — the one list that browser and
 * server read.
 *
 * The browser registers the actions themselves (`builtin-actions-record.ts`, with their write path);
 * the server only needs to know which keys exist and where they may stand. Until finding BA19 it did
 * not know that at all: the assistant invented a bulk-delete key for `headerActions`, the build tool
 * saved it silently, and the button never appeared. A frontend test holds the registry against this
 * list, so that a new standard action cannot be missing here.
 */

/** The places in the table where a standard action is chosen (`BuiltinActionSlot` in the browser). */
export type TabellenBuiltinSlot = 'row' | 'header' | 'cell-save' | 'add-row' | 'row-reorder';

/** Every shipped standard action with the places where it is offered. */
export const TABELLEN_BUILTINS: Readonly<Record<string, readonly TabellenBuiltinSlot[]>> = {
  record_delete: ['row'],
  record_delete_selected: ['header'],
  record_duplicate: ['row'],
  record_save_cell: ['cell-save'],
  record_create: ['add-row'],
  record_reorder: ['row-reorder'],
};

/** The keys of the standard actions offered at this place. */
export function tabellenBuiltinsFuer(slot: TabellenBuiltinSlot): string[] {
  return Object.entries(TABELLEN_BUILTINS)
    .filter(([, slots]) => slots.includes(slot))
    .map(([key]) => key);
}

/** The action lists of a table and the place their entries stand at. */
const AKTIONS_LISTEN = { rowActions: 'row', headerActions: 'header' } as const;

export type TabellenAktionsListe = keyof typeof AKTIONS_LISTEN;

/** A table action entry the table cannot execute. */
export type TabellenAktionsProblem =
  | {
      art: 'builtin_unbekannt' | 'builtin_falscher_platz';
      liste: TabellenAktionsListe;
      index: number;
      builtin: string;
      /** The keys valid at this place. */
      erlaubt: string[];
    }
  | { art: 'action_id_ungueltig'; liste: TabellenAktionsListe; index: number; actionId: unknown };

/**
 * Checks the `rowActions`/`headerActions` of a table's `options`: unknown standard actions, standard
 * actions in the wrong place, `actionId` that is no whole number. Returns the problems and the
 * referenced action ids — whether these exist, only the caller with its database can say.
 *
 * Only `builtin` and `actionId` are looked at; every other field of an entry (`type`, `label`,
 * `params`, …) is not this check's business. A `builtin` beats an `actionId` set at the same time
 * (`isBuiltinTarget`) — a stale id next to it is therefore not checked.
 */
export function pruefeTabellenAktionen(options: unknown): {
  probleme: TabellenAktionsProblem[];
  actionIds: number[];
} {
  const probleme: TabellenAktionsProblem[] = [];
  const actionIds = new Set<number>();
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    return { probleme, actionIds: [] };
  }
  for (const [liste, slot] of Object.entries(AKTIONS_LISTEN) as Array<
    [TabellenAktionsListe, TabellenBuiltinSlot]
  >) {
    const eintraege = (options as Record<string, unknown>)[liste];
    if (!Array.isArray(eintraege)) continue;
    eintraege.forEach((eintrag: unknown, index) => {
      if (!eintrag || typeof eintrag !== 'object' || Array.isArray(eintrag)) return;
      const { builtin, actionId } = eintrag as Record<string, unknown>;
      if (typeof builtin === 'string' && builtin !== '') {
        const slots = TABELLEN_BUILTINS[builtin];
        if (!slots || !slots.includes(slot)) {
          probleme.push({
            art: slots ? 'builtin_falscher_platz' : 'builtin_unbekannt',
            liste,
            index,
            builtin,
            erlaubt: tabellenBuiltinsFuer(slot),
          });
        }
        return;
      }
      if (actionId === undefined || actionId === null) return;
      if (typeof actionId === 'number' && Number.isInteger(actionId) && actionId > 0) {
        actionIds.add(actionId);
      } else {
        probleme.push({ art: 'action_id_ungueltig', liste, index, actionId });
      }
    });
  }
  return { probleme, actionIds: [...actionIds] };
}
