import { useEffect } from 'react';

/**
 * Attaches compiled CSS as a **constructed stylesheet** instead of a `<style>` element
 * (ADR 0096).
 *
 * The reason is measured (spike V6): under a strict CSP (`style-src 'self'`, without
 * `'unsafe-inline'`) the **whole** application ran without a single violation — except for exactly one
 * place, the preview of the appearance editor. A `<style>` element from JavaScript falls
 * under `style-src-elem` and was blocked; the preview then showed nothing, without saying so.
 *
 * `CSSStyleSheet` + `adoptedStyleSheets` goes through the CSSOM and is **not** affected by
 * `style-src`. That is no trick around the rule: the difference is exactly the one the rule
 * means — here no markup is evaluated, but a rule set is built programmatically.
 *
 * Adopted globally and still confined: the compiled CSS carries its scope in the
 * **selector** (`[data-app-scope="…"]`), and the administration surface carries none. It thus reaches
 * only the preview boards.
 */
export function usePreviewStylesheet(css: string | undefined): void {
  useEffect(() => {
    if (!css || typeof CSSStyleSheet === 'undefined') return;
    let sheet: CSSStyleSheet;
    try {
      sheet = new CSSStyleSheet();
      sheet.replaceSync(css);
    } catch {
      // A browser without constructed stylesheets gets no preview — but also no
      // silent failure elsewhere.
      return;
    }
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    return () => {
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== sheet);
    };
  }, [css]);
}
