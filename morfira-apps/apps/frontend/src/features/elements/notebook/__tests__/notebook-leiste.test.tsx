import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { NotebookEntry } from '../notebook-model.js';
import type { ElementProps } from '../../registry.js';

/**
 * The notebook bar. Package 0: the section choice leads back
 * to the pages, also from tasks and search (B1, E4); only a completely empty section can be
 * removed (B3); menus on the button close on Escape and click beside them (B2). Package 1: no
 * bar below the sections any more, quick access switchable and collapsible (L1), in the empty
 * search field (L2), notebook menu with display, import and mail (L5/L6). Package 2: tasks and
 * tags in the content area (A1), task text formatted (A2), click opens at the line (A3).
 * Package 3: page header without a shortened name (L4), page list single-line (L7), last section and
 * last page come back (L8), navigation can be hidden (L9).
 */

const navigate = vi.hoisted(() => vi.fn());
// The open page from the address (`${params.note}`) — settable per test.
const adresse = vi.hoisted(() => ({ note: '' }));
const gespeichert = vi.hoisted(() => vi.fn());
const vomServer = vi.hoisted(() => vi.fn());
const steht = vi.hoisted(() => ({ aus: false }));

vi.mock('react-i18next', async (original) => ({
  ...(await original<typeof import('react-i18next')>()),
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => navigate,
  useRouter: () => ({
    history: { location: { pathname: '/wissen/notizen', state: {} }, subscribe: () => () => {} },
  }),
}));
vi.mock('../../../page-context/use-element-value.js', () => ({
  useResolvedTemplate: (tpl: string) => (tpl.includes('params.note') ? adresse.note : ''),
}));
// The page itself (editor, CodeMirror) is not the subject here — a stand-in shows what
// the element gives it: jump, navigation switches.
vi.mock('../NotebookPage.js', () => ({
  default: (p: { note: { title: string }; navHidden?: boolean; onToggleNav?: () => void }) =>
    createElement(
      'button',
      {
        'data-testid': 'seite-stellvertreter',
        'data-nav-hidden': String(p.navHidden === true),
        onClick: p.onToggleNav,
      },
      p.note.title
    ),
}));
vi.mock('../../../shared/ConfirmProvider.js', () => ({
  useConfirm: () => async () => true,
}));

const seite = (id: string, title: string, folder: string | null): NotebookEntry => ({
  id,
  title,
  folder,
  visibility: 'shared',
  owner: 'anna',
  updatedAt: null,
});

vi.mock('../notebook-personal.js', async (original) => ({
  ...(await original<typeof import('../notebook-personal.js')>()),
  savePersonal: gespeichert,
  loadPersonal: vomServer,
  hasPendingPersonal: () => steht.aus,
  flushPersonal: vi.fn(),
}));

const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const C = '00000000-0000-4000-8000-00000000000c';

vi.mock('../notebook-api.js', async (original) => ({
  ...(await original<typeof import('../notebook-api.js')>()),
  listNotes: vi.fn(async () => ({
    configured: true,
    notes: [
      seite(A, 'Werkstatt', 'Doku/Auto'),
      { ...seite(B, 'Rechnung', 'Voll'), updatedAt: '2026-11-20T10:00:00Z' },
      { ...seite(C, 'Mahnung', 'Voll'), visibility: 'private' as const },
    ],
    folders: [{ path: 'Leer', position: null }],
  })),
  moveTargets: vi.fn(async () => []),
  readNote: vi.fn(async (_r: unknown, id: string) => ({
    ...seite(id, 'Werkstatt', 'Doku/Auto'),
    bodyMd: '# Werkstatt',
    version: 1,
    backlinks: [],
    openProposals: 0,
    indexError: null,
  })),
  listTemplates: vi.fn(async () => [{ title: 'Protokoll' }]),
  listTasks: vi.fn(async () => [
    {
      id: B,
      title: 'Rechnung',
      folder: 'Voll',
      line: 3,
      text: '**Mahnen** bis `Freitag`, siehe [[Werkstatt]]',
    },
  ]),
  listTags: vi.fn(async () => [{ tag: 'kunde', count: 2 }]),
  searchNotes: vi.fn(async () => [{ id: B, title: 'Rechnung', folder: 'Voll', snippet: '' }]),
}));

const { default: NotebookElement } = await import('../NotebookElement.js');
const { useSchliessenDaneben } = await import('../use-schliessen-daneben.js');
const { readPersonal } = await import('../notebook-personal.js');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLElement;
let root: Root | null = null;
afterEach(() => {
  if (root) act(() => root!.unmount());
  root = null;
  container?.remove();
  navigate.mockClear();
  gespeichert.mockClear();
  vomServer.mockReset();
  steht.aus = false;
  adresse.note = '';
});

const warte = async () => {
  for (let i = 0; i < 5; i++) await act(async () => new Promise((r) => setTimeout(r, 0)));
};
/** Until something is there (or gone) — the task and search views are only loaded on use. */
const bis = async (da: () => boolean) => {
  for (let i = 0; i < 100 && !da(); i++)
    await act(async () => new Promise((r) => setTimeout(r, 20)));
  expect(da()).toBe(true);
};
const in_ = (sel: string) => () => spalte().querySelector(sel) !== null;

async function zeigeNotizbuch(layout: Record<string, unknown> = {}) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const props = {
    element: { id: 7, element_type: 'notebook', config: {} },
    initialData: [],
    appId: 1,
    pageId: 2,
    layout,
  } as unknown as ElementProps;
  await act(async () =>
    root!.render(
      createElement(QueryClientProvider, { client: qc }, createElement(NotebookElement, props))
    )
  );
  await warte();
}

const q = (sel: string) => container.querySelector<HTMLElement>(sel);
const spalte = () => q('[data-testid="notebook-pages-column"]')!;
const klick = async (el: HTMLElement | null) => {
  expect(el).not.toBeNull();
  await act(async () => el!.click());
  await warte();
};
const abschnitt = (pfad: string) => q(`[data-section="${pfad}"]`);
const tippe = async (el: HTMLInputElement, wert: string) => {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => {
    setter.call(el, wert);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await warte();
};
const taste = async (el: HTMLElement, key: string) => {
  await act(async () => {
    el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  });
  await warte();
};

describe('die Abschnittswahl führt zu den Seiten zurück (B1)', () => {
  it('bei offenen Aufgaben: die Seiten des gewählten Abschnitts erscheinen, mit Kontextmenü', async () => {
    await zeigeNotizbuch();
    await klick(q('[data-testid="notebook-tasks-button"]'));
    await bis(() => q('[data-testid="notebook-tasks"]') !== null);
    // Since package 2 the tasks stand in the content area, not in the page column (A1).
    expect(spalte().querySelector('[data-testid="notebook-tasks"]')).toBeNull();

    await klick(abschnitt('Doku/Auto'));
    expect(q('[data-testid="notebook-tasks"]')).not.toBeNull();
    const zeile = spalte().querySelector<HTMLElement>('[data-page="Werkstatt"]');
    expect(zeile).not.toBeNull();

    // The page's context menu is reachable again (idea 5).
    await act(async () => {
      zeile!.dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, clientX: 20, clientY: 20 })
      );
    });
    expect(document.querySelector('[data-testid="notebook-context-menu"]')).not.toBeNull();
  });

  it('aus der Suche (E4): Treffer gehen, der Text bleibt, Enter holt sie zurück', async () => {
    await zeigeNotizbuch();
    const feld = q('[data-testid="notebook-search-input"]') as HTMLInputElement;
    await tippe(feld, 'Rech');
    await bis(in_('[data-testid="notebook-search"]'));

    await klick(abschnitt('Doku/Auto'));
    expect(spalte().querySelector('[data-testid="notebook-search"]')).toBeNull();
    expect(spalte().querySelector('[data-page="Werkstatt"]')).not.toBeNull();
    expect(feld.value).toBe('Rech');

    await taste(feld, 'Enter');
    await bis(in_('[data-testid="notebook-search"]'));
  });
});

describe('Abschnitt entfernen nur, wenn Core es zulässt (B3)', () => {
  // Since package 3 (L4) “Entfernen” (remove) stands only in the section's context menu.
  const entfernenAngeboten = async (pfad: string) => {
    await act(async () => {
      abschnitt(pfad)!.dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, clientX: 20, clientY: 20 })
      );
    });
    const da = document.querySelector('[data-testid="notebook-context-menu"] [data-menu="remove"]');
    await act(async () => {
      document.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });
    return da !== null;
  };
  it('kein Entfernen an einem Abschnitt mit Unterabschnitten, wohl aber an einem leeren', async () => {
    await zeigeNotizbuch();
    expect(await entfernenAngeboten('Doku')).toBe(false);
    expect(await entfernenAngeboten('Leer')).toBe(true);
  });
});

describe('Menüs am Knopf schließen (B2)', () => {
  function Menue() {
    const [offen, setOffen] = useState(true);
    const knopf = useRef<HTMLButtonElement | null>(null);
    const flaeche = useRef<HTMLDivElement | null>(null);
    useSchliessenDaneben(offen, () => setOffen(false), [knopf, flaeche]);
    return createElement(
      'div',
      null,
      createElement('button', { ref: knopf, 'data-testid': 'knopf' }, '⋯'),
      offen && createElement('div', { ref: flaeche, 'data-testid': 'flaeche' }, 'Eintrag'),
      createElement('p', { 'data-testid': 'daneben' }, 'Text')
    );
  }
  const zeige = async () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root!.render(createElement(Menue)));
  };
  const maus = async (el: HTMLElement, button = 0) => {
    await act(async () => {
      el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button }));
    });
  };

  it('ein Klick in das Menü lässt es offen, einer daneben schließt — auch ein Rechtsklick', async () => {
    await zeige();
    await maus(q('[data-testid="flaeche"]')!);
    expect(q('[data-testid="flaeche"]')).not.toBeNull();
    await maus(q('[data-testid="daneben"]')!, 2);
    expect(q('[data-testid="flaeche"]')).toBeNull();
  });

  it('Escape schließt und gibt den Fokus an den Knopf', async () => {
    await zeige();
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(q('[data-testid="flaeche"]')).toBeNull();
    expect(document.activeElement).toBe(q('[data-testid="knopf"]'));
  });
});

describe('Platz für die Abschnitte (Paket 1)', () => {
  const merkt = { favorites: [B], recent: [A, B] };
  const nb = () => q('[data-testid="notebook"]')!;
  const menue = () => document.querySelector<HTMLElement>('[data-testid="notebook-context-menu"]');
  const punkt = (key: string) =>
    menue()?.querySelector<HTMLElement>(`[data-menu="${key}"]`) ?? null;
  const zuletztGespeichert = () =>
    gespeichert.mock.calls.at(-1)?.[2] as { view: Record<string, { show: boolean }> };

  it('unter den Abschnitten steht keine Leiste mehr (L3)', async () => {
    await zeigeNotizbuch();
    const nav = nb().querySelector('nav')!;
    // Tasks and tags stand next to the search, create and menu in the header.
    expect(nav.querySelector('[data-testid="notebook-tasks-button"]')).not.toBeNull();
    expect(nav.querySelector('[data-testid="notebook-tags-button"]')).not.toBeNull();
    expect(nav.querySelector('[data-testid="notebook-new-section"]')).not.toBeNull();
    expect(nav.querySelector('[data-testid="notebook-notebook-menu"]')).not.toBeNull();
    expect(nav.textContent).not.toContain('notebook.importButton');
    expect(nav.textContent).not.toContain('notebook.mailButton');
    // The list is the last visible piece of the column.
    const sichtbar = [...nav.children].filter((c) => !c.classList.contains('hidden'));
    expect(sichtbar.at(-1)?.querySelector('[data-section]')).not.toBeNull();
  });

  it('ab Werk: Favoriten als zugeklappte Zeile mit Zahl, „Zuletzt geöffnet“ aus (E1/E2)', async () => {
    await zeigeNotizbuch(merkt);
    const fav = q('[data-testid="notebook-favorites"]')!;
    expect(fav).not.toBeNull();
    expect(fav.textContent).toContain('1');
    expect(fav.textContent).not.toContain('Rechnung');
    expect(q('[data-testid="notebook-recent"]')).toBeNull();

    await klick(q('[data-testid="notebook-favorites-toggle"]'));
    expect(q('[data-testid="notebook-favorites"]')!.textContent).toContain('Rechnung');
    expect(gespeichert).toHaveBeenCalled();
  });

  it('das Notizbuch-Menü blendet „Zuletzt geöffnet“ ein — zugeklappt, gespeichert je Mensch', async () => {
    await zeigeNotizbuch(merkt);
    await klick(q('[data-testid="notebook-notebook-menu"]'));
    expect(punkt('recent')?.textContent).not.toContain('✓');
    expect(punkt('favorites')?.textContent).toContain('✓');
    await klick(punkt('recent'));
    expect(menue()).toBeNull();
    const zuletzt = q('[data-testid="notebook-recent"]')!;
    expect(zuletzt).not.toBeNull();
    expect(zuletzt.textContent).not.toContain('Werkstatt');
    expect(zuletztGespeichert().view['recent']).toEqual({ show: true, open: false });

    // What is saved applies on the next load (other device).
    act(() => root!.unmount());
    root = null;
    container.remove();
    await zeigeNotizbuch({ ...merkt, view: zuletztGespeichert().view });
    expect(q('[data-testid="notebook-recent"]')).not.toBeNull();
  });

  it('Anzeigen, Importieren und Mail stehen im Notizbuch-Menü (L5/L6)', async () => {
    await zeigeNotizbuch();
    await klick(q('[data-testid="notebook-notebook-menu"]'));
    for (const k of [
      'showAll',
      'showPrivate',
      'showShared',
      'favorites',
      'recent',
      'import',
      'mail',
    ])
      expect(punkt(k)).not.toBeNull();
    await klick(punkt('showPrivate'));
    expect(q('[data-testid="notebook-filter-active"]')?.textContent).toContain(
      'notebook.filterActive'
    );
    await klick(q('[data-testid="notebook-notebook-menu"]'));
    expect(punkt('showPrivate')?.textContent).toContain('✓');
    await klick(punkt('showAll'));
    expect(q('[data-testid="notebook-filter-active"]')).toBeNull();
  });

  it('im leeren Suchfeld stehen Favoriten und Zuletzt, bis man tippt (L2)', async () => {
    await zeigeNotizbuch({ ...merkt, view: { favorites: { show: false } } });
    expect(q('[data-testid="notebook-favorites"]')).toBeNull();
    const feld = q('[data-testid="notebook-search-input"]') as HTMLInputElement;
    await act(async () => feld.focus());
    const liste = q('[data-testid="notebook-search-quick"]')!;
    expect(liste).not.toBeNull();
    expect(liste.textContent).toContain('Rechnung');
    expect(liste.textContent).toContain('Werkstatt');

    await tippe(feld, 'R');
    expect(q('[data-testid="notebook-search-quick"]')).toBeNull();
    await tippe(feld, '');
    const werkstatt = [
      ...q('[data-testid="notebook-search-quick"]')!.querySelectorAll('button'),
    ].find((b) => b.textContent === 'Werkstatt')!;
    await klick(werkstatt);
    expect(navigate).toHaveBeenCalledWith(
      expect.objectContaining({ to: expect.stringContaining(`note=${A}`) })
    );
    expect(q('[data-testid="notebook-search-quick"]')).toBeNull();
  });

  it('Neuer Abschnitt aus dem Kopf, die Tagesnotiz unter ▾ (L3)', async () => {
    await zeigeNotizbuch();
    await klick(q('[data-testid="notebook-new-section"]'));
    expect(q('[data-testid="notebook-new-section-input"]')).not.toBeNull();
    await klick(abschnitt('Voll'));
    await klick(q('[data-testid="notebook-templates"]'));
    expect(q('[data-testid="notebook-today"]')).not.toBeNull();
  });
});

describe('Aufgaben am richtigen Ort (Paket 2)', () => {
  const aufgabe = () => q('[data-testid="notebook-task"]');
  const zeigeAufgaben = async () => {
    await zeigeNotizbuch();
    await klick(q('[data-testid="notebook-tasks-button"]'));
    await bis(() => aufgabe() !== null);
  };

  it('Markdown im Aufgabentext ist formatiert, nicht roh (A2)', async () => {
    await zeigeAufgaben();
    const text = q('[data-testid="notebook-task-text"]')!;
    expect(text.textContent).not.toContain('**');
    expect(text.querySelector('strong')?.textContent).toBe('Mahnen');
    expect(text.querySelector('code')?.textContent).toBe('Freitag');
    expect(text.querySelector('[data-wikilink="Werkstatt"]')).not.toBeNull();
  });

  it('ein Klick öffnet die Seite an der Zeile der Aufgabe und schließt die Liste (A3)', async () => {
    await zeigeAufgaben();
    await klick(q('[data-testid="notebook-task-text"]'));
    expect(navigate).toHaveBeenCalledWith(
      expect.objectContaining({ to: expect.stringContaining(`note=${B}`) })
    );
    expect(q('[data-testid="notebook-tasks"]')).toBeNull();
  });

  it('ein Verweis im Aufgabentext öffnet seine Seite', async () => {
    await zeigeAufgaben();
    await klick(q('[data-testid="notebook-task-text"] [data-wikilink="Werkstatt"]'));
    expect(navigate).toHaveBeenCalledWith(
      expect.objectContaining({ to: expect.stringContaining(`note=${A}`) })
    );
  });

  it('Schließen führt zur Seite zurück; die Schlagworte stehen am selben Ort', async () => {
    await zeigeAufgaben();
    await klick(q('[data-testid="notebook-tasks-close"]'));
    expect(q('[data-testid="notebook-tasks"]')).toBeNull();

    await klick(q('[data-testid="notebook-tags-button"]'));
    await bis(() => q('[data-testid="notebook-tags-view"]') !== null);
    expect(spalte().querySelector('[data-testid="notebook-tags-view"]')).toBeNull();
    // The tasks make room for the tags and vice versa — never both.
    await klick(q('[data-testid="notebook-tasks-button"]'));
    await bis(() => q('[data-testid="notebook-tasks"]') !== null);
    expect(q('[data-testid="notebook-tags-view"]')).toBeNull();
  });
});

describe('Seitenspalte und Breite (Paket 3)', () => {
  const navigiertZu = (id: string) =>
    navigate.mock.calls.some(([z]) => String((z as { to: string }).to).includes(`note=${id}`));

  it('der Seitenkopf: kein doppelter Abschnitt, keine ⊕ ✎ 🗑 — nur einspaltig das letzte Pfadglied (L4)', async () => {
    await zeigeNotizbuch();
    await klick(abschnitt('Doku/Auto'));
    const kopf = q('[data-testid="notebook-pages-heading"]')!;
    expect(kopf.textContent).toBe('Auto');
    expect(kopf.className).toContain('lg:hidden');
    expect(q('[data-testid="notebook-new-subsection"]')).toBeNull();
    expect(q('[data-testid="notebook-remove-section"]')).toBeNull();
    expect(spalte().textContent).not.toContain('✎');
  });

  it('einzeilige Seitenliste: Datum als Hinweis, 🔒 nur, wo privat und gemeinsam gemischt sind (L7)', async () => {
    await zeigeNotizbuch();
    await klick(abschnitt('Voll'));
    const rechnung = spalte().querySelector<HTMLElement>('[data-page="Rechnung"]')!;
    expect(rechnung.textContent).toBe('Rechnung');
    expect(rechnung.querySelector('[title]')?.getAttribute('title')).toContain('notebook.savedAt');
    expect(spalte().querySelector('[data-page="Mahnung"]')!.textContent).toContain('🔒');

    await klick(abschnitt('Doku/Auto'));
    expect(spalte().querySelector('[data-page="Werkstatt"]')!.textContent).not.toContain('🔒');
  });

  it('ohne Seite in der Adresse kommt die zuletzt offene wieder, ohne Verlaufseintrag (L8)', async () => {
    await zeigeNotizbuch({ recent: [B, A] });
    expect(navigiertZu(B)).toBe(true);
    expect(navigate).toHaveBeenCalledWith(expect.objectContaining({ replace: true }));
  });

  it('der zuletzt gewählte Abschnitt kommt wieder; ohne ihn der erste statt einer leeren obersten Ebene (L8)', async () => {
    await zeigeNotizbuch({ section: 'Voll' });
    expect(spalte().querySelector('[data-page="Rechnung"]')).not.toBeNull();

    act(() => root!.unmount());
    root = null;
    container.remove();
    await zeigeNotizbuch();
    const nav = q('[data-testid="notebook"] nav')!;
    // Nothing lies on the top level — it does not stand there, the first section is chosen.
    expect(
      [...nav.querySelectorAll('button')].some((b) => b.textContent === 'notebook.topLevel')
    ).toBe(false);
    expect(spalte().textContent).not.toContain('notebook.noPages');

    // The choice is remembered per person.
    await klick(abschnitt('Leer'));
    expect(gespeichert.mock.calls.at(-1)?.[2]).toEqual(
      expect.objectContaining({ section: 'Leer' })
    );
  });

  it('Abschnitte und Seiten lassen sich ausblenden, gemerkt je Mensch (L9)', async () => {
    adresse.note = A;
    await zeigeNotizbuch();
    await bis(() => q('[data-testid="seite-stellvertreter"]') !== null);
    const nav = () => q('[data-testid="notebook"] nav')!;
    expect(nav().className).toContain('lg:flex');
    await klick(q('[data-testid="seite-stellvertreter"]'));
    expect(nav().className).toContain('lg:hidden');
    expect(spalte().className).toContain('lg:hidden');
    expect(q('[data-testid="seite-stellvertreter"]')!.dataset['navHidden']).toBe('true');
    expect(gespeichert.mock.calls.at(-1)?.[2]).toEqual(
      expect.objectContaining({ navHidden: true })
    );
  });
});

describe('mehrere Tabs derselben Person (ADR 0535, Befund S1)', () => {
  const sichtbarkeit = async (wert: 'visible' | 'hidden') => {
    Object.defineProperty(document, 'visibilityState', { value: wert, configurable: true });
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await warte();
  };

  it('zurück im Tab: der Stand vom Server gilt — ein anderer Tab hatte „Zuletzt“ eingeblendet', async () => {
    await zeigeNotizbuch({ recent: [A, B] });
    expect(q('[data-testid="notebook-recent"]')).toBeNull();
    vomServer.mockResolvedValue(
      readPersonal({ recent: [A, B], view: { recent: { show: true, open: true } } })
    );
    await sichtbarkeit('hidden');
    await sichtbarkeit('visible');
    expect(vomServer).toHaveBeenCalledOnce();
    expect(q('[data-testid="notebook-recent"]')).not.toBeNull();
  });

  it('steht im eigenen Tab noch etwas aus, gilt das Eigene', async () => {
    await zeigeNotizbuch({ recent: [A, B] });
    steht.aus = true;
    vomServer.mockResolvedValue(readPersonal({ view: { recent: { show: true } } }));
    await sichtbarkeit('visible');
    expect(vomServer).not.toHaveBeenCalled();
    expect(q('[data-testid="notebook-recent"]')).toBeNull();
  });

  it('gespeichert wird mit altem und neuem Stand — der Speicher schickt nur die Differenz', async () => {
    await zeigeNotizbuch({ recent: [A, B] });
    await klick(q('[data-testid="notebook-notebook-menu"]'));
    await klick(
      document.querySelector<HTMLElement>(
        '[data-testid="notebook-context-menu"] [data-menu="recent"]'
      )
    );
    const [, alt, neu] = gespeichert.mock.calls.at(-1)!;
    expect((alt as { view: { recent: { show: boolean } } }).view.recent.show).toBe(false);
    expect((neu as { view: { recent: { show: boolean } } }).view.recent.show).toBe(true);
  });
});
