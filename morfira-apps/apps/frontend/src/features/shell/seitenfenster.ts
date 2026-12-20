/**
 * The window of the assistants sliding in from the right (admin assistant, user assistant) — the
 * Klassen an **einer** Stelle (ADR 0495).
 *
 * Closed, the window stays mounted and stands shifted to the right by its width beside the
 * screen (the conversation survives collapsing). Its shadow (`shadow-2xl`: 50 px blur,
 * −12 px spread) reached about 38 px **into** the screen — the gray gradient at the right
 * edge of every page, clearly visible over the content on a tablet (seen on all tablet photos of the
 * App-Optik, 2026-11-20). The shadow therefore belongs only to the open window.
 *
 * A bug, not design: applies in every appearance generation and in the Administration.
 */
export function seitenfensterKlasse(offen: boolean): string {
  return [
    'fixed top-0 right-0 z-50 flex h-full w-full max-w-md flex-col bg-white',
    'border-l border-gray-200 transition-transform duration-300 dark:border-gray-700 dark:bg-gray-800',
    offen ? 'translate-x-0 shadow-2xl' : 'translate-x-full shadow-none',
  ].join(' ');
}
