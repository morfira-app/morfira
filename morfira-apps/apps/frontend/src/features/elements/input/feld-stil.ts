/**
 * The look of an input field — one source for text, number, selection, date, period and
 * multi-selection (ADR 0371).
 *
 * The six building blocks each copied the same class chain on their own, and it had already
 * drifted apart: text and number had a font color, the others did not. And because none of them
 * named the line height, a `<select>` took the browser's (`normal`) and stood 1 px taller than the
 * text field next to it on the page “Bücher”. `leading-5` aligns the text fields — but Chrome
 * ignores the line height of a single-line `<select>` and forces `normal` (measured: 39 px
 * despite `leading-5`). That is why single-line fields additionally carry a fixed height.
 */
export const FELD_KLASSE =
  'px-3 py-2 leading-5 border border-gray-300 dark:border-gray-600 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100';

/** Single-line fields (text, number, selection, date): fixed height 38 px = 2.375 rem. */
export const FELD_EINZEILIG = `${FELD_KLASSE} h-9.5`;
