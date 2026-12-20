import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * The network of a page (ADR 0530).
 *
 * The promises: real links, suggestions and missing pages are distinguishable in the picture; a
 * click on a page opens it in the notebook; a suggestion is first chosen, then linked —
 * **no click on the picture silently changes a text**; what is already connected is not suggested.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, o?: Record<string, unknown>) => (o?.['title'] ? `${key}:${o['title']}` : key),
    i18n: { language: 'de' },
  }),
}));
const getMock = vi.fn();
const postMock = vi.fn();
class ApiClientError extends Error {}
vi.mock('../../../../lib/api-client.js', () => ({
  api: { get: getMock, post: postMock, put: vi.fn(), patch: vi.fn(), delete: vi.fn() },
  ApiClientError,
}));

const {
  netzAufbauen,
  abschnittsFarbe,
  ausgehend,
  mitBeschriftung,
  beschriftungsPlatz,
  VORSCHLAEGE_JE_ART,
} = await import('../notebook-netz-model.js');
const { default: NotebookNetz } = await import('../NotebookNetz.js');
const { default: NotebookSidebar } = await import('../NotebookSidebar.js');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const GRAPH = {
  center: 'm',
  nodes: [
    { id: 'm', title: 'Dach Meier', folder: 'Kunden/Meier', missing: false },
    { id: 'a', title: 'Ziegel', folder: 'Material', missing: false },
    { id: 'b', title: 'Angebot', folder: 'Kunden', missing: false },
    { id: 'missing:gerüst', title: 'Gerüst', folder: null, missing: true },
  ],
  edges: [
    { from: 'm', to: 'a' },
    { from: 'b', to: 'm' },
    { from: 'm', to: 'missing:gerüst' },
  ],
};

describe('das Netz als Modell', () => {
  it('unterscheidet Mitte, Seite und fehlende Seite; Abstand von der Mitte', () => {
    const n = netzAufbauen(GRAPH, null);
    expect(n.knoten.map((k) => [k.id, k.art, k.abstand])).toEqual([
      ['m', 'mitte', 0],
      ['a', 'seite', 1],
      ['b', 'seite', 1],
      ['missing:gerüst', 'fehlt', 1],
    ]);
    expect(n.knoten.find((k) => k.art === 'fehlt')!.noteId).toBeNull();
    expect(n.kanten.every((k) => k.art === 'verweis')).toBe(true);
  });

  it('schlägt nur vor, was noch nicht im Bild ist, je Art höchstens fünf', () => {
    const verwandt = [
      { id: 'a', title: 'Ziegel' }, // already connected
      ...Array.from({ length: 7 }, (_, i) => ({ id: `r${i}`, title: `R${i}` })),
    ];
    const n = netzAufbauen(GRAPH, {
      related: verwandt,
      mentions: [
        { id: 'r0', title: 'R0' }, // already suggested as “Verwandt” (related)
        { id: 'x', title: 'Rinne', count: 2 },
      ],
    });
    const vorschlaege = n.knoten.filter((k) => k.art === 'vorschlag');
    expect(vorschlaege).toHaveLength(VORSCHLAEGE_JE_ART + 1);
    expect(vorschlaege.map((k) => k.noteId)).not.toContain('a');
    expect(vorschlaege.find((k) => k.noteId === 'x')!.mode).toBe('mention');
    expect(vorschlaege.find((k) => k.noteId === 'r0')!.mode).toBe('see_also');
    expect(n.kanten.filter((k) => k.art === 'vorschlag').every((k) => k.from === 'm')).toBe(true);
  });

  it('färbt nach dem nächsten Abschnitt darüber, der eine Farbe hat', () => {
    const ordner = [
      { path: 'Kunden', position: 0, color: 'gruen' as const },
      { path: 'Kunden/Meier', position: 1, color: null },
    ];
    expect(abschnittsFarbe('Kunden/Meier', ordner)).toBe('gruen');
    expect(abschnittsFarbe('Kunden', ordner)).toBe('gruen');
    expect(abschnittsFarbe('Material', ordner)).toBeNull();
    expect(abschnittsFarbe(null, ordner)).toBeNull();
  });

  it('„Ausgehend“: nur Verweise der Mitte, vorhandene vor fehlenden', () => {
    expect(ausgehend(GRAPH).map((n) => n.title)).toEqual(['Ziegel', 'Gerüst']);
  });

  it('beschriftet alle, wenn sie passen — sonst nur Mitte, fehlende Seiten und Vorschläge', () => {
    const k = { id: 'x', title: 'X', folder: null, noteId: 'x', abstand: 1 };
    const platz = beschriftungsPlatz(220);
    expect(platz).toBe(8);
    expect(beschriftungsPlatz(1200)).toBe(40);
    expect(mitBeschriftung({ ...k, art: 'seite' as const }, 8, platz)).toBe(true);
    expect(mitBeschriftung({ ...k, art: 'seite' as const }, 23, platz)).toBe(false);
    expect(mitBeschriftung({ ...k, art: 'mitte' as const }, 23, platz)).toBe(true);
    expect(mitBeschriftung({ ...k, art: 'fehlt' as const }, 23, platz)).toBe(true);
    expect(mitBeschriftung({ ...k, art: 'vorschlag' as const }, 23, platz)).toBe(true);
  });
});

// ─────────────────────────────────────────────────────────────────── Component

let container: HTMLElement | null = null;
let root: Root | null = null;
const onOpen = vi.fn();
const onChanged = vi.fn();
const onCreateLinked = vi.fn();

async function warten() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

async function zeige(props: Record<string, unknown> = {}) {
  const c = document.createElement('div');
  document.body.appendChild(c);
  container = c;
  const r = createRoot(c);
  root = r;
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    r.render(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(NotebookNetz, {
          nbRef: { appId: 3, pageId: 9, elementId: 5 },
          noteId: 'm',
          version: 4,
          folders: [{ path: 'Kunden', position: 0, color: 'gruen' }],
          readOnly: false,
          onOpen,
          onChanged,
          onCreateLinked,
          ...props,
        })
      )
    );
  });
  await warten();
  await warten();
}

async function waehle(testId: string, index = 0) {
  const g = container!.querySelectorAll(`[data-testid="${testId}"]`)[index] as SVGGElement;
  await act(async () => {
    g.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 0));
  });
}

const knopf = (text: string) =>
  [...container!.querySelectorAll('button')].find((b) => b.textContent === text);

beforeEach(() => {
  try {
    window.localStorage.clear();
  } catch {
    /* without storage */
  }
  getMock.mockReset().mockImplementation((url: string) => {
    if (url.includes('/graph?')) return Promise.resolve({ data: GRAPH });
    if (url.includes('/panel/related'))
      return Promise.resolve({ data: [{ id: 'r', title: 'Rinne' }] });
    if (url.includes('/panel/mentions')) return Promise.resolve({ data: [] });
    return Promise.resolve({ data: [] });
  });
  postMock.mockReset().mockResolvedValue({ data: {} });
  onOpen.mockReset();
  onChanged.mockReset();
  onCreateLinked.mockReset().mockResolvedValue(undefined);
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null;
  container = null;
});

describe('der Reiter „Netz“', () => {
  it('zeichnet Mitte, Seiten, fehlende Seite und Vorschlag unterscheidbar', async () => {
    await zeige();
    const anzahl = (art: string) =>
      container!.querySelectorAll(`[data-testid="netz-knoten-${art}"]`).length;
    expect(anzahl('mitte')).toBe(1);
    expect(anzahl('seite')).toBe(2);
    expect(anzahl('fehlt')).toBe(1);
    expect(anzahl('vorschlag')).toBe(1);
    // Real links carry an arrow, suggestions are dashed.
    expect(container!.querySelectorAll('line[marker-end]')).toHaveLength(3);
    expect(container!.querySelectorAll('line[stroke-dasharray]')).toHaveLength(1);
    const pfad = String(getMock.mock.calls.find((c) => String(c[0]).includes('/graph?'))![0]);
    expect(pfad).toContain('/notes/m/graph?pageId=9&elementId=5&depth=1');
  });

  it('ein Klick auf eine Seite öffnet sie im Notizbuch', async () => {
    await zeige();
    await waehle('netz-knoten-seite');
    expect(onOpen).toHaveBeenCalledWith('a');
  });

  it('ein Vorschlag wird erst gewählt, dann verlinkt — der Klick ins Bild schreibt nichts', async () => {
    await zeige();
    await waehle('netz-knoten-vorschlag');
    expect(postMock).not.toHaveBeenCalled();
    expect(container!.querySelector('[data-testid="netz-auswahl"]')!.textContent).toContain(
      'notebook.netz.relatedHint:Rinne'
    );
    await act(async () => {
      knopf('notebook.linkSeeAlso')!.click();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(postMock).toHaveBeenCalledWith(
      '/api/apps/3/knowledge/notebook/notes/m/links',
      expect.objectContaining({ title: 'Rinne', mode: 'see_also' })
    );
    await warten();
    expect(onChanged).toHaveBeenCalled();
  });

  it('eine fehlende Seite lässt sich anlegen — nur, wenn das Element anlegen darf', async () => {
    await zeige();
    await waehle('netz-knoten-fehlt');
    await act(async () => {
      knopf('notebook.netz.create')!.click();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(onCreateLinked).toHaveBeenCalledWith('Gerüst');
    act(() => root!.unmount());
    container!.remove();
    await zeige({ readOnly: true });
    await waehle('netz-knoten-fehlt');
    expect(knopf('notebook.netz.create')).toBeUndefined();
  });

  it('ohne Vorschläge fragt es „Verwandt“ gar nicht erst', async () => {
    window.localStorage.setItem('morfira-notebook-netz-vorschlaege', 'aus');
    await zeige();
    expect(getMock.mock.calls.some((c) => String(c[0]).includes('/panel/related'))).toBe(false);
    expect(container!.querySelectorAll('[data-testid="netz-knoten-vorschlag"]')).toHaveLength(0);
  });

  it('„Groß anzeigen“ öffnet dieselbe Zeichnung als Fläche, Escape schließt sie', async () => {
    await zeige();
    await act(async () => {
      (container!.querySelector('[aria-label="notebook.netz.large"]') as HTMLElement).click();
      await new Promise((r) => setTimeout(r, 0));
    });
    const dialog = container!.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog!.querySelectorAll('[data-testid="netz-knoten-seite"]')).toHaveLength(2);
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(container!.querySelector('[role="dialog"]')).toBeNull();
    expect(container!.querySelectorAll('[data-testid="netz-knoten-seite"]')).toHaveLength(2);
  });

  it('Tiefe 2 fragt die zweite Ebene an und merkt sich die Wahl', async () => {
    await zeige();
    await act(async () => {
      knopf('2')!.click();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(getMock.mock.calls.some((c) => String(c[0]).includes('&depth=2'))).toBe(true);
    expect(window.localStorage.getItem('morfira-notebook-netz-tiefe')).toBe('2');
  });
});

describe('die Seitenleiste merkt sich den Reiter', () => {
  it('nach dem Wechsel der Seite steht wieder „Ausgehend“ offen, nicht „Gliederung“', async () => {
    window.localStorage.setItem('morfira-notebook-sidebar-tab', 'outgoing');
    const c = document.createElement('div');
    document.body.appendChild(c);
    container = c;
    const r = createRoot(c);
    root = r;
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await act(async () => {
      r.render(
        createElement(
          QueryClientProvider,
          { client: qc },
          createElement(NotebookSidebar, {
            nbRef: { appId: 3, pageId: 9, elementId: 5 },
            note: { id: 'm', title: 'Dach Meier', version: 4, backlinks: [] } as never,
            readOnly: false,
            panels: [],
            onOpen,
            onChanged,
            text: '',
            onJump: vi.fn(),
          })
        )
      );
    });
    await warten();
    await warten();
    const offen = c.querySelector('[role="tab"][aria-selected="true"]');
    expect(offen!.textContent).toBe('notebook.panel.outgoing');
    expect(c.querySelector('[data-testid="notebook-outgoing"]')!.textContent).toContain('Ziegel');
    // A click on another tab is remembered.
    const netz = [...c.querySelectorAll('[role="tab"]')].find(
      (b) => b.textContent === 'notebook.panel.graph'
    ) as HTMLElement;
    await act(async () => {
      netz.click();
      await new Promise((res) => setTimeout(res, 0));
    });
    expect(window.localStorage.getItem('morfira-notebook-sidebar-tab')).toBe('graph');
  });
});
