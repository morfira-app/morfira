import { describe, it, expect } from 'vitest';
import {
  collectDesignProblems,
  type DesignElement,
  type DesignLayouts,
} from '../design-problems.js';

// Guard of the design linter (level A, ADR 0089): every rule positive AND with the obvious good case
// negative — a linter that nags about what was intended gets switched off instead of followed.

/**
 * A text named `kopf` is the page header in these cases — since ADR 0482 what counts for that is what
 * the shell also counts (`hatSeitenKopf`): a text that begins with a heading.
 */
const KOPF_TEXT = { renderMode: 'markdown', content: '# Aufträge\n\nAlles, was offen ist.' };
const el = (id: number, type: string, ref?: string): DesignElement => ({
  id,
  type,
  ref: ref ?? null,
  ...(type === 'text' && ref === 'kopf' ? { config: KOPF_TEXT } : {}),
});
const item = (elementId: number, x: number, y: number, w: number, h: number) => ({
  elementId,
  x,
  y,
  w,
  h,
});

const keys = (elements: DesignElement[], layouts: DesignLayouts) =>
  collectDesignProblems(elements, layouts).map((p) => p.messageKey);

describe('collectDesignProblems', () => {
  it('meldet breite Typen unter 8 Spalten — volle Breite ist still', () => {
    const elements = [el(1, 'table', 'liste')];
    expect(keys(elements, { default: { items: [item(1, 0, 0, 6, 6)] } })).toContain(
      'problems.designWideElementNarrow'
    );
    expect(keys(elements, { default: { items: [item(1, 0, 0, 12, 6)] } })).toEqual([]);
  });

  it('eine Tabelle als Karten darf schmal stehen — die Karten stehen dann untereinander', () => {
    // Counter: cards narrow on the left, next to them the form of the selected order (ADR 0392).
    const layouts: DesignLayouts = {
      default: { items: [item(1, 0, 0, 4, 8), item(2, 4, 0, 8, 8)] },
    };
    const karten = { ...el(1, 'table', 'theke'), config: { options: { cards: true } } };
    expect(keys([karten, el(2, 'record-form', 'auftrag')], layouts)).not.toContain(
      'problems.designWideElementNarrow'
    );
    // The same table with columns remains a finding.
    expect(keys([el(1, 'table', 'theke'), el(2, 'record-form', 'auftrag')], layouts)).toContain(
      'problems.designWideElementNarrow'
    );
  });

  it('meldet ein verwaistes halbbreites Element — zentrierte Formulare (x > 0) sind gewollt', () => {
    const elements = [el(1, 'chart', 'umsatz'), el(2, 'text', 'kopf')];
    const orphan: DesignLayouts = {
      default: { items: [item(2, 0, 0, 12, 2), item(1, 0, 2, 6, 4)] },
    };
    expect(keys(elements, orphan)).toContain('problems.designOrphanHalf');

    const centered: DesignLayouts = {
      default: { items: [item(2, 0, 0, 12, 2), item(1, 2, 2, 6, 4)] },
    };
    expect(keys(elements, centered)).not.toContain('problems.designOrphanHalf');
  });

  it('ein einzelnes Element auf der Seite ist kein Waisen-Fall', () => {
    expect(keys([el(1, 'chart')], { default: { items: [item(1, 0, 0, 6, 4)] } })).not.toContain(
      'problems.designOrphanHalf'
    );
  });

  it('meldet uneinheitliche Höhen in einer Zeile — gleich hohe Paare sind still', () => {
    const elements = [el(1, 'chart', 'a'), el(2, 'chart', 'b')];
    expect(
      keys(elements, { default: { items: [item(1, 0, 0, 6, 4), item(2, 6, 0, 6, 6)] } })
    ).toContain('problems.designUnevenRow');
    expect(
      keys(elements, { default: { items: [item(1, 0, 0, 6, 4), item(2, 6, 0, 6, 4)] } })
    ).toEqual([]);
  });

  it('meldet eine Seite ab drei Elementen ohne Kopf-Element in der obersten Zeile', () => {
    const elements = [el(1, 'kpi', 'a'), el(2, 'kpi', 'b'), el(3, 'table', 'liste')];
    const ohneKopf: DesignLayouts = {
      default: { items: [item(1, 0, 0, 3, 2), item(2, 3, 0, 3, 2), item(3, 0, 2, 12, 6)] },
    };
    expect(keys(elements, ohneKopf)).toContain('problems.designNoHeader');

    const mitKopf = [el(4, 'text', 'kopf'), ...elements];
    const layout: DesignLayouts = {
      default: {
        items: [
          item(4, 0, 0, 12, 2),
          item(1, 0, 2, 3, 2),
          item(2, 3, 2, 3, 2),
          item(3, 0, 4, 12, 6),
        ],
      },
    };
    expect(keys(mitKopf, layout)).not.toContain('problems.designNoHeader');
  });

  describe('Kopf nach derselben Regel wie die Hülle (ADR 0482)', () => {
    const rest = [el(1, 'kpi', 'a'), el(2, 'kpi', 'b'), el(3, 'table', 'liste')];
    const unter = (kopfId: number, w = 12): DesignLayouts => ({
      default: {
        items: [
          item(kopfId, 0, 0, w, 1),
          item(1, 0, 1, 3, 2),
          item(2, 3, 1, 3, 2),
          item(3, 0, 3, 12, 6),
        ],
      },
    });

    it('der Seitenkopf ist ein Kopf', () => {
      expect(keys([el(9, 'page-header', 'kopf'), ...rest], unter(9))).not.toContain(
        'problems.designNoHeader'
      );
    });

    it('ein Hinweissatz ohne Überschrift oben ist keiner — vorher genügte jeder Text', () => {
      const hinweis: DesignElement = {
        id: 9,
        type: 'text',
        ref: 'hinweis',
        config: { content: 'Bitte zuerst den Kunden wählen.' },
      };
      expect(keys([hinweis, ...rest], unter(9))).toContain('problems.designNoHeader');
    });

    it('ein Kopf rechts neben einer Kachel ist keiner — gelesen wird von links oben', () => {
      const layout: DesignLayouts = {
        default: {
          items: [
            item(1, 0, 0, 3, 2),
            item(9, 3, 0, 9, 2),
            item(2, 0, 2, 3, 2),
            item(3, 0, 4, 12, 6),
          ],
        },
      };
      expect(keys([el(9, 'text', 'kopf'), ...rest], layout)).toContain('problems.designNoHeader');
      // Counterpart: the same text at the top left is the header.
      expect(keys([el(9, 'text', 'kopf'), ...rest], unter(9))).not.toContain(
        'problems.designNoHeader'
      );
    });

    it('ein Seitenkopf mit Sichtbarkeitsregel trägt die Seite nicht', () => {
      const bedingt: DesignElement = {
        id: 9,
        type: 'page-header',
        ref: 'kopf',
        config: { visibility: [{ ref: 'x', op: 'eq', value: 1 }] },
      };
      expect(keys([bedingt, ...rest], unter(9))).toContain('problems.designNoHeader');
    });
  });

  it('meldet mehr als drei verschiedene Spaltenbreiten', () => {
    const elements = [
      el(1, 'text'),
      el(2, 'chart'),
      el(3, 'chart'),
      el(4, 'image'),
      el(5, 'detail-card'),
    ];
    const wild: DesignLayouts = {
      default: {
        items: [
          item(1, 0, 0, 12, 2),
          item(2, 0, 2, 5, 4),
          item(3, 5, 2, 7, 4),
          item(4, 0, 6, 4, 4),
          item(5, 4, 6, 8, 4),
        ],
      },
    };
    expect(keys(elements, wild)).toContain('problems.designManyWidths');
  });

  it('volle Breite und Kennzahl-Kacheln zählen nicht als Spaltenbreite (Demo-Befund A9)', () => {
    // The dashboard from `layout_page`: header 12, four tiles of 3 each, list 8 + form 4, below that
    // two charts 6 + 6. Before, five widths — and the assistant pushed the form under the list.
    const elements = [
      el(1, 'text', 'kopf'),
      ...[2, 3, 4, 5].map((id) => el(id, 'kpi', `k${id}`)),
      el(6, 'table', 'liste'),
      el(7, 'record-form', 'formular'),
      el(8, 'chart', 'a'),
      el(9, 'chart', 'b'),
    ];
    const layout: DesignLayouts = {
      default: {
        items: [
          item(1, 0, 0, 12, 2),
          ...[2, 3, 4, 5].map((id, i) => item(id, i * 3, 2, 3, 2)),
          item(6, 0, 4, 8, 7),
          item(7, 8, 4, 4, 7),
          item(8, 0, 11, 6, 5),
          item(9, 6, 11, 6, 5),
        ],
      },
      mobile: { items: [item(1, 0, 0, 12, 2)] },
    };
    expect(keys(elements, layout)).toEqual([]);
  });

  it('eine Spalte neben einem hohen Formular ist keine unebene Zeile (Demo-Befund A9)', () => {
    // List and board on the left (8), a tall form on the right (4): same top edge, different
    // heights — but under the list the board closes the gap.
    const elements = [
      el(1, 'text', 'kopf'),
      el(2, 'table', 'liste'),
      el(3, 'kanban', 'board'),
      el(4, 'record-form', 'formular'),
    ];
    const layout = (mitBoard: boolean): DesignLayouts => ({
      default: {
        items: [
          item(1, 0, 0, 12, 2),
          item(2, 0, 2, 8, 6),
          ...(mitBoard ? [item(3, 0, 8, 8, 7)] : []),
          item(4, 8, 2, 4, 13),
        ],
      },
    });
    expect(keys(elements, layout(true))).toEqual([]);
    // Control case: without the board a gap of seven rows remains under the list.
    expect(keys(elements, layout(false))).toEqual(['problems.designUnevenRow']);
  });

  it('ein Suchfeld oder eine Kachel allein links ist nicht verwaist (Demo-Befund A9)', () => {
    const elements = [el(1, 'text', 'kopf'), el(2, 'search', 'suche'), el(3, 'table', 'liste')];
    const layout: DesignLayouts = {
      default: { items: [item(1, 0, 0, 12, 2), item(2, 0, 2, 4, 2), item(3, 0, 4, 12, 6)] },
    };
    expect(keys(elements, layout)).toEqual([]);
    const mitKachel = [el(1, 'text', 'kopf'), el(2, 'kpi', 'offen'), el(3, 'table', 'liste')];
    expect(keys(mitKachel, layout)).toEqual([]);
    // A chart alone in the left half remains a finding.
    const mitDiagramm = [el(1, 'text', 'kopf'), el(2, 'chart', 'umsatz'), el(3, 'table', 'liste')];
    const halb: DesignLayouts = {
      default: { items: [item(1, 0, 0, 12, 2), item(2, 0, 2, 6, 4), item(3, 0, 6, 12, 6)] },
    };
    expect(keys(mitDiagramm, halb)).toEqual(['problems.designOrphanHalf']);
  });

  it('meldet tote Vertikal-Lücken ab zwei Rasterzeilen', () => {
    const elements = [el(1, 'text', 'kopf'), el(2, 'table', 'liste')];
    expect(
      keys(elements, { default: { items: [item(1, 0, 0, 12, 2), item(2, 0, 5, 12, 6)] } })
    ).toContain('problems.designVerticalGap');
    expect(
      keys(elements, { default: { items: [item(1, 0, 0, 12, 2), item(2, 0, 2, 12, 6)] } })
    ).toEqual([]);
  });

  it('meldet eine unausgerichtete KPI-Zeile — die gleichmäßige Vierer-Reihe ist still', () => {
    const elements = [el(1, 'kpi', 'a'), el(2, 'status', 'b'), el(3, 'kpi', 'c')];
    expect(
      keys(elements, {
        default: { items: [item(1, 0, 0, 3, 2), item(2, 3, 0, 4, 2), item(3, 7, 0, 3, 2)] },
      })
    ).toContain('problems.designKpiRowUneven');
    // The even row is silent for THIS rule (designNoHeader applies separately —
    // three elements without a header are a separate, correct finding).
    expect(
      keys(elements, {
        default: { items: [item(1, 0, 0, 4, 2), item(2, 4, 0, 4, 2), item(3, 8, 0, 4, 2)] },
      })
    ).not.toContain('problems.designKpiRowUneven');
  });

  it('meldet ab fünf Elementen ein fehlendes Mobile-Layout', () => {
    const elements = [1, 2, 3, 4, 5].map((i) => el(i, 'text'));
    const items = elements.map((e, i) => item(e.id, 0, i * 2, 12, 2));
    expect(keys(elements, { default: { items } })).toContain('problems.designNoMobileLayout');
    expect(keys(elements, { default: { items }, mobile: { items } })).not.toContain(
      'problems.designNoMobileLayout'
    );
  });

  it('ignoriert Layout-Items ohne Element und leere Layouts', () => {
    expect(collectDesignProblems([], {})).toEqual([]);
    expect(
      collectDesignProblems([el(1, 'text')], { default: { items: [item(99, 0, 0, 6, 2)] } })
    ).toEqual([]);
  });
});

describe('Kontrastregel im Design-Linter (ADR 0094)', () => {
  const seite = { default: { items: [{ elementId: 1, x: 0, y: 0, w: 12, h: 2 }] } };
  const el = [{ id: 1, type: 'text', ref: 'kopf' }];

  it('schweigt ohne Erscheinungsbild — der Aufrufer muss es nicht kennen', () => {
    const keys = collectDesignProblems(el, seite).map((p) => p.messageKey);
    expect(keys.filter((k) => k.startsWith('problems.designContrast'))).toEqual([]);
  });

  it('meldet einen zu schwachen Akzent je Farbschema', () => {
    const befunde = collectDesignProblems(el, seite, { accent: '#ffe680' }).filter((p) =>
      p.messageKey.startsWith('problems.designContrast')
    );
    // Pale yellow fails on white, on the dark surface it holds.
    expect(befunde).toHaveLength(1);
    expect(befunde[0]!.messageKey).toBe('problems.designContrast_accentOnSurface');
    expect(befunde[0]!.severity).toBe('warning');
    expect(befunde[0]!.messageParams).toMatchObject({ scheme: 'light', required: 3 });
  });

  it('schweigt bei einem Akzent, der in beiden Schemata trägt', () => {
    const befunde = collectDesignProblems(el, seite, {
      accent: '#2563eb',
      accentDark: '#51a2ff',
    }).filter((p) => p.messageKey.startsWith('problems.designContrast'));
    expect(befunde).toEqual([]);
  });
});

describe('Füllende Elemente im Design-Linter (ADR 0187)', () => {
  it('meldet ein füllendes Element mit mehr als drei Rasterzeilen darunter — drei sind still', () => {
    const elements = [el(1, 'text', 'kopf'), el(2, 'table', 'liste'), el(3, 'text', 'fuss')];
    const layout = (fussH: number): DesignLayouts => ({
      default: {
        items: [
          item(1, 0, 0, 12, 2),
          { ...item(2, 0, 2, 12, 6), fillY: true },
          item(3, 0, 8, 12, fussH),
        ],
      },
      mobile: { items: [item(1, 0, 0, 12, 2)] },
    });
    expect(keys(elements, layout(4))).toContain('problems.designFillCrowded');
    expect(keys(elements, layout(3))).not.toContain('problems.designFillCrowded');
  });

  it('füllende Elemente darunter teilen sich den Rest — sie nehmen nichts (Demo-Befund A9)', () => {
    const elements = [el(1, 'text', 'kopf'), el(2, 'table', 'liste'), el(3, 'kanban', 'board')];
    const layout = (boardFuellt: boolean): DesignLayouts => ({
      default: {
        items: [
          item(1, 0, 0, 12, 2),
          { ...item(2, 0, 2, 12, 6), fillY: true },
          { ...item(3, 0, 8, 12, 6), ...(boardFuellt ? { fillY: true } : {}) },
        ],
      },
      mobile: { items: [item(1, 0, 0, 12, 2)] },
    });
    expect(keys(elements, layout(true))).toEqual([]);
    // Control case: if the board does not fill, it eats six rows from the list.
    expect(keys(elements, layout(false))).toEqual(['problems.designFillCrowded']);
  });

  it('meldet ein füllendes Element unter dem sichtbaren Bereich einer scrollenden Seite (EL9)', () => {
    // Write-offs after maintenance run 926: header, history (6 rows), below it the filling selection.
    const elements = [el(1, 'text', 'kopf'), el(2, 'table', 'verlauf'), el(3, 'table', 'wahl')];
    const tief: DesignLayouts = {
      default: {
        items: [
          item(1, 0, 0, 12, 2),
          item(2, 0, 2, 12, 6),
          { ...item(3, 0, 8, 12, 6), fillY: true },
        ],
      },
      mobile: { items: [item(1, 0, 0, 12, 2)] },
    };
    expect(keys(elements, tief)).toEqual(['problems.designFillBelowFold']);
    // Good case: directly under the header it really fills (goods receipt).
    const oben: DesignLayouts = {
      default: {
        items: [
          item(1, 0, 0, 12, 2),
          { ...item(3, 0, 2, 12, 6), fillY: true },
          item(2, 0, 8, 12, 2),
        ],
      },
      mobile: { items: [item(1, 0, 0, 12, 2)] },
    };
    expect(keys(elements, oben)).not.toContain('problems.designFillBelowFold');
    // Good case: on a workspace the grid divides the height, so nothing scrolls twice there.
    expect(
      keys(elements, { ...tief, default: { ...tief.default, fit: 'viewport' } })
    ).not.toContain('problems.designFillBelowFold');
  });

  it('meldet eine Arbeitsfläche ohne füllendes Element — mit einem ist sie still', () => {
    const elements = [el(1, 'text', 'kopf'), el(2, 'table', 'liste')];
    const ohne: DesignLayouts = {
      default: { fit: 'viewport', items: [item(1, 0, 0, 12, 2), item(2, 0, 2, 12, 6)] },
    };
    const mit: DesignLayouts = {
      default: {
        fit: 'viewport',
        items: [item(1, 0, 0, 12, 2), { ...item(2, 0, 2, 12, 6), fillY: true }],
      },
    };
    expect(keys(elements, ohne)).toContain('problems.designViewportWithoutFill');
    expect(keys(elements, mit)).not.toContain('problems.designViewportWithoutFill');
  });

  // ADR 0486: generation 2 calculates with what the shell shows — the platform title above a page
  // without a header (ADR 0478) and the header at the height of its content (ADR 0482).
  describe('ab Optik-Generation 2', () => {
    const seite = [el(1, 'table', 'a'), el(2, 'chart', 'b'), el(3, 'table', 'c')];
    const ohneKopf: DesignLayouts = {
      default: { items: [item(1, 0, 0, 12, 4), item(2, 0, 4, 12, 4), item(3, 0, 8, 12, 4)] },
      mobile: { items: [item(1, 0, 0, 12, 4)] },
    };
    const mit = (generation: number, seitenMeta: Record<string, unknown> = { title: 'Aufträge' }) =>
      collectDesignProblems(seite, ohneKopf, undefined, { generation, seitenMeta }).map(
        (p) => p.messageKey
      );

    it('kopflose Seite: der Plattform-Titel ist die Überschrift — abgeschaltet bleibt der Befund', () => {
      expect(mit(1)).toContain('problems.designNoHeader');
      expect(mit(2)).not.toContain('problems.designNoHeader');
      expect(mit(2, { title: 'Aufträge', headingVisible: false })).toContain(
        'problems.designNoHeader'
      );
      // Without a title the shell sets nothing.
      expect(mit(2, {})).toContain('problems.designNoHeader');
    });

    it('die Generation kommt auch aus dem Erscheinungsbild', () => {
      const keysAusBild = collectDesignProblems(
        seite,
        ohneKopf,
        { generation: 2 },
        {
          seitenMeta: { title: 'Aufträge' },
        }
      ).map((p) => p.messageKey);
      expect(keysAusBild).not.toContain('problems.designNoHeader');
    });

    const fuellend = (oben: number, kopf: boolean): DesignLayouts => ({
      default: {
        items: [
          ...(kopf ? [item(1, 0, 0, 12, 2)] : []),
          { ...item(2, 0, oben, 12, 6), fillY: true },
        ],
      },
      mobile: { items: [item(2, 0, 0, 12, 2)] },
    });
    const tiefe = (layouts: DesignLayouts, generation: number, kopf: boolean) =>
      collectDesignProblems(
        kopf ? [el(1, 'text', 'kopf'), el(2, 'table', 'liste')] : [el(2, 'table', 'liste')],
        layouts,
        undefined,
        { generation, seitenMeta: { title: 'Liste' } }
      ).map((p) => p.messageKey);

    it('füllend unter dem Bildschirm: der Plattform-Titel schiebt 44 px nach unten', () => {
      // y 6 = 408 px: in generation 1 still above it, with the title 452 px — below it.
      expect(tiefe(fuellend(6, false), 1, false)).not.toContain('problems.designFillBelowFold');
      expect(tiefe(fuellend(6, false), 2, false)).toContain('problems.designFillBelowFold');
    });

    it('füllend unter dem Bildschirm: der Text-Kopf zählt ab Generation 2 mit seiner Inhaltshöhe', () => {
      // y 7 = 476 px; the text header (2 rows = 136 px) is 80 px of content + gap high → 428 px.
      expect(tiefe(fuellend(7, true), 1, true)).toContain('problems.designFillBelowFold');
      expect(tiefe(fuellend(7, true), 2, true)).not.toContain('problems.designFillBelowFold');
    });

    it('ein Seitenkopf-Element zählt in jeder Generation mit seiner Inhaltshöhe', () => {
      const els = [
        { id: 1, type: 'page-header', ref: 'kopf', config: { title: 'Liste' } },
        el(2, 'table', 'liste'),
      ];
      const k = collectDesignProblems(els, fuellend(7, true), undefined, { generation: 1 }).map(
        (p) => p.messageKey
      );
      expect(k).not.toContain('problems.designFillBelowFold');
    });
  });
});
