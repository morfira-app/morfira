import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act, lazy } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * Findings of the GaLaBau demo run (ADR 0501).
 *
 * One promise per item, at the smallest building block that carries it:
 * - GL10 row coloring wins against the zebra (all generations — a bug).
 * - GL7 the message of a rule across several rows instead of the collective sentence.
 * - GL8/GL11 column ranking: naming and editable columns stay, identifiers give way;
 *   unranked columns give way after the ranked ones; freed space is filled up.
 * - GL9 menu column fixed only from `lg` (generation 2 only).
 * - GL4 the placeholder of a lazily loading child element reports `aria-busy`.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
  initReactI18next: { type: '3rdParty', init: () => undefined },
}));
// An element's shell (page context, error boundary) is not the subject here.
vi.mock('../features/page-viewer/ElementWrapper.js', () => ({
  ElementWrapper: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock('../lib/api-client.js', () => ({ api: { get: vi.fn(), post: vi.fn(), delete: vi.fn() } }));

const { default: DataTable } = await import('../features/elements/table/DataTable.js');
const { OptikGenerationBereich } = await import('../features/shell/optik-generation.js');
const { recordIssueText } = await import('../lib/api-error-text.js');
const { vorgabeRangfolge, ergaenzendeRangfolge, pickHiddenColumns } =
  await import('../features/elements/table/responsive-columns.js');
const { navColumnClass, switcherWrapClass, nurUnterhalbClass } =
  await import('../features/shell/mobile-nav.js');
const { default: ElementChild } = await import('../features/elements/ElementChild.js');
const { registerElement } = await import('../features/elements/registry.js');

let container: HTMLDivElement;
let root: Root;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function mount(node: React.ReactElement) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(node));
}

describe('GL10 — Zeilenfärbung gegen Zebra (ADR 0501)', () => {
  const zeilen = [
    { nr: 'R-1', tage: 40 },
    { nr: 'R-2', tage: 35 },
    { nr: 'R-3', tage: 33 },
    { nr: 'R-4', tage: 3 },
  ];
  const spalten = [
    {
      id: 'nr',
      header: 'Nr.',
      accessor: (r: (typeof zeilen)[number]) => r.nr,
      cell: (r: (typeof zeilen)[number]) => r.nr,
    },
  ];

  for (const generation of [1, 2]) {
    it(`Generation ${generation}: eine Zeile mit Fläche trägt keine Zebra-Klasse, eine ohne schon`, () => {
      mount(
        createElement(OptikGenerationBereich, {
          generation,
          children: createElement(DataTable<(typeof zeilen)[number]>, {
            data: zeilen,
            columns: spalten,
            rowClassName: (r) => (r.tage > 30 ? 'bg-red-50 text-red-700' : undefined),
          }),
        })
      );
      const trs = [...container.querySelectorAll('tbody tr')];
      expect(trs).toHaveLength(4);
      // Row 2 (index 1) is odd and red: before, the zebra class won.
      expect(trs[1]!.className).toContain('bg-red-50');
      expect(trs[1]!.className).not.toContain('bg-[var(--table-zebra)]');
      // Row 4 (index 3) without a surface keeps the zebra.
      expect(trs[3]!.className).toContain('bg-[var(--table-zebra)]');
    });
  }

  it('eine Formatierung ohne Fläche (fett) lässt das Zebra stehen', () => {
    mount(
      createElement(DataTable<(typeof zeilen)[number]>, {
        data: zeilen,
        columns: spalten,
        rowClassName: () => 'font-semibold',
      })
    );
    const trs = [...container.querySelectorAll('tbody tr')];
    expect(trs[1]!.className).toContain('bg-[var(--table-zebra)]');
  });
});

describe('GL7 — Regel über mehrere Zeilen', () => {
  const SAMMELSATZ = 'Eine Regel über mehrere Zeilen ist verletzt.';
  const t = ((k: string) => (k === 'errors.recordIssue.group_rule' ? SAMMELSATZ : k)) as never;
  it('zeigt den Text des Admins, wenn der Server die Regel fand (bound = Name)', () => {
    expect(
      recordIssueText(
        {
          field: 'kolonne',
          code: 'group_rule',
          message: 'Diese Kolonne ist an mindestens einem dieser Tage schon eingeplant.',
          bound: 'kolonne_frei',
        },
        t
      )
    ).toBe('Diese Kolonne ist an mindestens einem dieser Tage schon eingeplant.');
  });
  it('ohne gefundene Regel bleibt der übersetzte Sammelsatz', () => {
    expect(recordIssueText({ code: 'group_rule', message: 'rule x violated' }, t)).toBe(SAMMELSATZ);
  });
});

describe('GL8/GL11 — Spalten-Rangfolge', () => {
  it('Angebote: Kunde (benennend) und bearbeitbare Spalte bleiben vor Beträgen, Kennung weicht zuerst', () => {
    const rang = vorgabeRangfolge([
      { field: 'nummer' },
      { field: 'kunde' },
      { field: 'titel' },
      { field: 'status', formatter: { type: 'badge' } },
      { field: 'netto', formatter: { type: 'money' } },
      { field: 'kolonne', edit: { type: 'select' } },
      { field: 'kundennr' },
    ]);
    expect(rang['nummer']).toBeUndefined();
    // Lower stays longer.
    expect(rang['kunde']!).toBeLessThan(rang['netto']!);
    expect(rang['kolonne']!).toBeLessThan(rang['netto']!);
    expect(rang['netto']!).toBeLessThan(rang['titel']!);
    expect(rang['kundennr']!).toBeGreaterThan(rang['titel']!);
  });

  it('gemischte Ränge: ungerankte Spalten weichen nach den gerankten — keine bleibt fest', () => {
    const r = ergaenzendeRangfolge([
      { field: 'kundennr' },
      { field: 'name' },
      { field: 'ort' },
      { field: 'telefon', responsivePriority: 1 },
      { field: 'email', responsivePriority: 2 },
    ]);
    expect(Object.keys(r).sort()).toEqual(['name', 'ort']);
    expect(Math.max(r['name']!, r['ort']!)).toBeLessThan(1);
    // One below the other as in the default: place (text) gives way before the name (naming).
    expect(r['ort']!).toBeGreaterThan(r['name']!);
  });

  it('Auffüllen: eine schmale Spalte kommt in die Lücke zurück, die eine breite hinterließ', () => {
    const spalten = [
      { id: 'nr', width: 120 },
      { id: 'kunde', width: 300, responsivePriority: 101 },
      { id: 'std', width: 70, responsivePriority: 206 },
      { id: 'brutto', width: 200, responsivePriority: 205 },
      { id: 'aktionen', width: 230 },
    ];
    // 920 px needed, 760 available: drop std and brutto (650 < 728). Afterwards 70 fits in again.
    expect([...pickHiddenColumns(760, spalten, false, 32)].sort()).toEqual(['brutto', 'std']);
    expect([...pickHiddenColumns(760, spalten, false, 32, true)]).toEqual(['brutto']);
  });
});

describe('GL9 — Menüspalte am Tablet (nur Generation 2)', () => {
  it('Generation 1 unverändert ab md, Generation 2 ab lg', () => {
    expect(navColumnClass(false)).toContain('hidden md:flex');
    expect(navColumnClass(false, 'lg')).toContain('hidden lg:flex');
    // `relative` instead of `static` since ADR 0541 (reference of the texture layer) — in the flow as before.
    expect(navColumnClass(true, 'lg')).toContain('lg:relative');
    expect(switcherWrapClass(false, 'lg').split(' ')).toEqual(['hidden', 'lg:flex']);
    expect(nurUnterhalbClass('md')).toBe('md:hidden');
    expect(nurUnterhalbClass('lg')).toBe('lg:hidden');
  });
});

describe('GL4 — Platzhalter eines nachladenden Kind-Elements', () => {
  it('meldet aria-busy, damit der Blick wartet statt einen grauen Balken zu fotografieren', () => {
    registerElement({
      type: 'gl4-probe',
      component: lazy(() => new Promise<never>(() => undefined)),
    } as never);
    (window as unknown as Record<string, unknown>)['__appHubPageElements'] = [
      { id: 9, element_type: 'gl4-probe', config: {} },
    ];
    mount(createElement(ElementChild, { elementId: 9, childData: [], appId: 1, pageId: 1 }));
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
  });
});

describe('GL6 — „Mit dem Elternsatz festschreiben“ im Datenmodell-Editor', () => {
  it('liest, zeigt und speichert parentLock am Verweisfeld — Umbenennen zieht mit', async () => {
    const { draftFromSchema, draftToPayload } =
      await import('../features/admin/schema-editor/schema-draft.js');
    const draft = draftFromSchema({
      collection: 'rechnungspositionen',
      fields: [
        { name: 'rechnung', type: 'reference', reference: { collection: 'rechnungen' } },
        { name: 'menge', type: 'number' },
      ],
      parentLock: { via: 'rechnung' },
    } as never);
    expect(draft.parentLockRowId).toBe(draft.fields[0]!.rowId);
    expect(draftToPayload(draft).parentLock).toEqual({ via: 'rechnung' });
    draft.fields[0]!.name = 'beleg';
    expect(draftToPayload(draft).parentLock).toEqual({ via: 'beleg' });
    // No reference field any more: no rule.
    draft.fields[0]!.type = 'text';
    expect(draftToPayload(draft).parentLock).toBeUndefined();
  });
});
