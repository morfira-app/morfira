import { describe, it, expect } from 'vitest';
import {
  elementIstKopf,
  hatSeitenKopf,
  htmlBeginntMitUeberschrift,
  markdownBeginntMitUeberschrift,
  seitenKopf,
  seitenTitel,
  type KopfElement,
  type KopfPlatz,
} from '../seiten-kopf.js';

/**
 * ADR 0478 — “page has a header” and the page title of the shell. Every edge case with a good case
 * against false alarms. The shapes come from the five demo bundles: header as Markdown text `# …`/`## …`
 * across the full width in row 0; pages without a header begin with a table, often with a form to its
 * right in the same row.
 */

const md = (id: number, content: unknown): KopfElement => ({
  id,
  element_type: 'text',
  config: { renderMode: 'markdown', content },
});
const typ = (
  id: number,
  element_type: string,
  config: Record<string, unknown> = {}
): KopfElement => ({
  id,
  element_type,
  config,
});
const platz = (elementId: number, y: number, x = 0): KopfPlatz => ({ elementId, x, y });

describe('Überschrift am Anfang eines Textes', () => {
  it('Markdown: `#` bis `######` mit Text — auch nach Leerzeilen', () => {
    expect(markdownBeginntMitUeberschrift('# Wochenabschluss\nWas diese Woche …')).toBe(true);
    expect(markdownBeginntMitUeberschrift('## Baustelle')).toBe(true);
    expect(markdownBeginntMitUeberschrift('\n\n   ###### Klein')).toBe(true);
    expect(markdownBeginntMitUeberschrift('# ${params.name}')).toBe(true);
  });

  it('Markdown: unterstrichene Überschrift (`===`, `---`)', () => {
    expect(markdownBeginntMitUeberschrift('Aufträge\n========\nText')).toBe(true);
    expect(markdownBeginntMitUeberschrift('Aufträge\r\n---')).toBe(true);
  });

  it('Markdown ohne Überschrift am Anfang: kein Kopf', () => {
    expect(markdownBeginntMitUeberschrift('Hier sehen Sie alle Aufträge.\n\n## Später')).toBe(
      false
    );
    expect(markdownBeginntMitUeberschrift('#hashtag ist keine Überschrift')).toBe(false);
    expect(markdownBeginntMitUeberschrift('#')).toBe(false);
    expect(markdownBeginntMitUeberschrift('    # eingerückt = Code')).toBe(false);
    expect(markdownBeginntMitUeberschrift('---\ntitel: x\n---')).toBe(false);
    expect(markdownBeginntMitUeberschrift('**Fett** ist keine Überschrift')).toBe(false);
    expect(markdownBeginntMitUeberschrift('')).toBe(false);
  });

  it('HTML: beginnt mit <h1> … <h6>, Kommentare und Leerraum davor zählen nicht', () => {
    expect(htmlBeginntMitUeberschrift('<h2 class="x">Titel</h2><p>…</p>')).toBe(true);
    expect(htmlBeginntMitUeberschrift('  <!-- Kopf -->\n<H1>Titel</H1>')).toBe(true);
    expect(htmlBeginntMitUeberschrift('<p>Hinweis</p><h1>später</h1>')).toBe(false);
    expect(htmlBeginntMitUeberschrift('<header>Titel</header>')).toBe(false);
  });
});

describe('Ist ein Element für sich ein Kopf?', () => {
  it('Text im Modus Markdown oder HTML mit Überschrift; `markdown` und `html` ebenso', () => {
    expect(elementIstKopf(md(1, '# Kunden'))).toBe(true);
    expect(elementIstKopf(typ(1, 'text', { renderMode: 'html', content: '<h1>K</h1>' }))).toBe(
      true
    );
    expect(elementIstKopf(typ(1, 'markdown', { content: '## Kunden' }))).toBe(true);
    expect(elementIstKopf(typ(1, 'html', { content: '<h3>Kunden</h3>' }))).toBe(true);
  });

  it('Text im Modus „Text“ ist ein Absatz — auch mit `#` am Anfang', () => {
    expect(elementIstKopf(typ(1, 'text', { content: '# Kunden' }))).toBe(false);
    expect(elementIstKopf(typ(1, 'text', { renderMode: 'text', content: '# Kunden' }))).toBe(false);
  });

  it('`markdown` mit Inhalt aus einer Datenzeile: unbekannt, also kein Kopf', () => {
    expect(elementIstKopf(typ(1, 'markdown', { content: '# x', sourceColumn: 'notiz' }))).toBe(
      false
    );
  });

  it('`page-header` (AP 2.1) ist immer ein Kopf, auch ohne Konfiguration', () => {
    expect(elementIstKopf(typ(1, 'page-header'))).toBe(true);
    expect(elementIstKopf({ id: 1, element_type: 'page-header' })).toBe(true);
  });

  it('`$i18n`-Inhalt im Bündel: die Standardsprache entscheidet', () => {
    expect(elementIstKopf(md(1, { $i18n: { de: '# Kunden', en: '# Customers' } }))).toBe(true);
    expect(elementIstKopf(md(1, { $i18n: { de: 'Hinweis', en: '# Customers' } }))).toBe(false);
  });

  it('Andere Typen sind nie ein Kopf', () => {
    for (const t of ['table', 'kpi', 'record-form', 'link', 'button', 'tabs', 'fragment']) {
      expect(elementIstKopf(typ(1, t, { content: '# x' }))).toBe(false);
    }
  });
});

describe('Seite hat einen Kopf (erstes Element in Bildschirm-Reihenfolge)', () => {
  it('Gut-Fall: Markdown-Kopf über voller Breite in Zeile 0 (Muster `/arch/start`)', () => {
    const elemente = [md(1, '## Wochenstart\nIhre Projekte …'), typ(2, 'kpi'), typ(3, 'table')];
    const b = seitenKopf(elemente, [platz(1, 0), platz(2, 2), platz(3, 5)]);
    expect(b).toEqual({ kopf: true, grund: 'kopf', elementId: 1 });
  });

  it('Seite beginnt mit einer Tabelle, Formular rechts daneben (Muster `/dach/kunden`): kein Kopf', () => {
    const elemente = [typ(1, 'table'), typ(2, 'record-form')];
    const b = seitenKopf(elemente, [platz(1, 0, 0), platz(2, 0, 8)]);
    expect(b).toEqual({ kopf: false, grund: 'kein-kopf-typ', elementId: 1 });
  });

  it('Bildschirm-, nicht Anlage-Reihenfolge: ein später angelegter Kopf oben zählt', () => {
    const elemente = [typ(1, 'table'), md(2, '# Kunden')];
    expect(hatSeitenKopf(elemente, [platz(1, 2), platz(2, 0)])).toBe(true);
    // Counterpart: header created last **and** placed at the bottom — none.
    expect(hatSeitenKopf(elemente, [platz(1, 0), platz(2, 8)])).toBe(false);
  });

  it('Mehrere Elemente in der ersten Zeile: das linke entscheidet', () => {
    const elemente = [typ(1, 'kpi'), md(2, '# Kunden'), typ(3, 'button')];
    expect(hatSeitenKopf(elemente, [platz(2, 0, 6), platz(1, 0, 0)])).toBe(false);
    expect(hatSeitenKopf(elemente, [platz(3, 0, 8), platz(2, 0, 0)])).toBe(true);
  });

  it('Text ohne Überschrift an erster Stelle: kein Kopf (der Titel kommt darüber)', () => {
    const elemente = [md(1, 'Bitte zuerst den Auftrag wählen.'), typ(2, 'table')];
    expect(seitenKopf(elemente, [platz(1, 0), platz(2, 2)])).toEqual({
      kopf: false,
      grund: 'ohne-ueberschrift',
      elementId: 1,
    });
  });

  it('Container (Zeile/Spalte) ist durchsichtig: sein erstes Kind entscheidet', () => {
    const elemente = [
      typ(1, 'container', { layout: 'row', children: [2, 3] }),
      md(2, '# Prüfung'),
      typ(3, 'button'),
      typ(4, 'table'),
    ];
    // The children additionally appear in the layout (as in the bundles) — they do not count as places of their own.
    const plaetze = [platz(1, 0), platz(2, 0), platz(3, 0, 6), platz(4, 3)];
    expect(seitenKopf(elemente, plaetze)).toEqual({ kopf: true, grund: 'kopf', elementId: 2 });

    const ohne = [typ(1, 'container', { children: [4] }), typ(4, 'table')];
    expect(hatSeitenKopf(ohne, [platz(1, 0)])).toBe(false);
    // Nested: container in container.
    const tief = [
      typ(1, 'container', { children: [2] }),
      typ(2, 'container', { children: [3] }),
      md(3, '# T'),
    ];
    expect(hatSeitenKopf(tief, [platz(1, 0)])).toBe(true);
    // Empty container: no header.
    expect(hatSeitenKopf([typ(1, 'container', { children: [] })], [platz(1, 0)])).toBe(false);
  });

  it('Reiter und Assistent sind nicht durchsichtig: oben steht die Reiterleiste', () => {
    const elemente = [typ(1, 'tabs', { tabs: [{ label: 'A', children: [2] }] }), md(2, '# A')];
    expect(seitenKopf(elemente, [platz(1, 0)]).grund).toBe('kein-kopf-typ');
    const assistent = [typ(1, 'wizard', { steps: [{ children: [2] }] }), md(2, '# A')];
    expect(hatSeitenKopf(assistent, [platz(1, 0)])).toBe(false);
  });

  it('Ein Dialog oben im Layout zählt nicht — er schwebt über der Seite', () => {
    const elemente = [
      typ(1, 'dialog', { children: [3] }),
      md(2, '# Kunden'),
      typ(3, 'record-form'),
    ];
    expect(hatSeitenKopf(elemente, [platz(1, 0), platz(2, 1), platz(3, 0)])).toBe(true);
    const ohneKopf = [typ(1, 'dialog', { children: [2] }), md(2, '# Im Dialog'), typ(3, 'table')];
    expect(hatSeitenKopf(ohneKopf, [platz(1, 0), platz(2, 0), platz(3, 1)])).toBe(false);
  });

  it('Kopf mit Sichtbarkeitsregeln: kein Kopf — er kann verschwinden', () => {
    const bedingt = typ(1, 'text', {
      renderMode: 'markdown',
      content: '# Neu',
      visibility: [{ sourceRef: 'modus', operator: '==', value: 'neu' }],
    });
    expect(seitenKopf([bedingt, typ(2, 'table')], [platz(1, 0), platz(2, 2)])).toEqual({
      kopf: false,
      grund: 'bedingt',
      elementId: 1,
    });
    // Good case: an empty rule list is not a condition.
    const leer = typ(1, 'text', { renderMode: 'markdown', content: '# Neu', visibility: [] });
    expect(hatSeitenKopf([leer], [platz(1, 0)])).toBe(true);
  });

  it('Layout je Gerät: es zählt das übergebene (aktive) Layout', () => {
    const elemente = [md(1, '# Kunden'), typ(2, 'table')];
    expect(hatSeitenKopf(elemente, [platz(1, 0), platz(2, 2)])).toBe(true);
    expect(hatSeitenKopf(elemente, [platz(2, 0), platz(1, 9)])).toBe(false);
  });

  it('Unexpandiertes Fragment (im Bündel) ist kein Kopf; zur Laufzeit zählen seine Elemente', () => {
    expect(hatSeitenKopf([typ(1, 'fragment', { fragmentName: 'kopf' })], [platz(1, 0)])).toBe(
      false
    );
    // Runtime: the server expanded the fragment (negative identifiers, ADR 0062).
    expect(hatSeitenKopf([md(-101, '# Aus dem Fragment')], [platz(-101, 0)])).toBe(true);
  });

  it('Leere Seite und Plätze ohne Element: kein Kopf', () => {
    expect(seitenKopf([], [])).toEqual({ kopf: false, grund: 'leer' });
    expect(seitenKopf([typ(1, 'table')], [platz(9, 0)])).toEqual({ kopf: false, grund: 'leer' });
  });
});

describe('Seitentitel der Hülle', () => {
  const mit = { generation: 2, hatKopf: true };
  const ohne = { generation: 2, hatKopf: false };

  it('Generation 1: wie bisher nur die ausdrückliche Überschrift', () => {
    expect(seitenTitel({ title: 'Kunden' }, { generation: 1, hatKopf: false })).toBeNull();
    expect(
      seitenTitel({ title: 'Kunden', heading: 'Alle Kunden' }, { generation: 1, hatKopf: true })
    ).toBe('Alle Kunden');
    expect(
      seitenTitel(
        { title: 'Kunden', heading: 'Alle Kunden', headingVisible: false },
        { generation: 1, hatKopf: false }
      )
    ).toBeNull();
  });

  it('Generation 2 ohne Kopf: der Titel der Seite', () => {
    expect(seitenTitel({ title: 'Kunden' }, ohne)).toBe('Kunden');
  });

  it('Generation 2 mit Kopf: keine zweite Überschrift', () => {
    expect(seitenTitel({ title: 'Wochenstart' }, mit)).toBeNull();
  });

  it('Ausdrückliche Überschrift gewinnt in jeder Generation', () => {
    expect(seitenTitel({ title: 'Kunden', heading: 'Kundenstamm' }, ohne)).toBe('Kundenstamm');
    expect(seitenTitel({ title: 'Kunden', heading: 'Kundenstamm' }, mit)).toBe('Kundenstamm');
  });

  it('Abgeschaltet (`headingVisible: false`): keine Überschrift', () => {
    expect(seitenTitel({ title: 'Kunden', headingVisible: false }, ohne)).toBeNull();
  });

  it('Ohne Titel (leer, nur Leerraum): keine leere Überschrift', () => {
    expect(seitenTitel({ title: '' }, ohne)).toBeNull();
    expect(seitenTitel({ title: '   ' }, ohne)).toBeNull();
    expect(seitenTitel({}, ohne)).toBeNull();
  });
});
