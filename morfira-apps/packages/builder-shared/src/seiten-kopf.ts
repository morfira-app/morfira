import { DEFAULT_LOCALE, localizeValue } from '@morfira/token-resolver';
import { containerKinder } from './container-kinder.js';
import { OVERLAY_ELEMENT_TYPES } from './overlay-rows.js';

/**
 * Does a page have a header? (ADR 0478)
 *
 * **The one rule** for everyone who needs to know: from look generation 2 on, the page shell
 * (`PageRenderer`) sets the page title above the grid if the page has no header; later the
 * design linter (AP 3.4) and the assistant (AP 3.1) read the same answer. Pure, so that backend,
 * frontend and the measuring tool count the same.
 *
 * **The rule:** What matters is the **first element in screen order** of the layout —
 * top row first, within it from the left (`y`, then `x`). Creation order does not count: a
 * header created afterward is last in the element list and at the top on the screen.
 * It is a header if this element
 *
 * - is a `page-header` (the element from AP 2.1; already known here so that it is not titled
 *   twice as soon as it arrives), or
 * - is a text with a **heading at the start**: `markdown`, `text` in Markdown or HTML mode, `html` —
 *   the first non-empty line is a Markdown heading (`#` … `######`, also underlined
 *   with `===`/`---`) or the HTML begins with `<h1>` … `<h6>`.
 *
 * Edge cases (decided in the ADR):
 *
 * - **Text without a heading** in first place (a hint sentence, text in "Text" mode) is not a header
 *   — it says what to do, but not where one is. The title goes above it.
 * - **Containers** (`container`, row/column/grid) are transparent: their first child counts.
 *   Tabs, assistant and form are not — their first visible part is the tab bar or
 *   a field.
 * - **Several elements in the first row:** the left one counts. A header to the right of a tile
 *   is not one — reading goes from the top left.
 * - **Hidden elements:** What a container or a dialog places is not in the grid and
 *   does not count (the same reading as `PageRenderer`, `containerKinder` + `OVERLAY_ELEMENT_TYPES`).
 *   An element with visibility rules (`config.visibility`) is **not** a header: a header that
 *   can disappear does not carry the page. The rule evaluates nothing at runtime — the title
 *   does not flicker with inputs, and backend and frontend arrive at the same result.
 * - **Layout per device:** The layout that currently applies is checked — the caller passes the places
 *   of the active device.
 * - **Fragments** are expanded by the server at page load into their elements; at runtime what
 *   counts is therefore what stands at the top of the fragment. In the bundle a `fragment` place is still unexpanded and
 *   does not count as a header.
 * - **Empty page** (no place in the grid): no header.
 */

/** Element types that **can** be a header — text types only with a heading at the start. */
export const KOPF_TYPEN: ReadonlySet<string> = new Set(['page-header', 'text', 'markdown', 'html']);

/** Types that show their first child as the first screen content (see edge cases above). */
const DURCHSICHTIGE_CONTAINER: ReadonlySet<string> = new Set(['container']);

/** How deep nested containers are followed — against cycles in faulty configurations. */
const MAX_TIEFE = 8;

export interface KopfElement {
  id: number;
  element_type: string;
  config?: unknown;
}

export interface KopfPlatz {
  elementId: number;
  x: number;
  y: number;
}

/** Why the page has (no) header — for tests, measurement and later linter texts. */
export type KopfGrund =
  /** The first element is a header. */
  | 'kopf'
  /** No place in the grid. */
  | 'leer'
  /** The first element is not a header type (table, tile, tabs …). */
  | 'kein-kopf-typ'
  /** A text in first place, but without a heading at the start. */
  | 'ohne-ueberschrift'
  /** The first element has visibility rules. */
  | 'bedingt';

export interface KopfBefund {
  kopf: boolean;
  grund: KopfGrund;
  /** The element that decided (for containers the child). */
  elementId?: number;
}

const ATX = /^ {0,3}#{1,6}(?:[ \t]+\S|[ \t]*$)/;
const SETEXT_LINIE = /^ {0,3}(?:=+|-+)[ \t]*$/;
const HTML_UEBERSCHRIFT = /^(?:\s|<!--[\s\S]*?-->)*<h[1-6][\s>/]/i;

function inhaltAlsText(wert: unknown): string {
  // In the bundle the content can be an `$i18n` node; at runtime the server has already resolved it.
  // The default language counts — the heading is in the same place in every language.
  return typeof wert === 'string' ? wert : localizeValue(wert, DEFAULT_LOCALE);
}

/** Does a Markdown text begin with a heading? (pure) */
export function markdownBeginntMitUeberschrift(inhalt: string): boolean {
  const zeilen = inhalt.replace(/\r\n?/g, '\n').split('\n');
  const start = zeilen.findIndex((z) => z.trim() !== '');
  if (start < 0) return false;
  const erste = zeilen[start]!;
  if (ATX.test(erste) && erste.replace(/[#\s]/g, '') !== '') return true;
  const zweite = zeilen[start + 1];
  // Underlined heading: a text line with `===` or `---` below it. A `---` line at the very top
  // is a YAML header or a divider — then the first line itself is the line.
  return zweite !== undefined && SETEXT_LINIE.test(zweite) && !SETEXT_LINIE.test(erste);
}

/** Does an HTML text begin with `<h1>` … `<h6>`? (pure) */
export function htmlBeginntMitUeberschrift(inhalt: string): boolean {
  return HTML_UEBERSCHRIFT.test(inhalt);
}

function konfig(el: KopfElement): Record<string, unknown> {
  return el.config && typeof el.config === 'object' ? (el.config as Record<string, unknown>) : {};
}

function hatSichtbarkeitsRegeln(c: Record<string, unknown>): boolean {
  const v = c['visibility'];
  return Array.isArray(v) && v.length > 0;
}

/** Is this element a header by itself? Containers and visibility are handled by {@link seitenKopf}. */
export function elementIstKopf(el: KopfElement): boolean {
  const c = konfig(el);
  switch (el.element_type) {
    case 'page-header':
      return true;
    case 'markdown':
      // With `sourceColumn` the text comes from a data row — only the runtime knows what is in it.
      if (typeof c['sourceColumn'] === 'string' && c['sourceColumn'] !== '') return false;
      return markdownBeginntMitUeberschrift(inhaltAlsText(c['content']));
    case 'html':
      return htmlBeginntMitUeberschrift(inhaltAlsText(c['content']));
    case 'text': {
      const modus = c['renderMode'];
      if (modus === 'markdown') return markdownBeginntMitUeberschrift(inhaltAlsText(c['content']));
      if (modus === 'html') return htmlBeginntMitUeberschrift(inhaltAlsText(c['content']));
      return false; // "Text" mode (default): a paragraph, no heading
    }
    default:
      return false;
  }
}

/**
 * The header of a page by the rule above. `plaetze` are the layout entries **of the active
 * device**; `elementId` is the identifier of the element (in the bundle the caller replaces the index).
 */
export function seitenKopf(
  elemente: ReadonlyArray<KopfElement>,
  plaetze: ReadonlyArray<KopfPlatz>
): KopfBefund {
  const nachId = new Map(elemente.map((el) => [el.id, el]));
  const kinder = containerKinder(elemente.map((el) => ({ config: el.config })));
  const imRaster = plaetze
    .filter((p) => {
      const el = nachId.get(p.elementId);
      return !!el && !kinder.has(p.elementId) && !OVERLAY_ELEMENT_TYPES.has(el.element_type);
    })
    .sort((a, b) => a.y - b.y || a.x - b.x);
  const erster = imRaster[0];
  if (!erster) return { kopf: false, grund: 'leer' };

  let el = nachId.get(erster.elementId)!;
  for (let tiefe = 0; tiefe < MAX_TIEFE; tiefe++) {
    const c = konfig(el);
    if (hatSichtbarkeitsRegeln(c)) return { kopf: false, grund: 'bedingt', elementId: el.id };
    if (!DURCHSICHTIGE_CONTAINER.has(el.element_type)) break;
    const kind = Array.isArray(c['children'])
      ? nachId.get(c['children'].find((k): k is number => typeof k === 'number') ?? NaN)
      : undefined;
    if (!kind) return { kopf: false, grund: 'kein-kopf-typ', elementId: el.id };
    el = kind;
  }

  if (elementIstKopf(el)) return { kopf: true, grund: 'kopf', elementId: el.id };
  return {
    kopf: false,
    grund: KOPF_TYPEN.has(el.element_type) ? 'ohne-ueberschrift' : 'kein-kopf-typ',
    elementId: el.id,
  };
}

/** Short form: Does the page (on this device) have a header? */
export function hatSeitenKopf(
  elemente: ReadonlyArray<KopfElement>,
  plaetze: ReadonlyArray<KopfPlatz>
): boolean {
  return seitenKopf(elemente, plaetze).kopf;
}

/** What the shell reads from the page metadata for the title. */
export interface SeitenTitelMeta {
  title?: string | undefined;
  heading?: string | undefined;
  headingVisible?: boolean | undefined;
}

/**
 * The heading that the shell sets above the grid — or `null` (ADR 0478).
 *
 * - `headingVisible: false` switches off every heading of the shell — the explicit one as well as
 *   the platform's. The field already existed for `heading`; it gets no second meaning, only
 *   a second occasion.
 * - An explicit heading (`heading`) appears as before in **every** generation — it is
 *   a choice of the builder, not a default of the platform.
 * - From generation 2 on the platform sets `title` (the page's name, which is also in the menu) if
 *   the page has no header. In generation 1 never (E2: without a choice, not a pixel changes).
 */
export function seitenTitel(
  meta: SeitenTitelMeta,
  optik: { generation: number; hatKopf: boolean }
): string | null {
  if (meta.headingVisible === false) return null;
  // Literally the renderer's previous condition (truthiness, not trimmed) — generation 1
  // stays pixel-identical.
  if (meta.heading) return meta.heading;
  if (optik.generation < 2 || optik.hatKopf) return null;
  const titel = typeof meta.title === 'string' ? meta.title.trim() : '';
  return titel ? titel : null;
}
