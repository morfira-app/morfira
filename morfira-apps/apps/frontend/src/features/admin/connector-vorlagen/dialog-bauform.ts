/**
 * Shape of the connectors' administration dialogs (ADR 0447 final round N1, ADR 0449): the backdrop
 * does **not** scroll — a centering scroll container pushed the top edge of a tall dialog into the
 * negative, title and origin were unreachable (in the “REST-API” form with “Erweitert” (advanced) at 1440×900
 * −242 to −470 px). The dialog is at most as tall as the window; header and footer stay fixed, only the
 * content in between scrolls (like the enable dialog, ADR 0444). Used by “Aus Vorlage” (from template), the
 * export preview and the “REST-API” and “Datenbank” (database) forms (ADR 0449). Guard: `connector-vorlagen-dialog.test.tsx` (shape).
 */

/** Break long words (URLs, identifiers) instead of bursting the dialog (K3). */
export const umbruch = '[overflow-wrap:anywhere] min-w-0';

export const HUELLE = 'fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-2 sm:p-4';
const DIALOG_BASIS = `bg-surface rounded-xl shadow-2xl w-full flex flex-col max-h-[calc(100dvh-1rem)] sm:max-h-[calc(100dvh-2rem)] ${umbruch}`;
export const DIALOG = `${DIALOG_BASIS} max-w-3xl`;
/** The same shape, narrower — for forms (REST API) and small forms (database). */
export const DIALOG_FORMULAR = `${DIALOG_BASIS} max-w-2xl`;
export const DIALOG_SCHMAL = `${DIALOG_BASIS} max-w-md`;
export const KOPF = 'shrink-0 border-b border-edge px-4 pt-4 pb-3 sm:px-6';
export const INHALT = 'flex-1 min-h-0 overflow-y-auto px-4 py-4 sm:px-6';
/** Messages above the footer: always visible, even when the content is scrolled to the top; many scroll on their own. */
export const MELDUNGEN = 'shrink-0 max-h-40 overflow-y-auto px-4 sm:px-6 empty:hidden';
export const FUSS =
  'shrink-0 border-t border-edge px-4 py-3 sm:px-6 flex flex-wrap justify-end gap-2';
