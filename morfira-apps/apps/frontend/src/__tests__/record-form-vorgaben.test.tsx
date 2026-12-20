import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ContextTree, PageElement } from '@morfira/types';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * ADR 0273 (roofer demo D11): `defaultValue` was saved but never read — date, hours
 * and job had to be entered anew on the tablet every time, and a yes/no field with the
 * default “Ja” (yes) in the data model sent `false` on creation.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));
const postMock = vi.fn(() => Promise.resolve({ data: { recordKey: 'R-1' } }));
const getMock = vi.fn(() =>
  Promise.resolve({
    data: {
      fields: [
        { name: 'nummer', label: 'Nr', type: 'text', required: true, auto: { kind: 'sequence' } },
        { name: 'titel', label: 'Titel', type: 'text' },
      ],
    },
  })
);
vi.mock('../lib/api-client.js', () => ({ api: { post: postMock, get: getMock } }));

const { default: RecordFormElement } =
  await import('../features/elements/record-form/RecordFormElement.js');
const { PageContextProvider } = await import('../features/page-context/PageContextProvider.js');
const { ReloadContext } = await import('../features/page-viewer/reload-context.js');
const { feldVorgabe } = await import('../features/elements/record-form/feld-vorgabe.js');

const kontext = {
  params: {},
  page: { PAGE_ID: 1, PAGE_NAME: 'Test', PAGE_SLUG: 'test', elements: {} },
  user: { USERNAME: 'tester', DISPLAY_NAME: 'Tester', USER_ID: '1' },
  app: { APP_ID: 1, APP_NAME: 'Test' },
  sys: { TODAY: '2026-10-14' },
  flow: {},
} as unknown as ContextTree;

let container: HTMLDivElement | undefined;
let root: Root | undefined;
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  // The pure tests of feldVorgabe render nothing.
  const r = root;
  if (r) act(() => r.unmount());
  root = undefined;
  container?.remove();
  postMock.mockClear();
});

async function rendere(config: Record<string, unknown>): Promise<HTMLDivElement> {
  const element = {
    id: 5,
    app_id: 1,
    page_id: 1,
    element_type: 'record-form',
    ref_name: 'form',
    config,
    data_source: null,
    sort_order: 1,
    is_active: true,
  } as unknown as PageElement;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const huelle = document.createElement('div');
  container = huelle;
  document.body.appendChild(huelle);
  const wurzel = createRoot(huelle);
  root = wurzel;
  await act(async () => {
    wurzel.render(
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
              initialData: [],
              appId: 1,
              pageId: 1,
            }),
          }),
        }),
      })
    );
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
  return huelle;
}

async function absenden(el: HTMLDivElement): Promise<Record<string, unknown>> {
  const submit = [...el.querySelectorAll('button')].at(-1)!;
  await act(async () => submit.click());
  const aufrufe = postMock.mock.calls as unknown as Array<
    [string, { data: Record<string, unknown> }]
  >;
  return aufrufe.at(-1)![1].data;
}

const aufloesen = (t: string) => t.replace('${sys.TODAY}', '2026-10-14');

describe('feldVorgabe', () => {
  it('nimmt defaultValue vor der Vorgabe des Datenmodells', () => {
    expect(feldVorgabe({ defaultValue: 8, default: 4 }, aufloesen)).toBe(8);
    expect(feldVorgabe({ default: true }, aufloesen)).toBe(true);
  });

  it('löst Token-Vorlagen auf', () => {
    expect(feldVorgabe({ defaultValue: '${sys.TODAY}' }, aufloesen)).toBe('2026-10-14');
  });

  it('ein unaufgelöster Token ist keine Vorgabe', () => {
    expect(feldVorgabe({ defaultValue: '${page.elements.x.value}' }, (t) => t)).toBeUndefined();
  });
});

describe('record-form mit Vorgaben beim Anlegen', () => {
  const fields = [
    { name: 'datum', type: 'date', label: 'Datum', defaultValue: '${sys.TODAY}' },
    { name: 'stunden', type: 'number', label: 'Stunden', defaultValue: 8 },
    {
      name: 'art',
      type: 'select',
      label: 'Art',
      options: ['Arbeit', 'Fahrt'],
      defaultValue: 'Arbeit',
    },
    { name: 'aktiv', type: 'boolean', label: 'Aktiv', default: true },
    { name: 'notiz', type: 'text', label: 'Notiz' },
  ];

  it('schickt die Vorgaben mit, ohne dass jemand tippt', async () => {
    const el = await rendere({ collection: 'zeiten', fields });
    const data = await absenden(el);
    expect(data).toMatchObject({ datum: '2026-10-14', stunden: 8, art: 'Arbeit', aktiv: true });
    expect(data['notiz']).toBe('');
  });

  it('stellt nach „Speichern und leeren" die Vorgaben wieder her', async () => {
    const el = await rendere({ collection: 'zeiten', fields, clearOnSuccess: true });
    await absenden(el);
    const zweite = await absenden(el);
    expect(zweite).toMatchObject({ datum: '2026-10-14', stunden: 8, art: 'Arbeit', aktiv: true });
  });
});
