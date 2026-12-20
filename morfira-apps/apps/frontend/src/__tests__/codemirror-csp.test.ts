import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { StyleModule } from 'style-mod';
import { describe, expect, it } from 'vitest';
import { installCodeMirrorCsp } from '../lib/codemirror-csp.js';

/**
 * Guard for `lib/codemirror-csp.ts`: CodeMirror must not attach its styles to the document as `<style>`
 * — the CSP of the delivery blocks that (2026-10-02: note editor without styles).
 */

const here = dirname(fileURLToPath(import.meta.url));

/** A second document that does not know the redirect — for the control check. */
function otherDocument(): Document {
  return document.implementation.createHTMLDocument('gegenprobe');
}

const first = new StyleModule({ '.cm-a': { color: 'red' } });
const second = new StyleModule({ '.cm-b': { color: 'blue' } });

describe('CodeMirror unter der CSP', () => {
  it('Gegenprobe: ohne Umleitung legt style-mod ein <style>-Element an', () => {
    const doc = otherDocument();
    StyleModule.mount(doc, first);
    expect(doc.head.querySelectorAll('style')).toHaveLength(1);
  });

  it('mit Umleitung landen die Regeln in adoptedStyleSheets, nicht in einem <style>', () => {
    const doc = document;
    // jsdom does not know the property out of the box; the browser does.
    (doc as unknown as { adoptedStyleSheets: CSSStyleSheet[] }).adoptedStyleSheets = [];
    installCodeMirrorCsp(doc);

    StyleModule.mount(doc, [first, second]);

    expect(doc.querySelectorAll('style')).toHaveLength(0);
    expect(doc.adoptedStyleSheets).toHaveLength(1);
    const rules = [...doc.adoptedStyleSheets[0]!.cssRules].map((r) => r.cssText);
    // The library's order is preserved: later modules stand later (win).
    expect(rules.findIndex((r) => r.includes('.cm-a'))).toBeLessThan(
      rules.findIndex((r) => r.includes('.cm-b'))
    );

    // A second attach does not create a second set.
    StyleModule.mount(doc, [first]);
    expect(doc.adoptedStyleSheets).toHaveLength(1);
  });

  it('wird vor dem ersten Render installiert', () => {
    const main = readFileSync(resolve(here, '../main.tsx'), 'utf8');
    expect(main).toMatch(/^installCodeMirrorCsp\(\);$/m);
  });

  it('style-mod liegt in genau einer Version im Lockfile', () => {
    const lock = readFileSync(resolve(here, '../../../../pnpm-lock.yaml'), 'utf8');
    const versions = new Set([...lock.matchAll(/^ {2}style-mod@([\d.]+):/gm)].map((m) => m[1]));
    expect([...versions]).toHaveLength(1);
  });
});
