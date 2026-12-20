import { StyleModule } from 'style-mod';

/**
 * Makes CodeMirror attach its styles as a **constructed stylesheet** instead of as a `<style>` element.
 *
 * The CSP of the shipped build (`style-src 'self'`, ADR 0096) blocks every `<style>` that JavaScript
 * creates — and that is exactly how `style-mod`, the style layer of CodeMirror, brings the editors' rules
 * into the document: only in a shadow root does the library use `adoptedStyleSheets`, in the document
 * (which has a `head`) it always uses the element. Measured on the instance (2026-10-02): the note editor
 * ran entirely without its styles — the line numbers stood as a column **above** the text, the
 * configured height had no effect, and a long note made the page 33 000 px tall. The same
 * layer is carried by the SQL and the JSON editor. The measurement for ADR 0096 (spike V6) had no page
 * with an editor in it.
 *
 * Instead of patching the library, `StyleModule.mount` gets a stand-in for the document
 * without `head`: then `style-mod` takes its **own** path via `adoptedStyleSheets` — with its
 * ordering logic, just adopted into the document. `adoptedStyleSheets` goes through the CSSOM
 * and is not affected by `style-src` (same reasoning as `use-preview-stylesheet.ts`).
 *
 * Applies only as long as `style-mod` exists in **one** copy in the bundle — the direct package has
 * the same version as the transitive dependency of `@codemirror/view`.
 */
export function installCodeMirrorCsp(doc: Document = document): void {
  const win = doc.defaultView;
  if (!win || typeof win.CSSStyleSheet === 'undefined' || !('adoptedStyleSheets' in doc)) return;
  const marked = StyleModule as unknown as { __morfiraCsp?: boolean };
  if (marked.__morfiraCsp) return;
  marked.__morfiraCsp = true;

  // A fixed object: `style-mod` remembers its style set on the root. A new object per
  // call would mean a new set — and rules that contest each other's order.
  const documentRoot = {
    ownerDocument: doc,
    get adoptedStyleSheets(): CSSStyleSheet[] {
      return [...doc.adoptedStyleSheets];
    },
    set adoptedStyleSheets(sheets: CSSStyleSheet[]) {
      doc.adoptedStyleSheets = sheets;
    },
  };

  const mount = StyleModule.mount.bind(StyleModule);
  StyleModule.mount = (root, modules, options) => {
    // A nonce would mean: someone built the CSP this way on purpose — then it stays with the element.
    if (root === doc && !options?.nonce) {
      mount(documentRoot as unknown as Document, modules, options);
      return;
    }
    mount(root, modules, options);
  };
}
