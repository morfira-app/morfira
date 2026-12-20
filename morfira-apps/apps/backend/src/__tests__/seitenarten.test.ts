import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CRUD_FORMS } from '@morfira/zod-schemas';
import { SYSTEM_PROMPT } from '../services/ai/system-prompt.js';
import { PAGE_ARCHETYPES } from '../services/ai/page-archetypes.js';
import { SECTION_KINDS } from '../services/ai/layout-composer.js';
import { AGENT_TOOLS } from '../services/ai/tools.js';
import { layoutBefunde } from '../services/ai/layout-befunde.js';
import { estimateTokens } from '../services/ai/ai-usage.js';

/**
 * Page types instead of a recipe (ADR 0487).
 *
 * The prompt prescribed a “Standard page anatomy”: text header, a row of 3–4 tiles,
 * main content. The assistant built it 16 times. Now a split with one source each applies:
 *
 * - **Rules for every page type** (header, tiles, one main list, master data, no link page,
 *   fill or scroll): authoritative in the help `design.seiten-anatomie`; the prompt names them in
 *   one line each.
 * - **Pattern per page type**: only in the registry's `hint` (`page-archetypes.ts`), shown in the
 *   description of `layout_page`.
 *
 * Plus the upper limit for the prompt: it must not grow silently.
 */

const APPS = join(import.meta.dirname, '..', '..', '..', '..');
const read = (p: string) => readFileSync(join(APPS, p), 'utf8');
const HILFE = read('docs/help/design/seiten-anatomie.md');
const SPEC = read('db/help-content/design.ts');
const layoutPage = AGENT_TOOLS.find((t) => t.definition.name === 'layout_page')!.definition;
const designAbschnitt = SYSTEM_PROMPT.slice(
  SYSTEM_PROMPT.indexOf('Design & layout'),
  SYSTEM_PROMPT.indexOf('You can also act as a Skill Generator')
);

/**
 * State after ADR 0491 (ADR 0490: 30,032 characters, section 3,322 — style, readable selection values,
 * `check_app` before completion and `design.feinschliff` were added, “Content quality”, the
 * device half-sentence of placement and “you built it, you know” went; ADR 0489: 30,040 characters, section 3,330 — the sentence on the
 * screenshot was added, the paragraph “Then LOOK” became shorter for it; ADR 0487: 30,074 characters, section
 * “Design & layout” 3,362; before that, `master` 42a953db: 30,488 characters ≈ 7,622 tokens, section 3,776).
 * Counted the way usage tracking estimates (`estimateTokens`: characters / 4, rounded up). Whoever
 * lengthens the prompt raises this number deliberately — and justifies in the ADR why it does not belong in the help or
 * a tool description.
 */
const PROMPT_ZEICHEN_HOECHSTENS = 30_015;
const DESIGN_ZEICHEN_HOECHSTENS = 3_300;

describe('Prompt: Seitenarten statt Rezept', () => {
  it('schreibt keinen Text-Kopf und keine Kachelreihe mehr vor', () => {
    expect(SYSTEM_PROMPT).not.toContain('Standard page anatomy');
    expect(SYSTEM_PROMPT).not.toContain("a 'text' element as page header");
    expect(SYSTEM_PROMPT).not.toMatch(/row of 3-4 KPI tiles/i);
    expect(designAbschnitt).toContain("Never a 'text' element as header");
  });

  it('sagt, dass look_at_page ein Bildschirmfoto mitgeben kann und was damit zu tun ist (ADR 0490)', () => {
    const blick = designAbschnitt.slice(designAbschnitt.indexOf('Then LOOK at the page'));
    expect(blick).toMatch(
      /may attach a\s+screenshot: name what it shows against the listed points, fix that too/
    );
    expect(blick).toContain('[Platform acceptance check]');
  });

  it('nennt den Seitenkopf und die Seitenarten', () => {
    expect(designAbschnitt).toContain("a 'page-header' element");
    expect(designAbschnitt).toMatch(/PAGE TYPES, not one recipe/);
    // The header cannot remote-control the table (ADR 0482) — the main action is something else.
    expect(designAbschnitt).toContain('"new row" stays on the table');
  });

  it('nennt jede Regel in einer Zeile und verweist auf die Hilfe', () => {
    const zeilen = {
      kopf: "(1) Header: a 'page-header' element",
      kacheln: '(2) Tiles only if each leads to an action',
      hauptliste: '(3) ONE main list; further lists go into ONE tabs element',
      stammdaten: '(4) Master data: generate_crud_page',
      verweise: '(5) No page made of links: the menu is the folder',
      fuellen: 'whether it fills the screen or scrolls',
    };
    for (const [regel, text] of Object.entries(zeilen)) {
      expect(designAbschnitt, regel).toContain(text);
    }
    expect(designAbschnitt).toContain("'design.seiten-anatomie'");
  });

  it('nennt nur eine Bauform, die generate_crud_page kennt', () => {
    const form = /generate_crud_page \(form "([a-z-]+)"\)/.exec(designAbschnitt)?.[1];
    expect(CRUD_FORMS).toContain(form);
  });

  it('wächst nicht still: Obergrenze für Zeichen und geschätzte Tokens', () => {
    expect(SYSTEM_PROMPT.length).toBeLessThanOrEqual(PROMPT_ZEICHEN_HOECHSTENS);
    expect(estimateTokens(SYSTEM_PROMPT.length)).toBeLessThanOrEqual(
      estimateTokens(PROMPT_ZEICHEN_HOECHSTENS)
    );
    expect(designAbschnitt.length).toBeLessThanOrEqual(DESIGN_ZEICHEN_HOECHSTENS);
  });
});

describe('Muster je Seitenart: die Registry ist die Quelle', () => {
  it('jede Seitenart hat ein Muster — kurz, ohne Text-Kopf', () => {
    expect(PAGE_ARCHETYPES.length).toBeGreaterThanOrEqual(8);
    for (const a of PAGE_ARCHETYPES) {
      expect(a.hint.length, a.key).toBeGreaterThan(60);
      // Two, three sentences — they are in the tool description on every call.
      expect(a.hint.length, a.key).toBeLessThanOrEqual(230);
      expect(a.hint, a.key).not.toMatch(/\btext\b.*header|title\/text/i);
      for (const k of a.sections) expect(SECTION_KINDS, a.key).toContain(k);
      // Workspace only with a filling section — layout_page rejects it otherwise.
      if (a.fit) expect(a.fill, a.key).toBeDefined();
    }
  });

  it('die Startseite stapelt keine Listen mehr, sondern nimmt Reiter', () => {
    const start = PAGE_ARCHETYPES.find((a) => a.key === 'startseite')!;
    expect(start.sections).not.toContain('lists');
    expect(start.hint).toMatch(/ONE tabs element/);
  });

  it('Stammdaten sind eine Seitenart: eine füllende Tabelle, gebaut von generate_crud_page', () => {
    const s = PAGE_ARCHETYPES.find((a) => a.key === 'stammdaten')!;
    expect(s).toMatchObject({ sections: ['full'], fill: 'full', fit: 'viewport' });
    expect(s.hint).toContain('generate_crud_page');
  });

  it('layout_page zeigt jedes Muster mit füllen/scrollen — und den Kopf-Abschnitt ohne Text-Kopf', () => {
    for (const a of PAGE_ARCHETYPES) {
      expect(layoutPage.description).toContain(`- "${a.key}": ${a.hint} [sections`);
    }
    expect(layoutPage.description).toContain('; scrolls]');
    expect(layoutPage.description).toContain('; fit: "viewport"]');
    expect(layoutPage.description).not.toContain('title/text');
    // “lists” stays in the grammar, but no longer as a recipe for the start page.
    expect(layoutPage.description).not.toMatch(/use it for a start page/);
    expect(layoutPage.description).toContain('prefer ONE tabs element');
  });
});

describe('Die Hilfe `design.seiten-anatomie` ist die maßgebliche Fassung der Regeln', () => {
  it('nennt jede Seitenart der Registry — keine Liste läuft auseinander', () => {
    for (const a of PAGE_ARCHETYPES) expect(HILFE, a.key).toContain(`| \`${a.key}\` |`);
  });

  it('enthält alle sechs Regeln', () => {
    const regeln = {
      kopf: '**Kopf: der Seitenkopf mit der Hauptaktion — oder gar keiner.**',
      kacheln: '**Kacheln nur, wenn sie zu einer Handlung führen.**',
      hauptliste: '**Eine Hauptliste.**',
      stammdaten: '**Stammdaten: eine Tabelle, Anlegen im Dialog.**',
      verweise: '**Keine Seite aus Verweisen.**',
      fuellen: '**Füllen oder scrollen.**',
    };
    for (const [regel, text] of Object.entries(regeln)) expect(HILFE, regel).toContain(text);
    // The details that the prompt only hints at.
    for (const detail of [
      '`page-header`',
      '`emit_event`',
      '`#<urlKey>=<key>`',
      '`tone`',
      '`tabs[].count: true`',
      '`form: "dialog"`',
      '`set_navigation`',
      '`fit: "viewport"`',
    ]) {
      expect(HILFE, detail).toContain(detail);
    }
  });

  it('schreibt keinen Text-Kopf mehr vor', () => {
    expect(HILFE).not.toContain('ein `text`-Element: Seitentitel plus ein Satz Zweck');
    expect(HILFE).not.toMatch(/3–4 gleich große Kacheln/);
    expect(HILFE).toContain('Einen Kopf aus einem `text`-Element baut der Assistent nicht mehr');
  });

  it('das Beispiel benutzt die Felder, die layout_page wirklich nimmt', () => {
    expect(HILFE).toContain('"elementIds": [11]');
    expect(HILFE).not.toMatch(/"elements": \[/);
  });

  it('Hilfe-Datei und Spec stimmen überein (Generator gelaufen)', () => {
    expect(SPEC).toContain('**Kopf: der Seitenkopf mit der Hauptaktion — oder gar keiner.**');
  });
});

describe('Die Werkzeuge sagen dasselbe', () => {
  it('der Vorschlag zu „Seite ohne Kopf“ nennt den Seitenkopf, keinen Text', () => {
    // Three elements without a header in generation 1 — the linter reports it (ADR 0089/0478).
    const befunde = layoutBefunde(
      'start',
      [
        { id: 1, type: 'table', config: {} },
        { id: 2, type: 'kpi', config: {} },
        { id: 3, type: 'kpi', config: {} },
      ],
      {
        default: {
          items: [
            { elementId: 2, x: 0, y: 0, w: 3, h: 2 },
            { elementId: 3, x: 3, y: 0, w: 3, h: 2 },
            { elementId: 1, x: 0, y: 2, w: 12, h: 6 },
          ],
        },
      }
    );
    const kopf = befunde.find((b) => b.rule === 'designNoHeader');
    expect(kopf?.fix).toContain('page-header element');
    expect(kopf?.fix).not.toMatch(/text\/markdown title/);
  });
});
