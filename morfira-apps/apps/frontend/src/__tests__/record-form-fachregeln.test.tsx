import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ContextTree, PageElement } from '@morfira/types';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * The record form precomputes the table's rules (ADR 0405/0406, U13 part 3): A field that
 * a rule is just making required carries the asterisk; a violated rule names the admin's
 * message without sending; a status field offers only the previous value and the next steps.
 * The database enforces the rules — this is the help with filling in.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, o?: Record<string, unknown>) => (o ? `${key} ${JSON.stringify(o)}` : key),
    i18n: { language: 'de' },
  }),
}));
const postMock = vi.fn(() => Promise.resolve({ data: { recordKey: 'R-1' } }));
const getMock = vi.fn(() =>
  Promise.resolve({
    data: {
      fields: [
        { name: 'temperatur', label: 'Temperatur', type: 'number' },
        { name: 'grenzwert', label: 'Grenzwert', type: 'number' },
        { name: 'massnahme', label: 'Maßnahme', type: 'text' },
        {
          name: 'status',
          label: 'Status',
          type: 'select',
          options: ['offen', 'geprueft', 'abgelegt'],
        },
      ],
      rules: [
        {
          name: 'massnahme_noetig',
          when: 'temperatur > grenzwert',
          check: 'NICHT(ISTLEER(massnahme))',
          message: 'Über dem Grenzwert gehört eine Maßnahme dazu.',
        },
        {
          name: 'grenzwert_kalt',
          check: 'grenzwert <= 10',
          message: 'Der Grenzwert liegt höchstens bei 10 °C.',
        },
      ],
      transitions: { status: { '': ['offen'], offen: ['geprueft'], geprueft: ['abgelegt'] } },
    },
  })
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
});

async function rendere(initialData: unknown[]): Promise<HTMLDivElement> {
  const element = {
    id: 5,
    app_id: 1,
    page_id: 1,
    element_type: 'record-form',
    ref_name: 'form',
    config: { collection: 'berichte' },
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
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
  return container;
}

const feld = <T extends HTMLElement = HTMLInputElement>(n: string) =>
  container.querySelector<T>(`[data-testid="field-${n}"]`)!;
const beschriftung = (text: string) =>
  [...container.querySelectorAll('label')].find((l) => l.textContent?.startsWith(text))!;
const optionen = (n: string) =>
  [...feld<HTMLSelectElement>(n).options].map((o) => o.value).filter(Boolean);

function tippe(el: HTMLInputElement, value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function absenden() {
  await act(async () => {
    container
      .querySelector('[data-testid="record-submit"]')!
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 0));
  });
}

describe('record-form rechnet die Regeln der Tabelle vorab', () => {
  it('Pflicht, wenn …: der Stern folgt den Eingaben, Absenden fehlt mit dem Feld', async () => {
    await rendere([]);
    expect(beschriftung('Maßnahme').textContent).not.toContain('*');
    tippe(feld('temperatur'), '9');
    tippe(feld('grenzwert'), '7');
    expect(beschriftung('Maßnahme').textContent).toContain('*');
    await absenden();
    expect(container.textContent).toContain('recordForm.requiredMissing {"fields":"Maßnahme"}');
    expect(postMock).not.toHaveBeenCalled();
    tippe(feld('temperatur'), '5');
    expect(beschriftung('Maßnahme').textContent).not.toContain('*');
  });

  it('eine verletzte Regel nennt die Meldung des Admins und sendet nicht', async () => {
    await rendere([]);
    tippe(feld('grenzwert'), '12');
    await absenden();
    expect(container.textContent).toContain('Der Grenzwert liegt höchstens bei 10 °C.');
    expect(postMock).not.toHaveBeenCalled();
    tippe(feld('grenzwert'), '8');
    await absenden();
    expect(postMock).toHaveBeenCalledTimes(1);
  });

  it('Statuskette: beim Anlegen der Anfang, beim Bearbeiten der bisherige Wert und sein nächster', async () => {
    await rendere([]);
    expect(optionen('status')).toEqual(['offen']);
    act(() => root.unmount());
    container.remove();
    await rendere([{ record_key: 'M-1', temperatur: 4, grenzwert: 7, status: 'offen' }]);
    expect(optionen('status')).toEqual(['offen', 'geprueft']);
  });
});
