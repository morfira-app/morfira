/**
 * The border of a control from look generation 2 — input field, selection, date (ADR 0495, B1) and
 * the restrained second action in the page header (ADR 0488).
 *
 * WCAG 2.1 AA, 1.4.11 (“Kontrast von Nicht-Text-Inhalten”, non-text contrast) demands 3:1 against the adjacent surface for the contour by which
 * a control is recognized. `--edge-strong` (step 300 light, 600 dark)
 * reaches only about 1.47:1 in light — an empty input field on a white card was barely recognizable as a field.
 * Step 500 of the neutral series is the first that reaches 3:1 against card **and** page background in all four series, both styles and both
 * schemes (guard `stil.test.ts`, `bedienelementRand`).
 * In the frontend step 500 is called `--content-subtle` in light, `--content-faint` in dark — two tokens, one value.
 *
 * The class is written out here because Tailwind only finds literal classes.
 */
export const BEDIENELEMENT_RAND =
  'border-[color:var(--content-subtle)] dark:border-[color:var(--content-faint)]';
