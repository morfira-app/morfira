import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * A server-side paginated table must send along the values of the other page elements.
 *
 * Without them it **cannot** depend on a filter element: The server resolves
 * `${page.elements.X.value}` into nothing and returns the unfiltered set — this only becomes visible
 * because nothing changes when a filter is switched. The endpoint
 * (`…/elements/:id/page`) has always accepted `body.elements` and put them into the context;
 * nobody had sent them. The filters of the run list in monitoring therefore went nowhere,
 * while the parameters in the core's log looked perfectly right.
 *
 * Checked on the source text instead of the behavior: The hook hangs on TanStack Query and a real
 * context tree; a behavior test here would carry more scaffolding than substance. The three things that
 * matter are unambiguous in the text — and they are exactly the ones that were forgotten.
 */

const lies = (pfad: string) => readFileSync(fileURLToPath(new URL(pfad, import.meta.url)), 'utf8');

describe('serverMode: die Tabelle kennt ihre Seite', () => {
  const hook = lies('../features/elements/table/use-server-rows.ts');
  const element = lies('../features/elements/table/TableElement.tsx');

  it('schickt die Werte der Elemente, von denen die Quelle abhängt (Bestands-Befund B5)', () => {
    expect(hook).toMatch(
      /const elements = abhaengigeElementWerte\(context\.elements, opts\.refs\)/
    );
    expect(hook).toMatch(/^\s*elements,\s*$/m);
  });

  it('führt sie im queryKey — sonst bleibt die alte Antwort stehen', () => {
    const ab = hook.indexOf('queryKey: [');
    const bis = hook.indexOf('],', ab);
    expect(ab, 'queryKey gefunden').toBeGreaterThan(-1);
    expect(hook.slice(ab, bis), 'die Element-Werte stecken im Schlüssel').toMatch(/^\s*elements,/m);
  });

  it('der Aufrufer gibt sie aus dem Kontextbaum mit', () => {
    expect(element).toMatch(/elements:\s*serverContextTree\.page\.elements/);
  });
});
