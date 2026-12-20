import { parse, type HTMLElement } from 'node-html-parser';

/**
 * HTML to rows — declarative, without a browser.
 *
 * The overwhelming part of what people reflexively reach for browser automation for is a
 * static page behind a link: a price list, a directory, a results table. Selectors are
 * enough for that. A real browser remains the case for pages that build their content only via
 * JavaScript or go through a sign-in — it then belongs **outside** the
 * backend process (`remote-step` seam), not here.
 *
 * **No fetch of its own.** The step reads what it is handed; whoever wants to fetch puts
 * `http_request` before it. That one has headers, auth, the hop-by-hop SSRF guard and the size limit —
 * a second fetch path alongside would be exactly the bypass that makes these guardrails worthless.
 */

/**
 * A field selector: `"h2 a"` reads the **text**, `"h2 a@href"` the **attribute**, `"@id"` an
 * attribute of the row element itself. The short form is modeled on common extraction tools —
 * it keeps the frequent case on one line instead of spreading it over an object with three fields.
 */
function splitFieldSelector(spec: string): { selector: string; attribute?: string } {
  const at = spec.lastIndexOf('@');
  // An `@` in an attribute selector (`a[href@=…]`) is not a separator — only an `@` **outside**
  // square brackets counts.
  if (at === -1 || spec.slice(at).includes(']')) return { selector: spec.trim() };
  return { selector: spec.slice(0, at).trim(), attribute: spec.slice(at + 1).trim() };
}

/** Text of an element: collapsed whitespace, defused entities. */
function elementText(el: HTMLElement): string {
  return el.textContent.replace(/\s+/g, ' ').trim();
}

/**
 * Resolve a relative address against the base. Without that, an `href="/seite/2"` in the
 * result row is worthless — and such references are exactly why you extract links.
 */
function absolutize(value: string, baseUrl: string | undefined): string {
  if (!baseUrl) return value;
  try {
    return new URL(value, baseUrl).toString();
  } catch {
    return value;
  }
}

/** Attributes whose value is an address and are therefore resolved against `baseUrl`. */
const URL_ATTRIBUTES = new Set(['href', 'src', 'action', 'poster', 'data-src']);

export interface HtmlExtractOptions {
  html: string;
  /** Row selector; if missing, the step returns exactly **one** row from the whole document. */
  rowSelector?: string | undefined;
  /** Feldname → Feld-Selektor. */
  fields: Record<string, string>;
  /** Base for relative addresses (the page the HTML comes from). */
  baseUrl?: string | undefined;
}

/** HTML → rows. Pure: no network, no file system, no time. */
export function extractHtmlRows(opts: HtmlExtractOptions): Record<string, unknown>[] {
  const root = parse(opts.html, {
    // Script and style contents would otherwise flow into `textContent` and turn every row
    // into a wall of code.
    blockTextElements: { script: false, style: false, pre: true, textarea: true },
  });

  const scopes = opts.rowSelector ? root.querySelectorAll(opts.rowSelector) : [root];
  const rows: Record<string, unknown>[] = [];

  for (const scope of scopes) {
    const row: Record<string, unknown> = {};
    for (const [name, spec] of Object.entries(opts.fields)) {
      const { selector, attribute } = splitFieldSelector(spec);
      // An empty selector + attribute (`"@href"`) means the row element itself.
      const target = selector === '' ? scope : scope.querySelector(selector);
      if (!target) {
        row[name] = null;
        continue;
      }
      if (attribute === undefined) {
        row[name] = elementText(target);
        continue;
      }
      const raw = target.getAttribute(attribute);
      if (raw === undefined || raw === null) {
        row[name] = null;
        continue;
      }
      row[name] = URL_ATTRIBUTES.has(attribute.toLowerCase()) ? absolutize(raw, opts.baseUrl) : raw;
    }
    rows.push(row);
  }
  return rows;
}
