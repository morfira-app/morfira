import { createHash } from 'node:crypto';
import * as csstree from 'css-tree';

/**
 * The compile step of the "Profi-Tür" (expert door, ADR 0095). **Source text** becomes a scoped,
 * shipped stylesheet — once on save, never at runtime.
 *
 * **Why it is compiled at all and not just checked:** a check says "looks fine".
 * Rewriting *makes* it fine: every selector gets the scope prepended,
 * every root selector is rewritten to the scope root. What is in `compiled` afterwards
 * can no longer leave the box via the selector — regardless of what nobody thought of during the check.
 *
 * **Why `css-tree` and not `postcss`** (spike V3, measured): both scope every selector. But
 * postcss hands out selectors as a **string**, and the root rewriting thereby becomes a
 * heuristic: `body.dark .x` became `[scope] body.dark .x` — a rule that matches nothing any more
 * and silently disappears. `css-tree` delivers the selector as a tree and rewrites it correctly to
 * `[scope] .dark .x`. The speed advantage of postcss (185 ms against 489 ms on 286 KB)
 * does not matter with a 64 KB limit; the correctness at the security-relevant
 * spot does.
 */

/** Size limit of the source. 64 KB is a lot of CSS — and little enough that compiling costs nothing. */
export const MAX_SOURCE_BYTES = 64 * 1024;

/**
 * At-rules that may pass. `@import` is deliberately missing: it fetches from the network afterwards and thereby bypasses both the
 * check and the intent of the CSP. `@keyframes` is missing because animation names are **global** —
 * a stylesheet could overwrite an existing animation; that would be a breakout via the
 * namespace instead of via the selector.
 */
const ERLAUBTE_ATRULES = new Set(['media', 'supports', 'layer', 'container', 'font-face']);

/** Declarations that leave the box or execute code — regardless of the selector. */
const VERBOTENE_DEKLARATIONEN: Array<{ eigenschaft: RegExp; wert?: RegExp; grund: string }> = [
  {
    eigenschaft: /^position$/i,
    wert: /^\s*fixed\s*$/i,
    // Spike V7, measured: a scoped rule with `position: fixed` covered the complete
    // menu column. The selector stayed nicely in the box, the declaration did not.
    grund: 'position: fixed verlässt den Geltungsbereich (siehe Spike V7)',
  },
  { eigenschaft: /^behavior$/i, grund: 'behavior führt Code aus' },
  { eigenschaft: /^-moz-binding$/i, grund: '-moz-binding führt Code aus' },
];

export interface CompileErgebnis {
  compiled: string;
  sourceHash: string;
  /** Advisory hints — they do not prevent saving. */
  warnings: string[];
}

export class StylesheetError extends Error {
  constructor(
    message: string,
    readonly detail?: string
  ) {
    super(message);
    this.name = 'StylesheetError';
  }
}

/** The scope selector of a scope. Instance = every app, so the attribute without a value. */
export function scopeSelector(appSlug: string | null): string {
  if (!appSlug) return '[data-app-scope]';
  // The slug is `^[a-z0-9-]+$` (appSlugSchema) — it cannot leave the selector. Still
  // it is checked here and not merely inserted: this string becomes code.
  if (!/^[a-z0-9-]+$/.test(appSlug)) {
    throw new StylesheetError('Ungültiger App-Bezeichner für den Geltungsbereich');
  }
  return `[data-app-scope="${appSlug}"]`;
}

/** Is a URL allowed? Only `data:` and same origin — the same line as `safeLogoSrc`. */
function urlErlaubt(wert: string): boolean {
  const u = wert.trim().replace(/^['"]|['"]$/g, '');
  if (!u) return false;
  if (/^data:/i.test(u)) return true;
  // Same origin here means: relative, or absolute without scheme and without host.
  if (/^\/\//.test(u)) return false;
  return /^[./]/.test(u) || /^[a-z0-9_-]/i.test(u) ? !/^[a-z][a-z0-9+.-]*:/i.test(u) : false;
}

/**
 * Translates source text into a scoped stylesheet. Throws `StylesheetError` if something may not
 * pass — **rejected instead of partially accepted**: a stylesheet that applies by half is
 * harder to understand than one that was not saved at all.
 */
export function compileStylesheet(source: string, appSlug: string | null): CompileErgebnis {
  if (Buffer.byteLength(source, 'utf8') > MAX_SOURCE_BYTES) {
    throw new StylesheetError(
      `Stylesheet ist größer als ${MAX_SOURCE_BYTES / 1024} KB`,
      'Kürzen oder auf mehrere Artefakte aufteilen.'
    );
  }
  const scope = scopeSelector(appSlug);
  const warnings: string[] = [];
  const parseFehler: string[] = [];

  const ast = csstree.parse(source, {
    positions: true,
    onParseError: (e: { message?: string; line?: number }) => {
      parseFehler.push(`Zeile ${e.line ?? '?'}: ${e.message ?? 'Syntaxfehler'}`);
    },
  });
  if (parseFehler.length > 0) {
    // No "best effort": what does not parse completely is not saved. A half-
    // understood stylesheet is exactly the class of configuration that is only noticed on applying.
    throw new StylesheetError(
      'Das Stylesheet ist nicht gültig',
      parseFehler.slice(0, 5).join(' · ')
    );
  }

  // ── 1) At-rules ───────────────────────────────────────────────────────────────
  const fremdeAtrules = new Set<string>();
  csstree.walk(ast, {
    visit: 'Atrule',
    enter(node: csstree.Atrule) {
      if (!ERLAUBTE_ATRULES.has(node.name.toLowerCase())) fremdeAtrules.add('@' + node.name);
    },
  });
  if (fremdeAtrules.size > 0) {
    throw new StylesheetError(
      `Nicht erlaubte At-Rule: ${[...fremdeAtrules].join(', ')}`,
      `Erlaubt sind: ${[...ERLAUBTE_ATRULES].map((a) => '@' + a).join(', ')}.`
    );
  }

  // ── 2) Declarations ───────────────────────────────────────────────────────────
  const deklFehler: string[] = [];
  csstree.walk(ast, {
    visit: 'Declaration',
    enter(node: csstree.Declaration) {
      const wert = csstree.generate(node.value);
      for (const regel of VERBOTENE_DEKLARATIONEN) {
        if (!regel.eigenschaft.test(node.property)) continue;
        if (regel.wert && !regel.wert.test(wert)) continue;
        deklFehler.push(`${node.property}: ${wert} — ${regel.grund}`);
      }
      if (/expression\s*\(/i.test(wert)) {
        deklFehler.push(`${node.property} — expression() führt Code aus`);
      }
    },
  });
  if (deklFehler.length > 0) {
    throw new StylesheetError(
      'Nicht erlaubte Angabe im Stylesheet',
      deklFehler.slice(0, 5).join(' · ')
    );
  }

  // ── 3) URLs ───────────────────────────────────────────────────────────────────
  const fremdeUrls: string[] = [];
  csstree.walk(ast, {
    visit: 'Url',
    enter(node: csstree.Url) {
      if (!urlErlaubt(node.value)) fremdeUrls.push(node.value);
    },
  });
  if (fremdeUrls.length > 0) {
    throw new StylesheetError(
      'Fremde Adresse im Stylesheet',
      // A background image from outside is a signal to a third party that this page
      // was viewed — on a self-determined instance exactly what should not happen.
      `Nur eigene Adressen und data:-URLs sind erlaubt (${fremdeUrls.slice(0, 3).join(', ')}).`
    );
  }

  // ── 4) Scope enforcement ──────────────────────────────────────────────────────
  const WURZEL_TYPEN = new Set(['html', 'body']);
  csstree.walk(ast, {
    visit: 'Rule',
    enter(rule: csstree.Rule) {
      // `@font-face` has no selector list — nothing to scope.
      if (rule.prelude.type !== 'SelectorList') return;
      rule.prelude.children.forEach((sel) => {
        if (sel.type !== 'Selector') return;
        const erstes = sel.children.first;
        const istWurzel =
          (erstes?.type === 'PseudoClassSelector' &&
            (erstes.name === 'root' || erstes.name === 'host')) ||
          (erstes?.type === 'TypeSelector' && WURZEL_TYPEN.has(erstes.name.toLowerCase()));
        const scopeAst = csstree.parse(scope, { context: 'selector' }) as csstree.Selector;
        if (istWurzel) {
          // `html`, `body`, `:root` mean "outermost". Inside a scope there is no such thing;
          // what is meant is the scope root. Mere prepending would give `[scope] body` — a
          // rule that matches nothing and silently disappears (spike V3).
          sel.children.shift();
          while (sel.children.first?.type === 'Combinator') sel.children.shift();
          if (sel.children.isEmpty) {
            sel.children.appendList(scopeAst.children);
            return;
          }
        }
        sel.children.prependData({ type: 'Combinator', name: ' ' });
        sel.children.prependList(scopeAst.children);
      });
    },
  });

  const regeln = csstree.generate(ast);
  if (!regeln.trim()) {
    throw new StylesheetError('Das Stylesheet enthält keine anwendbare Regel');
  }
  /*
   * The artifact brings its own cage (spike V7): a transformed ancestor becomes the
   * frame of reference for `position: fixed` below it. The declaration check above already rejects `fixed`
   * — this is the **second** line, and the structural one: it also holds what nobody
   * thought of during the check. That it sits here and not in the shell is intentional: the frame of reference
   * exists exactly when a stylesheet is released, and disappears with it.
   */
  const compiled = `${scope}{transform:translateZ(0)}\n${regeln}`;
  if (/\.dark\b/.test(source)) {
    // The dark variant hangs on a class **above** the scope — a scoped rule
    // does not reach it. Not an error, but an expectation that would otherwise be silently disappointed.
    warnings.push(
      'Regeln mit `.dark` greifen im Geltungsbereich nicht — das Farbschema sitzt darüber. Für schema-abhängige Angaben `@media (prefers-color-scheme: dark)` nutzen oder die Tokens des Erscheinungsbilds setzen.'
    );
  }

  return {
    compiled,
    sourceHash: createHash('sha256').update(source, 'utf8').digest('hex'),
    warnings,
  };
}
