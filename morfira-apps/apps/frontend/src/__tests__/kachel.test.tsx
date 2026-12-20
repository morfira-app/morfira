import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ContextTree, PageElement } from '@morfira/types';

/**
 * GUARD for ADR 0484 — the tile, second version.
 *
 * 1. **Generation 1 without new fields: literally the old markup** — `kpi` and `metric-group`, compared
 *    with the HTML that the elements produced before ADR 0484 (pinned down here as text).
 * 2. **New fields in generation 1:** subline and click target take effect, icon and tone do not.
 * 3. **Generation 2:** icon square, tone as surface + edge + symbol + screen-reader text, number at token size,
 *    subline single-line, no duplication of the value.
 * 4. **Click target:** tab of the same page via the anchor (foreign pairs stay, no router), page
 *    with filter via the router; without a target no link.
 * 5. Badge and row format: generation 1 literally, generation 2 tone tokens.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));
const navigate = vi.fn();
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => navigate,
  useParams: () => ({}),
}));
vi.mock('../lib/api-client.js', () => ({
  api: { get: vi.fn(() => new Promise(() => {})), post: vi.fn(), delete: vi.fn() },
}));

// The icon sets register on load (as in the app via the navigation).
await import('../features/icons/index.js');
const { default: KpiElement } = await import('../features/elements/kpi/KpiElement.js');
const { default: MetricGroupElement } =
  await import('../features/elements/metric-group/MetricGroupElement.js');
const { PageContextProvider } = await import('../features/page-context/PageContextProvider.js');
const { OptikGenerationBereich } = await import('../features/shell/optik-generation.js');
const { kachelUnterzeile, kachelZiel, kennzahlenSpalten } =
  await import('../features/elements/kpi/kachel.js');
const { formatCell } = await import('../features/elements/table/formatters.js');
const { matchRowFormat, ROW_FORMAT_STYLES } =
  await import('../features/elements/table/row-format.js');

const context = {
  params: { status: 'offen' },
  page: { PAGE_ID: 1, PAGE_NAME: 'Test', PAGE_SLUG: 'test', elements: {} },
  user: { USERNAME: 'tester', DISPLAY_NAME: 'Tester', USER_ID: '1' },
  app: { APP_ID: 1, APP_NAME: 'Test' },
  sys: {},
  flow: {},
} as unknown as ContextTree;

const el = (type: string, config: Record<string, unknown>): PageElement =>
  ({
    id: 7,
    app_id: 1,
    page_id: 1,
    element_type: type,
    ref_name: 'zahl',
    config,
    data_source: null,
    sort_order: 1,
    is_active: true,
  }) as unknown as PageElement;

let container: HTMLDivElement | undefined;
let root: Root | undefined;
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  navigate.mockClear();
  window.history.replaceState(null, '', '/');
});

/** `generation: null` — without a provider; `kontext: false` — without page context (like the preview). */
function render(node: ReactNode, generation: number | null = null, kontext = true): HTMLDivElement {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const mitKontext = kontext
    ? createElement(PageContextProvider, { initialContext: context, children: node })
    : node;
  act(() =>
    root!.render(
      generation === null
        ? mitKontext
        : createElement(OptikGenerationBereich, { generation, children: mitKontext })
    )
  );
  return container;
}

const kpi = (config: Record<string, unknown>, rows: unknown[], generation: number | null = null) =>
  render(
    createElement(KpiElement, {
      element: el('kpi', config),
      initialData: rows,
      appId: 1,
      pageId: 1,
    } as never),
    generation
  );

/**
 * The HTML of `kpi` and `metric-group` before ADR 0484 (generation 1, without the card of generation 2) —
 * from `KpiElement.tsx`/`MetricGroupElement.tsx` of `master` `b3005516`, rendered with the same
 * inputs. If one character changes, the existing data without a choice changes (E2).
 */
const KPI_ALT =
  '<div class="h-full flex flex-col justify-center px-5 py-4 bg-white dark:bg-gray-800 rounded-lg border border-gray-100 dark:border-gray-700 shadow-sm"><p class="text-sm font-medium text-gray-500 dark:text-gray-400 mb-1">Offen</p><div class="flex items-end gap-3"><span class="text-3xl font-bold leading-none text-gray-900 dark:text-gray-100" style="color: rgb(220, 38, 38);">4 €</span><span class="text-sm font-medium mb-0.5 text-green-600 dark:text-green-400">▲&nbsp;2.5 %</span></div></div>';
const GRUPPE_ALT =
  '<div class="h-full grid gap-3" style="grid-template-columns: repeat(auto-fit, minmax(max(8rem, calc((100% - 1 * 0.75rem) / 2)), 1fr));"><div class="flex flex-col justify-center px-4 py-3 bg-white dark:bg-gray-800 rounded-lg border border-gray-100 dark:border-gray-700 shadow-sm"><p class="text-xs font-medium text-gray-500 dark:text-gray-400 mb-1 truncate">A</p><span class="text-2xl font-bold leading-none text-gray-900 dark:text-gray-100">1</span></div><div class="flex flex-col justify-center px-4 py-3 bg-white dark:bg-gray-800 rounded-lg border border-gray-100 dark:border-gray-700 shadow-sm"><p class="text-xs font-medium text-gray-500 dark:text-gray-400 mb-1 truncate">B</p><span class="text-2xl font-bold leading-none text-gray-900 dark:text-gray-100" style="color: rgb(220, 38, 38);">5</span></div></div>';

const KPI_BESTAND = {
  label: 'Offen',
  valueColumn: 'n',
  suffix: ' €',
  trendColumn: 'd',
  trendFormat: 'percent',
  thresholds: [{ value: 1, color: '#dc2626' }],
};
const GRUPPE_BESTAND = {
  columns: 2,
  metrics: [
    { label: 'A', column: 'a' },
    { label: 'B', column: 'b', thresholds: [{ value: 1, color: '#dc2626' }] },
  ],
};

describe('Kachel: Generation 1 ohne neue Felder ändert kein Zeichen', () => {
  for (const generation of [null, 1]) {
    const name = generation === null ? 'ohne Generation' : 'Generation 1';
    it(`${name}: kpi wie vorher`, () => {
      const c = kpi(KPI_BESTAND, [{ n: 4, d: 2.5 }], generation);
      expect(c.innerHTML).toBe(KPI_ALT);
    });
    it(`${name}: metric-group wie vorher`, () => {
      const c = render(
        createElement(MetricGroupElement, {
          element: el('metric-group', GRUPPE_BESTAND),
          initialData: [{ a: 1, b: 5 }],
        } as never),
        generation
      );
      expect(c.innerHTML).toBe(GRUPPE_ALT);
    });
  }
  it('Generation 1: Icon und Ton wirken nicht', () => {
    const c = kpi(
      { ...KPI_BESTAND, icon: 'boxicons:bx-error', tone: 'kritisch' },
      [{ n: 4, d: 2.5 }],
      1
    );
    expect(c.innerHTML).toBe(KPI_ALT);
  });
});

describe('Kachel: Unterzeile und Klickziel wirken in jeder Generation', () => {
  it('Generation 1 mit Unterzeile: eine Zeile mehr, sonst das alte Markup', () => {
    const c = kpi(
      { label: 'Offen', valueColumn: 'n', subtitle: 'in ${row.p} Projekten' },
      [{ n: 4, p: 3 }],
      1
    );
    const zeile = c.querySelector<HTMLElement>('[data-kachel-unterzeile]')!;
    expect(zeile.textContent).toBe('in 3 Projekten');
    expect(zeile.className).toContain('truncate');
    expect(zeile.title).toBe('in 3 Projekten');
  });

  it('Generation 1 mit Klickziel: ein Verweis mit Fokusring und Pfeil', () => {
    const c = kpi({ label: 'Offen', valueColumn: 'n', url: '#reiter=maengel' }, [{ n: 4 }], 1);
    const a = c.querySelector('a')!;
    expect(a.getAttribute('href')).toBe('#reiter=maengel');
    expect(a.className).toContain('focus-visible:ring-2');
    expect(a.className).toContain('cursor-pointer');
    expect(a.querySelector('svg')).not.toBeNull();
  });
});

describe('Kachel: Generation 2', () => {
  it('ohne neue Felder: Tokens statt Grauklassen, kein Icon, kein Ton, kein Verweis', () => {
    const c = kpi({ label: 'Offen', valueColumn: 'n' }, [{ n: 4 }], 2);
    expect(c.innerHTML).not.toMatch(/gray-\d/);
    expect(c.querySelector('[data-kachel-zahl]')!.className).toContain(
      'text-[length:var(--kachel-zahl-groesse,26px)]'
    );
    expect(c.querySelector('[data-kachel-icon]')).toBeNull();
    expect(c.querySelector('[data-kachel-kante]')).toBeNull();
    expect(c.querySelector('a')).toBeNull();
  });

  it('kritisch aus Schwellen: Fläche getönt, Kante, Zeichen im Quadrat, Vorlese-Text', () => {
    const c = kpi(
      {
        label: 'Überfällige Mängel',
        valueColumn: 'n',
        thresholds: [
          { value: 0, tone: 'gut' },
          { value: 1, tone: 'kritisch' },
        ],
      },
      [{ n: 8 }],
      2
    );
    const wurzel = c.firstElementChild as HTMLElement;
    expect(wurzel.className).toContain('var(--ton-kritisch)_var(--ton-toenung,7%)');
    // The card's background is gone — two `bg-…` would be decided by the order in the stylesheet.
    expect(wurzel.className).not.toContain('bg-[var(--abschnitt-flaeche');
    expect(wurzel.className).toContain('[border-color:color-mix(in_oklab,var(--ton-kritisch)_30%,var(--edge))]!');
    expect(c.querySelector('[data-kachel-kante]')!.className).toContain('w-[var(--ton-kante,3px)]');
    // Without an icon of its own the square carries the tone's symbol.
    expect(c.querySelector('[data-kachel-icon] svg')).not.toBeNull();
    expect(c.textContent).toContain('elements.kachel.ton.kritisch');
  });

  it('gut: keine Fläche, keine Kante — aber Zeichen und Vorlese-Text', () => {
    const c = kpi(
      { label: 'Über Budget', valueColumn: 'n', thresholds: [{ value: 0, tone: 'gut' }] },
      [{ n: 0 }],
      2
    );
    expect((c.firstElementChild as HTMLElement).className).not.toContain('--ton-gut)_var');
    expect(c.querySelector('[data-kachel-kante]')).toBeNull();
    expect(c.querySelector('[data-kachel-icon]')!.className).toContain('--ton-gut-schrift');
    expect(c.textContent).toContain('elements.kachel.ton.gut');
  });

  it('eigenes Icon und Ton: Zeichen klein neben der Zahl', () => {
    const c = kpi(
      { label: 'Rechnungen', valueColumn: 'n', icon: 'boxicons:bx-receipt', tone: 'warnung' },
      [{ n: 2 }],
      2
    );
    const quadrat = c.querySelector('[data-kachel-icon]')!;
    expect(quadrat.className).toContain('--ton-warnung-schrift');
    // The own icon stands in the square, the tone's symbol next to the number.
    expect(quadrat.innerHTML).toContain('bx-receipt');
    expect(c.querySelector('[data-kachel-zeichen]')).not.toBeNull();
  });

  it('neutral: kein Zeichen, keine Fläche', () => {
    const c = kpi({ label: 'Fristen', valueColumn: 'n', tone: 'neutral' }, [{ n: 4 }], 2);
    expect(c.querySelector('[data-kachel-icon]')).toBeNull();
    expect(c.querySelector('[data-kachel-zeichen]')).toBeNull();
    expect(c.querySelector('.sr-only')).toBeNull();
  });

  it('Beschriftung und Unterzeile einzeilig mit vollem Text im Hinweis', () => {
    const lang = 'Offene Rechnungen (brutto, alle Projekte und Bauherren)';
    const c = kpi({ label: lang, valueColumn: 'n', subtitle: lang }, [{ n: 4 }], 2);
    const titel = c.querySelector<HTMLElement>(`[title="${lang}"].truncate`);
    expect(titel).not.toBeNull();
    expect(c.querySelector('[data-kachel-unterzeile]')!.className).toContain('truncate');
  });
});

describe('Kachel: nie derselbe Wert zweimal', () => {
  const zahl = (n: number) => n.toLocaleString('de');
  it('Unterzeile aus der Wertespalte entfällt', () => {
    expect(kachelUnterzeile({ subtitleColumn: 'summe' }, { summe: 49385 }, 'summe', zahl)).toBe(
      null
    );
    expect(
      kachelUnterzeile({ subtitle: 'davon ${row.summe}' }, { summe: 49385 }, 'summe', zahl)
    ).toBe(null);
  });
  it('eine andere Spalte bleibt, auch bei gleicher Zahl; Zahlen in der Sprache der Oberfläche', () => {
    expect(kachelUnterzeile({ subtitle: 'in ${row.p} Projekten' }, { n: 4, p: 4 }, 'n', zahl)).toBe(
      'in 4 Projekten'
    );
    expect(kachelUnterzeile({ subtitleColumn: 'x' }, { x: 12345 }, 'n', zahl)).toBe('12.345');
    expect(
      kachelUnterzeile({ subtitle: 'nächste:', subtitleColumn: 'x' }, { x: 'Do' }, 'n', zahl)
    ).toBe('nächste: Do');
    expect(kachelUnterzeile({}, { n: 1 }, 'n', zahl)).toBe(null);
  });
  it('am Element: die Doppelung erscheint nicht', () => {
    const c = kpi({ label: 'Offen', valueColumn: 'n', subtitleColumn: 'n' }, [{ n: 4 }], 2);
    expect(c.querySelector('[data-kachel-unterzeile]')).toBeNull();
  });
});

describe('Kachel: Klickziel', () => {
  it('Ziel-Arten und Prüfung', () => {
    const id = (s: string) => s;
    expect(kachelZiel('#reiter=maengel', id)).toEqual({ href: '#reiter=maengel', art: 'anker' });
    expect(kachelZiel('/arch/rechnungen?status=offen', id)).toEqual({
      href: '/arch/rechnungen?status=offen',
      art: 'seite',
    });
    expect(kachelZiel('?x=1', id)?.art).toBe('seite');
    expect(kachelZiel('https://example.org', id)?.art).toBe('extern');
    expect(kachelZiel('javascript:alert(1)', id)).toBeNull();
    expect(kachelZiel('/x?y=${params.fehlt}', id)).toBeNull();
    expect(kachelZiel('', id)).toBeNull();
    expect(kachelZiel('#', id)).toBeNull();
  });

  it('Reiter derselben Seite: Anker gesetzt, fremde Paare bleiben, kein Router', () => {
    window.history.replaceState(null, '', '/arch/start#tage=7');
    const c = kpi({ label: 'Mängel', valueColumn: 'n', url: '#reiter=maengel' }, [{ n: 8 }], 2);
    const a = c.querySelector('a')!;
    expect(a.getAttribute('data-kachel-ziel')).toBe('anker');
    act(() => a.click());
    const paare = new URLSearchParams(window.location.hash.slice(1));
    expect(paare.get('reiter')).toBe('maengel');
    expect(paare.get('tage')).toBe('7');
    expect(navigate).not.toHaveBeenCalled();
  });

  it('Seite mit Filter: über den Router, Parameter aus dem Seitenkontext eingesetzt', async () => {
    const c = kpi(
      { label: 'Rechnungen', valueColumn: 'n', url: '/arch/rechnungen?status=${params.status}' },
      [{ n: 2 }],
      2
    );
    const a = c.querySelector('a')!;
    expect(a.getAttribute('href')).toBe('/arch/rechnungen?status=offen');
    act(() => a.click());
    await vi.waitFor(() =>
      expect(navigate).toHaveBeenCalledWith({ to: '/arch/rechnungen?status=offen' })
    );
  });

  it('${row.…} im Ziel setzt Werte der Datenzeile ein', () => {
    const c = kpi({ label: 'X', valueColumn: 'n', url: '/a/b?p=${row.p}' }, [{ n: 1, p: 9 }], 2);
    expect(c.querySelector('a')!.getAttribute('href')).toBe('/a/b?p=9');
  });

  it('mit Strg-Klick bleibt es beim Browser', () => {
    const c = kpi({ label: 'X', valueColumn: 'n', url: '/a/b' }, [{ n: 1 }], 2);
    const a = c.querySelector('a')!;
    const ev = new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true });
    act(() => {
      a.dispatchEvent(ev);
    });
    expect(navigate).not.toHaveBeenCalled();
  });
});

describe('Kennzahlen-Gruppe ab Generation 2', () => {
  it('bricht nach der Breite des Elements um: 4 → 2 → 1, nie 3 + 1', () => {
    expect(kennzahlenSpalten(4, 0)).toBe(4);
    expect(kennzahlenSpalten(4, 1200)).toBe(4);
    expect(kennzahlenSpalten(4, 700)).toBe(2);
    expect(kennzahlenSpalten(4, 300)).toBe(1);
    expect(kennzahlenSpalten(3, 500)).toBe(2);
    expect(kennzahlenSpalten(6, 700)).toBe(3);
  });
  it('je Metrik Ton, Unterzeile, Klickziel und formatter', () => {
    const c = render(
      createElement(MetricGroupElement, {
        element: el('metric-group', {
          metrics: [
            {
              label: 'Summe',
              column: 's',
              formatter: { type: 'money', params: { currency: 'EUR', precision: 0 } },
              thresholds: [{ value: 1, tone: 'warnung' }],
              subtitle: '${row.n} Rechnungen',
              url: '#reiter=rechnungen',
            },
          ],
        }),
        initialData: [{ s: 1200, n: 3 }],
      } as never),
      2
    );
    expect(c.querySelector('[data-kachel-unterzeile]')!.textContent).toBe('3 Rechnungen');
    expect(c.querySelector('a')!.getAttribute('href')).toBe('#reiter=rechnungen');
    expect(c.querySelector('[data-kachel-zahl]')!.textContent).toContain('€');
    expect(c.textContent).toContain('elements.kachel.ton.warnung');
  });
});

describe('Plakette und Zeilenformat: Töne ab Generation 2', () => {
  const plakette = (generation: number, colors?: Record<string, string>) => {
    const node = formatCell(
      'offen',
      { type: 'badge', ...(colors ? { params: { colors } } : {}) },
      { locale: 'de', row: {}, rowIndex: 0, generation }
    );
    const c = render(node as ReactNode, null, false);
    return c.firstElementChild as HTMLElement;
  };
  it('Generation 1: wörtlich die alten Klassen', () => {
    expect(plakette(1, { offen: 'red' }).className).toBe(
      `px-2 py-0.5 rounded-full text-xs font-medium ${ROW_FORMAT_STYLES.red}`
    );
    expect(plakette(1).className).toBe(
      'px-2 py-0.5 rounded-full text-xs font-medium bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200'
    );
  });
  it('Generation 2: Preset und Ton-Name lesen die Ton-Tokens, ohne Farbe neutral', () => {
    expect(plakette(2, { offen: 'red' }).getAttribute('data-ton')).toBe('kritisch');
    expect(plakette(2, { offen: 'warnung' }).className).toContain('--ton-warnung-schrift');
    expect(plakette(2).getAttribute('data-ton')).toBe('neutral');
    expect(plakette(2, { offen: 'red' }).className).toContain(
      'rounded-[var(--plakette-rundung,4px)]'
    );
  });
  it('Zeilenformat: Generation 1 wörtlich, Generation 2 Ton-Tokens', () => {
    const regel = [{ field: 's', op: '==' as const, value: 'x', style: 'red' as const }];
    expect(matchRowFormat({ s: 'x' }, regel)).toBe(ROW_FORMAT_STYLES.red);
    expect(matchRowFormat({ s: 'x' }, regel, 1)).toBe(ROW_FORMAT_STYLES.red);
    expect(matchRowFormat({ s: 'x' }, regel, 2)).toContain('--ton-kritisch-schrift');
  });
});

describe('Editor: Ziel-Wahl', () => {
  it('bietet Reiter mit Adress-Namen und die aktiven Seiten der App an', async () => {
    const { zielVorschlaege } = await import('../features/page-editor/KachelFelder.js');
    const v = zielVorschlaege(
      [
        {
          element_type: 'tabs',
          config: {
            urlKey: 'reiter',
            tabs: [{ label: 'Fristen', key: 'fristen' }, { label: 'Mängel' }],
          },
        },
        { element_type: 'tabs', config: { tabs: [{ label: 'ohne Namen' }] } },
        { element_type: 'kpi', config: {} },
      ],
      [
        { id: 1, slug: 'start', parent_id: null, meta: { title: 'Start' } },
        { id: 2, slug: 'alt', parent_id: null, meta: { title: 'Alt' }, is_active: false },
      ],
      'arch'
    );
    expect(v.reiter).toEqual([
      { wert: '#reiter=fristen', text: 'Fristen' },
      { wert: '#reiter=2', text: 'Mängel' },
    ]);
    expect(v.seiten).toEqual([{ wert: '/arch/start', text: 'Start' }]);
  });
});
