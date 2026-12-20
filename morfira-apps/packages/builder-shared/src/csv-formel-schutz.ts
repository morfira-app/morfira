/**
 * Protection against formula injection in CSV exports (ADR 0173, OWASP “CSV Injection”).
 *
 * A CSV cell that begins with `=`, `+`, `-` or `@` makes a spreadsheet execute it as a **formula**
 * on opening — `=HYPERLINK("https://…";"Hier klicken")` or a DDE call from a record that somebody
 * created through a form. Tab and carriage return at the start count too, because Excel skips
 * them on import and the following character is at the start again.
 *
 * Neutralized, following OWASP, with a prepended `'`: the spreadsheet then reads the cell as text.
 * That visibly changes the content — so **only** for a dangerous start.
 *
 * **Numbers stay numbers.** `-5`, `+3,5` or `-1.234,56 €` are no attack but the normal case of an
 * accounting list; a `'` in front would turn every negative number into text, and sums in the
 * sheet would no longer add up. Exempt is therefore a cell that consists **only** of sign, digits,
 * separator and space characters and at most one unit character at the end — no formula can be
 * written in that (it would need letters, parentheses or a second operator).
 */

const GEFAEHRLICHER_ANFANG = /^[=+\-@\t\r\n]/;

/** Sign, digits with `.`/`,`/space grouping, optionally exponent and unit. */
const NUR_ZAHL = /^[+-]?(?:\d[\d.,\s ]*|[.,]\d+)(?:[eE][+-]?\d+)?\s?[%€$£]?$/;

/**
 * Returns the cell text, with a prepended `'` for a dangerous start. Pure numbers (also as text,
 * also formatted) stay unchanged.
 */
export function neutralizeCsvFormula(text: string): string {
  if (!GEFAEHRLICHER_ANFANG.test(text)) return text;
  if (NUR_ZAHL.test(text)) return text;
  return `'${text}`;
}
