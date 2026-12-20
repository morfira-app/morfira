/**
 * Put the cursor into an element of the page — after an action (`focusRef`) or via a UI rule
 * (`focus`), ADR 0372.
 *
 * Type-independent: it looks for the shell `[data-ref]` that `ElementWrapper` puts on every element with
 * a name, and in it the first input control — so no building block needs its own code,
 * and a field with a label gets the focus in the field, not on the label. If there is none,
 * the first operable one (button, link). An element in a tab that is not shown is not in the DOM;
 * then nothing happens.
 */

/** Ref names consist of letters, digits and `_` — anything else would be a selector, not a name. */
const REF_NAME = /^[A-Za-z0-9_]+$/;

const EINGABE =
  'input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled]), [contenteditable="true"]';
const BEDIENBAR = 'button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';

/** Focuses the element `refName`; reports whether it found something to focus. */
export function fokussiereElement(refName: string, root: ParentNode = document): boolean {
  if (!REF_NAME.test(refName)) return false;
  const huelle = root.querySelector(`[data-ref="${refName}"]`);
  if (!huelle) return false;
  const ziel =
    (huelle.matches(EINGABE) ? huelle : huelle.querySelector(EINGABE)) ??
    (huelle.matches(BEDIENBAR) ? huelle : huelle.querySelector(BEDIENBAR));
  if (!(ziel instanceof HTMLElement)) return false;
  ziel.focus();
  return true;
}
