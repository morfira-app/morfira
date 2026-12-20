/**
 * **One measure for all page headers** (ADR 0478, ADR 0482).
 *
 * The platform's page title (from appearance generation 2 above a page without a header) and the
 * element “Seitenkopf” (page header) (`page-header`) read the same classes: same type, same
 * position — flush at the top, no space above —, same space below. Whoever switches between a page with a platform title
 * and one with a page header sees the heading in the same place.
 *
 * The tokens are **only read**, with the value of “sachlich” (objective) as fallback at the consumer (ADR
 * 0479: a `var()` computes where it is declared). The style control (AP 2.4) sets them per style;
 * “weich” (soft) only swaps values (title 26 px).
 *
 * | Token | Fallback (“sachlich”) | Purpose |
 * |---|---|---|
 * | `--seitentitel-groesse` | 22px | Titel |
 * | `--seitentitel-gewicht` | 600 | Titel |
 * | `--seitentitel-zeilenhoehe` | 28px | Titel |
 * | `--seitentitel-farbe` | `var(--content)` | Titel |
 * | `--seitentitel-abstand` | 16px | Space of the header to the content below |
 * | `--seitenzweck-groesse` | 14px | Purpose sentence (page header only) |
 * | `--seitenzweck-zeilenhoehe` | 20px | Zweck-Satz |
 * | `--seitenzweck-farbe` | `var(--content-muted)` | Zweck-Satz |
 * | `--seitenzweck-abstand` | 4px | Titel → Zweck |
 * | `--bedienelement-rundung` | 4px | Buttons in the page header (mockup `--r-ctl`, “weich” 10 px) |
 */

/** Type of the page title — without outer margin. */
export const SEITENTITEL_SCHRIFT =
  'text-[length:var(--seitentitel-groesse,22px)] ' +
  'leading-[var(--seitentitel-zeilenhoehe,28px)] [font-weight:var(--seitentitel-gewicht,600)] ' +
  'text-[var(--seitentitel-farbe,var(--content))]';

/** The wrapper's page title (generation 2): type plus space to the grid. */
export const SEITENTITEL_KLASSE = `mb-[var(--seitentitel-abstand,16px)] ${SEITENTITEL_SCHRIFT}`;

/** The purpose sentence under the page header's title. */
export const SEITENZWECK_KLASSE =
  'mt-[var(--seitenzweck-abstand,4px)] max-w-[68ch] ' +
  'text-[length:var(--seitenzweck-groesse,14px)] leading-[var(--seitenzweck-zeilenhoehe,20px)] ' +
  'text-[var(--seitenzweck-farbe,var(--content-muted))]';

/**
 * Space of the page header to the content below — **inside** its grid cell, minus the grid gap that
 * the grid puts in between anyway (`--raster-abstand`, set by the grid). So the content under the
 * element stands as far from the title as under the platform title.
 */
export const SEITENKOPF_ABSTAND_UNTEN =
  'pb-[max(0px,calc(var(--seitentitel-abstand,16px)_-_var(--raster-abstand,8px)))]';

/**
 * **Text header in the measure of the page header** (from appearance generation 2, ADR 0482): a text
 * or markdown that opens the page at the top left shows its first heading — whatever level — in
 * size, weight, color and position of the page title (flush at the top instead of with
 * `mt-4`/`mt-3`) and the paragraph right after it like the purpose sentence. The heading level
 * stays as the builder wrote it — only the look follows the measure. Set on the text's wrapper;
 * the classes hit only its direct children. Written out because Tailwind finds only literal classes.
 */
export const TEXT_KOPF_KLASSE = [
  '[&>:is(h1,h2,h3,h4,h5,h6):first-child]:mt-0',
  '[&>:is(h1,h2,h3,h4,h5,h6):first-child]:mb-0',
  '[&>:is(h1,h2,h3,h4,h5,h6):first-child]:text-[length:var(--seitentitel-groesse,22px)]',
  '[&>:is(h1,h2,h3,h4,h5,h6):first-child]:leading-[var(--seitentitel-zeilenhoehe,28px)]',
  '[&>:is(h1,h2,h3,h4,h5,h6):first-child]:[font-weight:var(--seitentitel-gewicht,600)]',
  '[&>:is(h1,h2,h3,h4,h5,h6):first-child]:text-[var(--seitentitel-farbe,var(--content))]',
  '[&>:is(h1,h2,h3,h4,h5,h6):first-child+p]:mt-[var(--seitenzweck-abstand,4px)]',
  '[&>:is(h1,h2,h3,h4,h5,h6):first-child+p]:max-w-[68ch]',
  '[&>:is(h1,h2,h3,h4,h5,h6):first-child+p]:text-[length:var(--seitenzweck-groesse,14px)]',
  '[&>:is(h1,h2,h3,h4,h5,h6):first-child+p]:leading-[var(--seitenzweck-zeilenhoehe,20px)]',
  '[&>:is(h1,h2,h3,h4,h5,h6):first-child+p]:text-[var(--seitenzweck-farbe,var(--content-muted))]',
  '[&>:last-child]:mb-0',
  SEITENKOPF_ABSTAND_UNTEN,
].join(' ');
