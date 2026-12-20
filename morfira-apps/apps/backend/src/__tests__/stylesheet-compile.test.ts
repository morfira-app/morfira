import { describe, it, expect } from 'vitest';
import {
  compileStylesheet,
  scopeSelector,
  StylesheetError,
  MAX_SOURCE_BYTES,
} from '../services/stylesheet-compile.js';

/**
 * Shorthand: compile and read **without** the prepended cage rule. It is always there
 * (see its own test) and would only add noise to every other assertion.
 */
const css = (quelle: string, slug: string | null = 'demo') =>
  compileStylesheet(quelle, slug).compiled.split('\n').slice(1).join('\n');

/** Does it throw — and with what reason? */
const fehler = (quelle: string, slug: string | null = 'demo') => {
  try {
    compileStylesheet(quelle, slug);
    return null;
  } catch (e) {
    return e instanceof StylesheetError ? `${e.message} | ${e.detail ?? ''}` : String(e);
  }
};

describe('Scope-Zwang (ADR 0095)', () => {
  it('stellt jedem Selektor den Geltungsbereich voran', () => {
    expect(css('.karte { color: red }')).toBe('[data-app-scope="demo"] .karte{color:red}');
    expect(css('.a, .b > .c { padding: 2px }')).toContain('[data-app-scope="demo"] .b>.c');
  });

  it('schreibt Wurzel-Selektoren auf die Scope-Wurzel um, statt sie voranzustellen', () => {
    // The core of spike V3: `[scope] body` would match nothing and silently vanish.
    expect(css(':root { --x: 1 }')).toBe('[data-app-scope="demo"]{--x: 1 }');
    expect(css('html { background: #fff }')).toBe('[data-app-scope="demo"]{background:#fff}');
    expect(css('body.dark .x { color: red }')).toBe('[data-app-scope="demo"] .dark .x{color:red}');
    expect(css('html[lang="de"] .y { color: red }')).toBe(
      '[data-app-scope="demo"] [lang="de"] .y{color:red}'
    );
  });

  it('scopt auch innerhalb erlaubter At-Rules', () => {
    const out = css('@media (min-width: 40rem) { .j, .k { color: teal } }');
    expect(out).toContain('[data-app-scope="demo"] .j');
    expect(out).toContain('[data-app-scope="demo"] .k');
    expect(css('@media print { html { background: #fff } }')).toContain(
      '@media print{[data-app-scope="demo"]{'
    );
  });

  it('trifft auch den Universalselektor', () => {
    expect(css('* { box-sizing: border-box }')).toBe(
      '[data-app-scope="demo"] *{box-sizing:border-box}'
    );
  });

  it('scopt instanzweit auf jede App, wenn kein Slug angegeben ist', () => {
    expect(scopeSelector(null)).toBe('[data-app-scope]');
    expect(css('.a { color: red }', null)).toBe('[data-app-scope] .a{color:red}');
  });

  it('weist einen Slug ab, der den Selektor verlassen könnte', () => {
    expect(() => scopeSelector('demo"] , * ["x')).toThrow(StylesheetError);
  });
});

describe('Was nicht durchdarf', () => {
  it('lehnt ungültiges CSS ab, statt es halb zu übernehmen', () => {
    expect(fehler('.a { : }')).toContain('nicht gültig');
    expect(fehler('.a }')).toContain('nicht gültig');
    expect(fehler('} .a { color: red }')).toContain('nicht gültig');
    expect(fehler('völliger unsinn')).toContain('nicht gültig');
    expect(fehler('.a { color: red } }')).toContain('nicht gültig');
  });

  it('erholt sich von einer fehlenden Schlussklammer am Ende — festgehalten, nicht behauptet', () => {
    // The parser closes the last block at end of file. That is unambiguous and harmless: the
    // result is fully scoped. The test pins it down so that nobody later believes a
    // check applies here that does not exist.
    expect(css('.a { color: red')).toBe('[data-app-scope="demo"] .a{color:red}');
    expect(css('.a { color: }')).toBe('[data-app-scope="demo"] .a{color:}');
  });

  it('lehnt fremde At-Rules ab — allen voran @import', () => {
    expect(fehler('@import url("fremd.css");')).toContain('@import');
    expect(fehler('@charset "utf-8";')).toContain('@charset');
    // Animation names are global — taking one over would be a breakout across the namespace.
    expect(fehler('@keyframes x { from { opacity: 0 } }')).toContain('@keyframes');
  });

  it('lehnt `position: fixed` ab — der Befund aus Spike V7', () => {
    const f = fehler('.p { position: fixed; inset: 0 }');
    expect(f).toContain('position');
    expect(f).toContain('V7');
    // Andere Positionierungen bleiben erlaubt.
    expect(() => compileStylesheet('.p { position: sticky; top: 0 }', 'demo')).not.toThrow();
  });

  it('lehnt Code-Ausführung ab', () => {
    expect(fehler('.a { behavior: url(x.htc) }')).toContain('behavior');
    expect(fehler('.a { width: expression(alert(1)) }')).toContain('expression');
  });

  it('lehnt fremde Adressen ab, lässt eigene und data: durch', () => {
    expect(fehler('.a { background-image: url(https://fremd.example/x.png) }')).toContain(
      'Fremde Adresse'
    );
    expect(fehler('.a { background-image: url(//fremd.example/x.png) }')).toContain(
      'Fremde Adresse'
    );
    expect(() =>
      compileStylesheet('.a { background-image: url("/bilder/x.png") }', 'demo')
    ).not.toThrow();
    expect(() =>
      compileStylesheet('.a { background-image: url(data:image/gif;base64,AAAA) }', 'demo')
    ).not.toThrow();
  });

  it('lehnt zu große Stylesheets ab', () => {
    const gross = `.a { color: red } `.repeat(Math.ceil(MAX_SOURCE_BYTES / 18) + 10);
    expect(fehler(gross)).toContain('größer als');
  });

  it('lehnt ein Stylesheet ohne anwendbare Regel ab', () => {
    expect(fehler('/* nur ein Kommentar */')).toContain('keine anwendbare Regel');
  });
});

describe('Der eigene Käfig (Spike V7)', () => {
  it('macht die Scope-Wurzel zum Bezugsrahmen — als erste Regel jedes Artefakts', () => {
    // The declaration check already rejects `position: fixed`; this is the second, structural
    // line. It also holds what nobody thought of while checking.
    expect(compileStylesheet('.a { color: red }', 'demo').compiled).toMatch(
      /^\[data-app-scope="demo"\]\{transform:translateZ\(0\)\}\n/
    );
    expect(compileStylesheet('.a { color: red }', null).compiled).toMatch(
      /^\[data-app-scope\]\{transform:translateZ\(0\)\}\n/
    );
  });
});

describe('Prüfsumme und Hinweise', () => {
  it('liefert einen stabilen SHA-256 der Quelle', () => {
    const a = compileStylesheet('.a { color: red }', 'demo');
    const b = compileStylesheet('.a { color: red }', 'andere');
    // The source is the same, the scope is not — the hash describes the **source**.
    expect(a.sourceHash).toBe(b.sourceHash);
    expect(a.sourceHash).toMatch(/^[0-9a-f]{64}$/);
    expect(compileStylesheet('.a { color: blue }', 'demo').sourceHash).not.toBe(a.sourceHash);
  });

  it('warnt bei `.dark`, ohne zu sperren', () => {
    const e = compileStylesheet('.dark .a { color: red }', 'demo');
    expect(e.warnings.join(' ')).toContain('prefers-color-scheme');
    expect(e.compiled).toContain('[data-app-scope="demo"] .dark .a');
  });

  it('schweigt, wenn es nichts zu warnen gibt', () => {
    expect(compileStylesheet('.a { color: red }', 'demo').warnings).toEqual([]);
  });
});
