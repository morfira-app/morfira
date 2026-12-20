import { renderToStaticMarkup } from 'react-dom/server';
import DOMPurify from 'dompurify';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

import { copyRichText, copyToClipboard } from '../../../lib/clipboard.js';

/**
 * Pass a page of the notebook on (ADR 0520): as formatted text for mail and
 * word processors, as a printout (in the print dialog also “Als PDF speichern” (save as PDF)) or as a Markdown file.
 *
 * The route outward knows neither links nor attachments of the attachment area: `[[links]]` become their
 * display text, embeds a hint to the file, the YAML header is left out — it is administration,
 * not content.
 */

const FRONTMATTER = /^---[ \t]*\r?\n(?:[\s\S]*?\r?\n)?---[ \t]*(?:\r?\n|$)/;

/** Markdown for readers outside the notebook (pure). */
export function exportMarkdown(text: string): string {
  return (
    text
      .replace(FRONTMATTER, '')
      .replace(/!\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/g, '*📎 $1*')
      .replace(/\[\[([^\]|#]*)(#[^\]|]*)?\|([^\]]+)\]\]/g, '$3')
      .replace(/\[\[#([^\]|]+)\]\]/g, '$1')
      .replace(/\[\[([^\]|#]+)#([^\]|]+)\]\]/g, '$1 › $2')
      .replace(/\[\[([^\]|#]+)\]\]/g, '$1')
      // Callout boxes: outside they are quotes with a bold title.
      .replace(
        /^(\s*>\s*)\[!([\p{L}-]+)\][+-]?[ \t]*(.*)$/gmu,
        (_m, lead: string, kind: string, title: string) => `${lead}**${title.trim() || kind}**`
      )
  );
}

/** The page as sanitized HTML — with the attributes that mail programs need for tables. */
export function noteHtml(text: string, title: string): string {
  const roh = renderToStaticMarkup(
    <article>
      <h1>{title}</h1>
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{exportMarkdown(text)}</ReactMarkdown>
    </article>
  );
  const doc = new DOMParser().parseFromString(DOMPurify.sanitize(roh), 'text/html');
  for (const table of Array.from(doc.querySelectorAll('table'))) {
    table.setAttribute('border', '1');
    table.setAttribute('cellspacing', '0');
    table.setAttribute('cellpadding', '5');
  }
  for (const box of Array.from(doc.querySelectorAll('input[type="checkbox"]'))) {
    box.replaceWith(doc.createTextNode((box as HTMLInputElement).checked ? '☑ ' : '☐ '));
  }
  return doc.body.innerHTML;
}

export async function copyNoteRich(text: string, title: string): Promise<boolean> {
  const html = noteHtml(text, title);
  return copyRichText(html, `${title}\n\n${exportMarkdown(text)}`);
}

export function copyNoteLink(href: string = window.location.href): Promise<boolean> {
  return copyToClipboard(href);
}

const dateiName = (title: string) =>
  `${
    title
      .replace(/[\\/:*?"<>|\n\r\t]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim() || 'notiz'
  }.md`;

/** The page as a Markdown file — with header and links, as it is saved. */
export function downloadNote(text: string, title: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = dateiName(title);
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

const DRUCK = `
  @page { margin: 18mm; }
  body { font-family: system-ui, -apple-system, 'Segoe UI', sans-serif; font-size: 11pt; line-height: 1.5; color: #111; }
  h1 { font-size: 20pt; margin: 0 0 10pt; } h2 { font-size: 15pt; margin: 16pt 0 6pt; } h3 { font-size: 12.5pt; margin: 12pt 0 4pt; }
  h1, h2, h3, h4 { break-after: avoid; }
  table { border-collapse: collapse; margin: 8pt 0; } th, td { border: 1px solid #888; padding: 3pt 6pt; text-align: left; vertical-align: top; }
  th { background: #eee; } tr, pre, blockquote { break-inside: avoid; }
  pre, code { font-family: ui-monospace, Menlo, Consolas, monospace; font-size: 9.5pt; }
  pre { background: #f3f3f3; padding: 6pt; white-space: pre-wrap; }
  blockquote { margin: 8pt 0; padding-left: 10pt; border-left: 3px solid #999; color: #333; }
  a { color: inherit; } ul, ol { padding-left: 18pt; }
`;

/**
 * Print the page. An invisible frame instead of a new window (no pop-up blocker), the
 * styles through the CSSOM — a `<style>` element would not be allowed by the CSP of the release (ADR 0096).
 */
export function printNote(text: string, title: string): void {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.position = 'fixed';
  frame.style.width = '0';
  frame.style.height = '0';
  frame.style.border = '0';
  frame.style.right = '0';
  frame.style.bottom = '0';
  document.body.appendChild(frame);
  const win = frame.contentWindow;
  const doc = frame.contentDocument;
  if (!win || !doc) {
    frame.remove();
    return;
  }
  doc.title = title;
  const parsed = new DOMParser().parseFromString(noteHtml(text, title), 'text/html');
  doc.body.append(...Array.from(parsed.body.childNodes).map((n) => doc.importNode(n, true)));
  const Sheet = (win as unknown as { CSSStyleSheet: typeof CSSStyleSheet }).CSSStyleSheet;
  const sheet = new Sheet();
  sheet.replaceSync(DRUCK);
  doc.adoptedStyleSheets = [sheet];
  const weg = () => setTimeout(() => frame.remove(), 500);
  win.addEventListener('afterprint', weg);
  win.focus();
  win.print();
  // Some browsers do not report `afterprint` in the frame — then the timer cleans up.
  setTimeout(() => frame.remove(), 60_000);
}
