import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ContextTree, PageElement } from '@morfira/types';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * A form with a field list of its own (ADR 0641): what the list leaves open comes from the data
 * model. Occasion: three windows of the electrician app listed plain names — the customer appeared as
 * an unlabeled text box that wanted a key typed in, and two required fields were missing.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));

const SCHEMA = {
  collection: 'termine',
  fields: [
    { name: 'nummer', label: 'Nummer', type: 'text', required: true, auto: { kind: 'sequence' } },
    {
      name: 'kunde',
      label: 'Kunde',
      type: 'reference',
      required: true,
      reference: { collection: 'kunden', display: 'name' },
    },
    { name: 'beginn', label: 'Beginn', type: 'date', required: true },
    { name: 'status', label: 'Status', type: 'select', options: ['offen', 'erledigt'] },
    { name: 'notiz', label: 'Notiz', type: 'text' },
  ],
};
let schemaAntwort: () => Promise<unknown> = () => Promise.resolve({ data: SCHEMA });
const getMock = vi.fn((url: string) =>
  url.includes('/options')
    ? Promise.resolve({ data: [{ key: 'K-1', label: 'Bäckerei Kern' }] })
    : schemaAntwort()
);
const postMock = vi.fn((_url: string, _body: unknown) =>
  Promise.resolve({ data: { recordKey: 'T-1', status: 'success' } })
);
vi.mock('../lib/api-client.js', () => ({ api: { post: postMock, get: getMock } }));

const { default: RecordFormElement } =
  await import('../features/elements/record-form/RecordFormElement.js');
const { PageContextProvider } = await import('../features/page-context/PageContextProvider.js');
const { ReloadContext } = await import('../features/page-viewer/reload-context.js');

const kontext = {
  params: {},
  page: { PAGE_ID: 1, PAGE_NAME: 'Test', PAGE_SLUG: 'test', elements: {} },
  user: { USERNAME: 'tester', DISPLAY_NAME: 'Tester', USER_ID: '1' },
  app: { APP_ID: 1, APP_NAME: 'Test' },
  sys: {},
  flow: {},
} as unknown as ContextTree;

let container: HTMLDivElement;
let root: Root;
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  schemaAntwort = () => Promise.resolve({ data: SCHEMA });
  postMock.mockClear();
  getMock.mockClear();
});

const ticks = async (n = 10) => {
  for (let i = 0; i < n; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
};

async function rendere(
  config: Record<string, unknown>,
  { dataSource = null as unknown, initialData = [] as unknown[] } = {}
): Promise<HTMLDivElement> {
  const element = {
    id: 5,
    app_id: 1,
    page_id: 1,
    element_type: 'record-form',
    ref_name: 'form',
    config: { collection: 'termine', ...config },
    data_source: dataSource,
    sort_order: 1,
    is_active: true,
  } as unknown as PageElement;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(
      createElement(QueryClientProvider, {
        client,
        children: createElement(PageContextProvider, {
          initialContext: kontext,
          children: createElement(ReloadContext.Provider, {
            value: {
              liveData: {},
              reloadingIds: new Set<number>(),
              elementErrors: {},
              triggerReload: vi.fn(),
              triggerReloadMany: vi.fn(),
              reloadAll: vi.fn(),
            },
            children: createElement(RecordFormElement, {
              element,
              initialData,
              appId: 1,
              pageId: 1,
            }),
          }),
        }),
      })
    );
  });
  await ticks();
  return container;
}

/** The fields of the form: name and kind of input. */
const felder = () =>
  [...container.querySelectorAll<HTMLElement>('[data-testid^="field-"]')].map((e) => [
    e.dataset['testid']!.replace('field-', ''),
    e instanceof HTMLInputElement ? e.type : e.tagName.toLowerCase(),
  ]);
const setze = async (name: string, wert: string) => {
  const el = container.querySelector<HTMLInputElement | HTMLSelectElement>(
    `[data-testid="field-${name}"]`
  )!;
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement : HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto.prototype, 'value')!.set!.call(el, wert);
    el.dispatchEvent(
      new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true })
    );
  });
};
const wert = (name: string) =>
  container.querySelector<HTMLInputElement>(`[data-testid="field-${name}"]`)!.value;
const absenden = async () => {
  await act(async () =>
    container.querySelector<HTMLElement>('[data-testid="record-submit"]')!.click()
  );
  await ticks(3);
};

describe('Feldliste aus bloßen Namen', () => {
  it('zeigt die Felder des Datenmodells: Auswahl statt Schlüssel, Kalender statt Text', async () => {
    await rendere({ fields: ['kunde', 'beginn', 'status'] });
    expect(felder()).toEqual([
      ['kunde', 'select'],
      ['beginn', 'date'],
      ['status', 'select'],
    ]);
    expect(container.textContent).toContain('Kunde');
    expect(container.textContent).toContain('Bäckerei Kern');
  });

  it('gilt auch, wo eine eigene Aktion speichert — ergänzt dort aber kein Pflichtfeld', async () => {
    await rendere({ fields: ['kunde', 'status'], submitActionId: 9 });
    expect(felder()).toEqual([
      ['kunde', 'select'],
      ['status', 'select'],
    ]);
  });

  it('fällt ohne Datenmodell auf Textfelder unter ihrem Namen zurück', async () => {
    schemaAntwort = () => Promise.reject(new Error('403'));
    await rendere({ fields: ['kunde', 'beginn'] });
    expect(felder()).toEqual([
      ['kunde', 'text'],
      ['beginn', 'text'],
    ]);
  });

  it('zeigt nichts, solange das Datenmodell lädt — statt Textfelder, die sich gleich verwandeln', async () => {
    schemaAntwort = () => new Promise(() => undefined);
    await rendere({ fields: ['kunde'] });
    expect(felder()).toEqual([]);
    expect(container.textContent).not.toContain('recordForm.noFields');
  });

  it('lässt sich so lange nicht absenden — sonst ginge ein leerer Datensatz hinaus', async () => {
    for (const config of [{ fields: ['kunde'], submitActionId: 9 }, {}]) {
      let antworten: (v: unknown) => void = () => undefined;
      schemaAntwort = () => new Promise((r) => (antworten = r));
      await rendere(config);
      await absenden();
      expect(postMock).not.toHaveBeenCalled();
      antworten({ data: SCHEMA });
      await ticks();
      const knopf = container.querySelector<HTMLButtonElement>('[data-testid="record-submit"]')!;
      expect(knopf.disabled).toBe(false);
      act(() => root.unmount());
      container.remove();
    }
    await rendere({ fields: ['notiz'] });
  });
});

describe('Pflichtfeld, das die Liste auslässt', () => {
  const NUR_NOTIZ = { fields: [{ name: 'notiz', label: 'Notiz', type: 'text' }] };

  it('steht beim Anlegen am Ende und wird gespeichert — Auto-Werte nicht', async () => {
    await rendere(NUR_NOTIZ);
    expect(felder()).toEqual([
      ['notiz', 'text'],
      ['kunde', 'select'],
      ['beginn', 'date'],
    ]);
    await setze('kunde', 'K-1');
    await setze('beginn', '2026-12-23');
    await absenden();
    expect(postMock.mock.calls.at(-1)![1]).toEqual({
      data: { notiz: '', kunde: 'K-1', beginn: '2026-12-23' },
    });
  });

  it('kommt nicht dazu, wenn es die Person der Zeile nennt — die trägt der Server ein', async () => {
    schemaAntwort = () =>
      Promise.resolve({ data: { ...SCHEMA, rowAccess: { see: { own: { field: 'kunde' } } } } });
    await rendere(NUR_NOTIZ);
    expect(felder().map(([name]) => name)).toEqual(['notiz', 'beginn']);
  });

  it('kommt nicht dazu, wenn das Formular einen Datensatz ändert', async () => {
    await rendere(NUR_NOTIZ, {
      dataSource: { type: 'record', collection: 'termine' },
      initialData: [{ record_key: 'T-1', notiz: 'alt', kunde: 'K-1', beginn: '2026-12-01' }],
    });
    expect(felder()).toEqual([['notiz', 'text']]);
  });

  it('nimmt nicht mit, was schon getippt ist, wenn das Datenmodell später eintrifft', async () => {
    let antworten: (v: unknown) => void = () => undefined;
    schemaAntwort = () => new Promise((r) => (antworten = r));
    await rendere(NUR_NOTIZ);
    expect(felder()).toEqual([['notiz', 'text']]);
    await setze('notiz', 'Leiter mitbringen');
    antworten({ data: SCHEMA });
    await ticks();
    expect(felder().map(([name]) => name)).toEqual(['notiz', 'kunde', 'beginn']);
    expect(wert('notiz')).toBe('Leiter mitbringen');
  });
});
