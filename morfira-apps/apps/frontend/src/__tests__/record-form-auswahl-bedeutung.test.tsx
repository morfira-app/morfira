import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ContextTree, PageElement } from '@morfira/types';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * Finding BA18: the table showed `in_arbeit` as the badge "In Arbeit" (short `valueMeanings` of the data
 * model, ADR 0477), the form offered the same value raw as `in_arbeit`. The choice now reads the same
 * labels by the same rule (`auswahlBeschriftungen`); what is stored stays the code.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));

const LANG = 'Auftrag ist angenommen und wird gerade auf der Baustelle bearbeitet';
const SCHEMA_STATUS = {
  name: 'status',
  label: 'Status',
  type: 'select',
  options: ['offen', 'in_arbeit', 'erledigt'],
  valueMeanings: { in_arbeit: 'In Arbeit', erledigt: LANG },
};
const postMock = vi.fn(() => Promise.resolve({ data: { recordKey: 'R-1' } }));
const getMock = vi.fn((_url: string) =>
  Promise.resolve({ data: { collection: 'auftraege', fields: [SCHEMA_STATUS] } })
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
  postMock.mockClear();
  getMock.mockClear();
});

async function rendere(
  config: Record<string, unknown>,
  initialData: unknown[] = []
): Promise<HTMLDivElement> {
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
  // The schema query needs a few ticks until its answer is in the state.
  for (let i = 0; i < 10; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
  return container;
}

const optionen = (c: HTMLElement, feld = 'status') =>
  [...c.querySelectorAll<HTMLOptionElement>(`[data-testid="field-${feld}"] option`)]
    .filter((o) => o.value !== '')
    .map((o) => [o.value, o.textContent]);

describe('record-form: Auswahl zeigt die Beschriftung aus dem Datenmodell (BA18)', () => {
  it('Formular aus dem Schema: „In Arbeit“ statt in_arbeit, lange Bedeutung fällt auf den Wert zurück', async () => {
    const c = await rendere({ collection: 'auftraege' });
    expect(optionen(c)).toEqual([
      ['offen', 'offen'],
      ['in_arbeit', 'In Arbeit'],
      ['erledigt', 'erledigt'],
    ]);
  });

  it('gespeichert wird der Wert, nicht die Beschriftung', async () => {
    const c = await rendere({ collection: 'auftraege' });
    const auswahl = c.querySelector<HTMLSelectElement>('[data-testid="field-status"]')!;
    await act(async () => {
      auswahl.value = 'in_arbeit';
      auswahl.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(auswahl.value).toBe('in_arbeit');
    expect(auswahl.selectedOptions[0]!.textContent).toBe('In Arbeit');
    const absenden = [...c.querySelectorAll('button')].at(-1)!;
    await act(async () => absenden.click());
    const aufrufe = postMock.mock.calls as unknown as Array<
      [string, { data: Record<string, unknown> }]
    >;
    expect(aufrufe.at(-1)![1].data['status']).toBe('in_arbeit');
  });

  it('eigene Feldliste ohne Bedeutungen holt sie aus dem Schema — auch beim Absenden über eine Aktion', async () => {
    const c = await rendere({
      collection: 'auftraege',
      submitActionId: 42,
      fields: [
        { name: 'status', label: 'Status', type: 'select', options: ['offen', 'in_arbeit'] },
      ],
    });
    expect(getMock).toHaveBeenCalledWith('/api/apps/1/records/auftraege/schema');
    expect(optionen(c)).toEqual([
      ['offen', 'offen'],
      ['in_arbeit', 'In Arbeit'],
    ]);
  });

  it('eigene Bedeutungen am Feld gehen vor, und ohne Auswahl ohne Beschriftung kein Schema-Abruf', async () => {
    const c = await rendere({
      collection: 'auftraege',
      submitActionId: 42,
      fields: [
        {
          name: 'status',
          type: 'select',
          options: ['in_arbeit'],
          valueMeanings: { in_arbeit: 'Läuft' },
        },
      ],
    });
    expect(optionen(c)).toEqual([['in_arbeit', 'Läuft']]);
    expect(getMock).not.toHaveBeenCalled();
  });

  it('Mehrfachauswahl liest dieselben Beschriftungen', async () => {
    const c = await rendere({
      collection: 'auftraege',
      fields: [
        {
          name: 'gewerke',
          type: 'multiselect',
          options: ['dach_rinne', 'elektro'],
          valueMeanings: { dach_rinne: 'Dachrinne' },
        },
      ],
    });
    expect(optionen(c, 'gewerke')).toEqual([
      ['dach_rinne', 'Dachrinne'],
      ['elektro', 'elektro'],
    ]);
  });

  it('nur lesend zeigt der gewählte Wert seine Beschriftung', async () => {
    const c = await rendere({ collection: 'auftraege', readOnly: true }, [
      { record_key: 'A-1', status: 'in_arbeit' },
    ]);
    const auswahl = c.querySelector<HTMLSelectElement>('[data-testid="field-status"]')!;
    expect(auswahl.disabled).toBe(true);
    expect(auswahl.value).toBe('in_arbeit');
    expect(auswahl.selectedOptions[0]!.textContent).toBe('In Arbeit');
  });
});
