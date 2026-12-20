import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act, type ComponentType, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ContextTree, PageElement } from '@morfira/types';

/**
 * ADR 0173 — what the page makes of foreign values. Values from the URL, from data rows and from
 * inputs end up in HTML, in addresses, in styles and in exported files; at every one of these
 * places they are **data**, never markup, target or formula.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));
// The calendar reads the data model of its resources (ADR 0303) — here without a network.
// The calendar triggers clicks via the router (ADR 0304) — here without a router.
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => () => {} }));
vi.mock('../lib/api-client.js', () => ({
  api: { get: vi.fn(() => Promise.resolve({ data: {} })) },
}));

const { PageContextProvider } = await import('../features/page-context/PageContextProvider.js');
const { mitNachladen } = await import('./kalender-umgebung.js');
const { default: TextElement } = await import('../features/elements/text/TextElement.js');
const { default: LinkElement } = await import('../features/elements/link/LinkElement.js');
const { default: CalendarElement } =
  await import('../features/elements/calendar/CalendarElement.js');
const { default: SwimlaneElement } =
  await import('../features/elements/swimlane/SwimlaneElement.js');
const { sanitizeUrl } = await import('../features/elements/table/formatters.js');
const { buildTableCsv } = await import('../features/elements/table/table-csv.js');
const { sheetToCsv, buildSheet } =
  await import('../features/elements/spreadsheet/spreadsheet-model.js');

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
});

function render(
  Komponente: ComponentType<never>,
  element: Partial<PageElement>,
  params: Record<string, string> = {},
  initialData: unknown[] = []
): HTMLDivElement {
  const tree: ReactElement = createElement(PageContextProvider, {
    initialContext: {
      params,
      page: { PAGE_ID: 1, PAGE_NAME: 'T', PAGE_SLUG: 't', elements: {} },
      user: {},
      app: { APP_ID: 1 },
      sys: {},
      flow: {},
    } as unknown as ContextTree,
    children: mitNachladen(
      createElement(Komponente, {
        element: { id: 1, ref_name: 'e', config: {}, ...element },
        initialData,
        appId: 1,
        pageId: 1,
      } as never)
    ),
  });
  const div = document.createElement('div');
  document.body.appendChild(div);
  container = div;
  const r = createRoot(div);
  root = r;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  act(() => r.render(createElement(QueryClientProvider, { client }, tree)));
  return div;
}

describe('Text-Element im HTML-Modus: eingesetzte Werte sind Text', () => {
  it('macht aus einem URL-Parameter kein Markup', () => {
    const div = render(
      TextElement as ComponentType<never>,
      {
        element_type: 'text',
        config: { renderMode: 'html', content: '<p>Hallo ${params.name}</p>' },
      },
      { name: '<a href="https://example.test">Bitte neu anmelden</a>' }
    );
    expect(div.querySelector('p')).not.toBeNull();
    expect(div.querySelector('a')).toBeNull();
    expect(div.textContent).toContain('<a href="https://example.test">Bitte neu anmelden</a>');
  });

  it('bereinigt auch die Vorlage selbst', () => {
    const div = render(TextElement as ComponentType<never>, {
      element_type: 'text',
      config: { renderMode: 'html', content: '<img src="x" onerror="alert(1)"><b>fett</b>' },
    });
    expect(div.querySelector('b')?.textContent).toBe('fett');
    expect(div.querySelector('img')?.getAttribute('onerror')).toBeNull();
  });
});

describe('Adressen aus fremden Werten', () => {
  it('sanitizeUrl weist protokoll-relative und verschleierte Schemata ab', () => {
    expect(sanitizeUrl('//example.test/pfad')).toBeNull();
    expect(sanitizeUrl('\\\\example.test')).toBeNull();
    expect(sanitizeUrl('/\\example.test')).toBeNull();
    expect(sanitizeUrl('java\tscript:alert(1)')).toBeNull();
    expect(sanitizeUrl('/apps/demo/seite')).toBe('/apps/demo/seite');
    expect(sanitizeUrl('https://example.test')).toBe('https://example.test');
  });

  it('das Link-Element setzt keine unsichere Adresse als Ziel', () => {
    const div = render(
      LinkElement as ComponentType<never>,
      { element_type: 'link', config: { label: 'Weiter', url: '${params.ziel}' } },
      { ziel: 'javascript:alert(1)' }
    );
    expect(div.querySelector('a')).toBeNull();
    expect(div.textContent).toBe('Weiter');
  });

  it('das Link-Element behält eine gewöhnliche Adresse', () => {
    const div = render(
      LinkElement as ComponentType<never>,
      { element_type: 'link', config: { label: 'Weiter', url: '/apps/demo/${params.ziel}' } },
      { ziel: 'detail' }
    );
    expect(div.querySelector('a')?.getAttribute('href')).toBe('/apps/demo/detail');
  });
});

describe('Farben aus Datenzeilen reisen nur geprüft in den Stil', () => {
  const heute = new Date().toISOString().slice(0, 10);

  it('Kalender', () => {
    const div = render(
      CalendarElement as ComponentType<never>,
      {
        element_type: 'calendar',
        config: { colorColumn: 'farbe' },
        data_source: { type: 'record' } as never,
      },
      {},
      [
        { date: heute, title: 'Böse', farbe: 'url(https://example.test/x.png)' },
        { date: heute, title: 'Gut', farbe: '#ff0000' },
      ]
    );
    const termine = [...div.querySelectorAll('[data-testid="calendar-bar"]')];
    const boese = termine.find((s) => s.textContent === 'Böse')!;
    const gut = termine.find((s) => s.textContent === 'Gut')!;
    expect(boese.getAttribute('style') ?? '').not.toContain('url(');
    expect(gut.getAttribute('style') ?? '').toMatch(/255, 0, 0|#ff0000/);
  });

  it('Swimlane', () => {
    const div = render(
      SwimlaneElement as ComponentType<never>,
      {
        element_type: 'swimlane',
        config: { laneColumn: 'lane', stageColumn: 'stage', colorColumn: 'farbe' },
      },
      {},
      [{ lane: 'A', stage: 'S', title: 'Karte', farbe: 'var(--fremd)' }]
    );
    // The card itself (with a colored edge), not the cell around it — that has the same text.
    const karte = div.querySelector<HTMLDivElement>('div.border-l-4')!;
    expect(karte.textContent).toBe('Karte');
    expect(karte.getAttribute('style') ?? '').not.toContain('var(--fremd)');
    expect(karte.getAttribute('style') ?? '').toContain('border-left-color');
  });
});

describe('CSV-Exporte im Browser neutralisieren Formeln', () => {
  it('Tabellen-Export', () => {
    const csv = buildTableCsv(['Name', 'Betrag'], [['=HYPERLINK("https://example.test")', -5]]);
    expect(csv).toBe('"Name","Betrag"\n"\'=HYPERLINK(""https://example.test"")","-5"');
  });

  it('Blatt-Export', () => {
    const sheet = buildSheet({ name: 'S', rows: [{ a: '@SUM(1)', b: '-2,5' }] });
    expect(sheetToCsv(sheet)).toBe('a,b\n\'@SUM(1),"-2,5"');
  });
});
