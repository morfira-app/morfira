import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ContextTree, PageElement } from '@morfira/types';

/**
 * GUARD for ADR 0475 — the accent on the elements depends on the look generation.
 *
 * Generation 1 (without specification, without provider) carries the previous classes **literally**; generation 2
 * reads the tokens of the appearance. Checked on the roles themselves and on elements that
 * use them.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));

const getMock = vi.fn();
vi.mock('../../../lib/api-client.js', () => ({
  api: { get: getMock, post: vi.fn() },
  ApiClientError: class extends Error {},
}));
vi.mock('@tanstack/react-router', async (original) => ({
  ...(await original<object>()),
  useNavigate: () => vi.fn(),
  useParams: () => ({ appSlug: 'elektro' }),
}));

const { AKZENT_ROLLEN, PRIMAER_KNOPF, akzentKlasse, akzentStelle } = await import('../akzent.js');
const { OptikGenerationBereich } = await import('../../shell/optik-generation.js');
const { PageContextProvider } = await import('../../page-context/PageContextProvider.js');
const { default: LinkElement } = await import('../link/LinkElement.js');
const { default: WorkflowTriggerElement } =
  await import('../workflow-trigger/WorkflowTriggerElement.js');
const { default: TaskListElement } = await import('../task-list/TaskListElement.js');
const { ConfirmProvider } = await import('../../shared/ConfirmProvider.js');
const { formatCell } = await import('../table/formatters.js');
const { diagrammFarben } = await import('../chart/ChartElement.js');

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

const SEITE = {
  params: {},
  page: { PAGE_ID: 1, PAGE_NAME: 'T', PAGE_SLUG: 't', elements: {} },
  user: {},
  app: { APP_ID: 1 },
  sys: {},
  flow: {},
} as unknown as ContextTree;

function zeige(kind: ReactElement, generation: number | null): HTMLDivElement {
  const seite = createElement(PageContextProvider, { initialContext: SEITE, children: kind });
  const baum =
    generation === null
      ? seite
      : createElement(OptikGenerationBereich, { generation, children: seite });
  const div = document.createElement('div');
  document.body.appendChild(div);
  container = div;
  const r = createRoot(div);
  root = r;
  act(() => r.render(baum));
  return div;
}

function verweis(variant: 'link' | 'button'): ReactElement {
  const element = {
    id: 1,
    ref_name: 'v',
    element_type: 'link',
    config: { label: 'Weiter', url: '/x', variant },
  } as unknown as PageElement;
  return createElement(LinkElement, { element, initialData: [], appId: 1, pageId: 1 } as never);
}

describe('Akzent-Rollen (akzent.ts)', () => {
  it('Generation 1 ist das bisherige Blau, Generation 2 nie', () => {
    for (const rolle of AKZENT_ROLLEN) {
      expect(akzentKlasse(rolle, 1), rolle).toMatch(/\bblue-\d{2,3}\b/);
      expect(akzentKlasse(rolle, 2), rolle).not.toMatch(/blue-/);
    }
  });

  it('Generation 2 liest die Tokens des Erscheinungsbilds, mit dem bisherigen Blau als Rückfall', () => {
    for (const rolle of AKZENT_ROLLEN) {
      const klasse = akzentKlasse(rolle, 2);
      expect(klasse, rolle).toMatch(/var\(--app-accent,#2563eb\)|var\(--accent-text\)/);
    }
  });

  it('Generation 0, ungültige und höhere Werte: unter 2 der Bestand, ab 2 der Akzent', () => {
    expect(akzentKlasse('knopf', 0)).toBe(akzentKlasse('knopf', 1));
    expect(akzentKlasse('knopf', 3)).toBe(akzentKlasse('knopf', 2));
  });

  it('der Primärknopf ist die Fläche des Knopf-Elements, ab Generation 2 mit Kante (ADR 0543)', () => {
    expect(akzentKlasse('knopf', 2)).toBe(`${PRIMAER_KNOPF} ${akzentStelle('kante', 2)}`);
    expect(PRIMAER_KNOPF).toContain('bg-[var(--app-accent,#2563eb)]');
    expect(PRIMAER_KNOPF).toContain('text-[var(--accent-contrast,#fff)]');
  });
});

/**
 * The classes that apply on the desktop — without the tablet variants (`max-lg:`, `pointer-coarse:`) that
 * make the link a finger target (BA13). They are what has to stay literally as before.
 */
const amDesktop = (klasse: string) =>
  klasse
    .split(' ')
    .filter((k) => !k.startsWith('max-lg:') && !k.startsWith('pointer-coarse:'))
    .join(' ');

describe('Verweis-Element', () => {
  it('ohne Anbieter (Verwaltung, Bestand): exakt die bisherigen Klassen', () => {
    const knopf = zeige(verweis('button'), null).querySelector('a')!;
    expect(amDesktop(knopf.className)).toBe(
      'inline-flex items-center px-4 py-2 rounded-lg text-sm font-medium bg-blue-600 text-white hover:bg-blue-700 transition-colors'
    );
  });

  it('Generation 1: Knopf und Schrift blau wie bisher', () => {
    expect(amDesktop(zeige(verweis('link'), 1).querySelector('a')!.className)).toBe(
      'text-sm text-blue-600 dark:text-blue-400 hover:underline'
    );
  });

  it('am Tablet ein Fingerziel von 44 px — als Text und als Knopf (BA13)', () => {
    const text = zeige(verweis('link'), 1).querySelector('a')!.className.split(' ');
    for (const k of ['inline-flex', 'min-h-11', 'min-w-11', 'items-center']) {
      expect(text).toContain(`max-lg:${k}`);
      expect(text).toContain(`pointer-coarse:${k}`);
    }
    act(() => root!.unmount());
    root = undefined;
    const knopf = zeige(verweis('button'), 1).querySelector('a')!.className.split(' ');
    expect(knopf).toContain('max-lg:min-h-11');
    expect(knopf).toContain('pointer-coarse:min-h-11');
  });

  it('Generation 2: Knopf im Akzent, Schrift im Akzent als Schrift', () => {
    expect(zeige(verweis('button'), 2).querySelector('a')!.className).toContain(PRIMAER_KNOPF);
    act(() => root!.unmount());
    root = undefined;
    const schrift = zeige(verweis('link'), 2).querySelector('a')!.className;
    expect(schrift).toContain('text-[var(--accent-text)]');
    expect(schrift).not.toMatch(/blue-/);
  });
});

describe('Zell-Formatter', () => {
  const ctx = { locale: 'de', row: { url: 'https://x.de' }, rowIndex: 0 };
  const klasse = (generation?: number) =>
    (
      formatCell(
        'Klick',
        { type: 'link', params: { urlField: 'url' } } as never,
        generation === undefined ? ctx : { ...ctx, generation }
      ) as { props: { className: string } }
    ).props.className;

  it('ohne Generation im Kontext der alte Pfad', () => {
    expect(klasse()).toBe('text-blue-600 dark:text-blue-400 hover:underline');
    expect(klasse(1)).toBe(klasse());
  });

  it('ab Generation 2 der Akzent als Schrift', () => {
    // Since ADR 0544 with underline, if the link color is too close to the body text (`--verweis-unterstrich`).
    expect(klasse(2)).toBe(
      'text-[var(--accent-text)] [text-decoration-line:var(--verweis-unterstrich,none)] hover:underline'
    );
  });
});

describe('Diagramm-Farben', () => {
  it('Generation 1: die bisherige feste Palette, beginnend mit Indigo', () => {
    expect(diagrammFarben(undefined, 1)[0]).toBe('#6366f1');
  });

  it('Generation 2: erste Farbe der Akzent, danach die Tokens der Reihe', () => {
    const reihe = diagrammFarben(undefined, 2);
    expect(reihe[0]).toMatch(/^var\(--chart-1,#[0-9a-f]{6}\)$/);
    expect(reihe[1]).toMatch(/^var\(--chart-2,/);
    expect(reihe).toHaveLength(8);
  });

  it('ausdrücklich gesetzte Farben gewinnen in jeder Generation', () => {
    expect(diagrammFarben(['#ff0000'], 2)).toEqual(['#ff0000']);
    expect(diagrammFarben(['#ff0000'], 1)).toEqual(['#ff0000']);
  });
});

/**
 * Finding BP29: in an amber app the button “Angebotsprüfung starten” and the one that opens a task stood
 * in fixed blue next to amber ones. Checked on the two elements of that page; that no element carries a
 * blue button of its own any more is held by `akzent-ohne-blau.test.ts`.
 */
describe('Knöpfe der Workflow-Elemente (BP29)', () => {
  const mitRueckfrage = (kind: ReactElement) => createElement(ConfirmProvider, null as never, kind);
  const starter = () =>
    mitRueckfrage(
      createElement(WorkflowTriggerElement, {
        element: {
          id: 2,
          ref_name: 'starten',
          element_type: 'workflow-trigger',
          config: { workflowId: 16, buttonLabel: 'Prüfung starten' },
        } as unknown as PageElement,
        initialData: [],
        appId: 1,
        pageId: 1,
      } as never)
    );
  const knopf = (div: HTMLElement, text: string) =>
    [...div.querySelectorAll('button')].find((b) => b.textContent?.includes(text))!;

  it('Workflow starten: Bestand wörtlich die bisherigen Klassen, ab Generation 2 der Akzent', () => {
    const vorher =
      'px-3 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 transition-colors';
    for (const generation of [null, 1]) {
      const klassen = knopf(zeige(starter(), generation), 'Prüfung starten').className;
      expect(klassen.split(' ').sort()).toEqual(vorher.split(' ').sort());
      act(() => root!.unmount());
      root = undefined;
    }
    const neu = knopf(zeige(starter(), 2), 'Prüfung starten').className;
    expect(neu).toContain(PRIMAER_KNOPF);
    expect(neu).not.toMatch(/blue-/);
  });

  it('Aufgabe öffnen: im Bestand blau, ab Generation 2 der Akzent', async () => {
    getMock.mockImplementation((url: string) =>
      Promise.resolve({
        data: url.includes('/tasks?')
          ? [{ id: 7, runId: 12, type: 'task', title: 'Angebot prüfen', pageSlug: 'pruefen' }]
          : [],
      })
    );
    const liste = () =>
      mitRueckfrage(
        createElement(TaskListElement, {
          element: {
            id: 3,
            ref_name: 'aufgaben',
            element_type: 'task-list',
            config: { pageSlug: 'pruefen', autoRefresh: false },
          } as unknown as PageElement,
          initialData: [],
          appId: 1,
          pageId: 1,
        } as never)
      );
    for (const [generation, klasse] of [
      [1, 'bg-blue-600'],
      [2, PRIMAER_KNOPF],
    ] as const) {
      const div = zeige(liste(), generation);
      await act(async () => {});
      expect(knopf(div, 'element.taskList.open').className).toContain(klasse);
      act(() => root!.unmount());
      root = undefined;
    }
  });
});
