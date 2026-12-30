import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act, useEffect, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ContextTree, PageElement } from '@morfira/types';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * ADR 0387 — a business rejection (step `reject`) reaches the user as a notice, not as an
 * error: the form shows only the message, keeps the inputs and does not report “Gespeichert” (saved);
 * the run toast is yellow and carries the message itself. Before, the form reported green
 * “gespeichert” (saved) and emptied the fields (Dorfladen, L5) or “Die Aktion ist fehlgeschlagen.
 * invalid input syntax for type integer …” (Architekturbüro, A6).
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));
const postMock = vi.fn();
vi.mock('../lib/api-client.js', () => ({
  api: { post: postMock, get: vi.fn() },
  // The form translates errors via `apiErrorLine`, which checks against this class.
  ApiClientError: class ApiClientError extends Error {},
}));

const { default: RecordFormElement } =
  await import('../features/elements/record-form/RecordFormElement.js');
const { PageContextProvider } = await import('../features/page-context/PageContextProvider.js');
const { usePageContext } = await import('../features/page-context/use-page-context.js');
const { ReloadContext } = await import('../features/page-viewer/reload-context.js');
const { reduceSse } = await import('../features/notifications/notifications-store.js');
const { toastTon } = await import('../features/notifications/toast-ton.js');

const kontext = {
  params: {},
  page: { PAGE_ID: 1, PAGE_NAME: 'Test', PAGE_SLUG: 'test', elements: {} },
  user: { USERNAME: 'tester', DISPLAY_NAME: 'Tester', USER_ID: '1' },
  app: { APP_ID: 1, APP_NAME: 'Test' },
  sys: {},
  flow: {},
} as unknown as ContextTree;

const gehoert: string[] = [];
/** Listens on the bus — like a dialog waiting for its `closeEvent`. */
function Lauscher() {
  const ctx = usePageContext();
  useEffect(() => ctx.bus.on('custom', (evt) => void gehoert.push(evt.name)), [ctx.bus]);
  return null;
}

let container: HTMLDivElement;
let root: Root;
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  gehoert.length = 0;
});

function rendere(): HTMLDivElement {
  const element = {
    id: 5,
    app_id: 1,
    page_id: 1,
    element_type: 'record-form',
    ref_name: 'form',
    config: {
      fields: [{ name: 'massnahme', label: 'Maßnahme', type: 'text' }],
      submitActionId: 42,
      clearOnSuccess: true,
    },
    data_source: null,
    sort_order: 1,
    is_active: true,
  } as unknown as PageElement;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const tree: ReactElement = createElement(QueryClientProvider, {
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
        children: [
          createElement(Lauscher, { key: 'l' }),
          createElement(RecordFormElement, {
            key: 'f',
            element,
            initialData: [],
            appId: 1,
            pageId: 1,
          }),
        ],
      }),
    }),
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(tree));
  return container;
}

async function absenden(c: HTMLDivElement): Promise<void> {
  const knopf = c.querySelector('[data-testid="record-submit"]') as HTMLButtonElement;
  await act(async () => {
    knopf.click();
    await new Promise((r) => setTimeout(r, 0));
  });
}

describe('Absage im Formular', () => {
  it('zeigt nur die Meldung, behält die Eingabe und meldet nicht „Gespeichert“', async () => {
    postMock.mockResolvedValue({
      data: { status: 'rejected', error: 'Über dem Grenzwert: Bitte eine Maßnahme eintragen.' },
    });
    const c = rendere();
    const feld = c.querySelector('input') as HTMLInputElement;
    const setzer = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    act(() => {
      setzer.call(feld, 'Tür geschlossen');
      feld.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await absenden(c);
    expect(c.textContent).toContain('Über dem Grenzwert: Bitte eine Maßnahme eintragen.');
    expect(c.textContent).not.toContain('recordForm.saved');
    // Not “Die Aktion ist fehlgeschlagen.” in front of it — the message is the whole answer.
    expect(c.textContent).not.toContain('errors.generic');
    expect((c.querySelector('input') as HTMLInputElement).value).toBe('Tür geschlossen');
  });
});

describe('Das Datenmodell lehnt ab, was die Aktion des Formulars schreibt (ADR 0641)', () => {
  it('zeigt den Befund mit der Beschriftung — ohne Rohtext und ohne „Die Aktion ist fehlgeschlagen“', async () => {
    postMock.mockResolvedValue({
      data: {
        status: 'error',
        error: 'the combination of ma, datum already exists',
        errorInfo: {
          art: 'record',
          teile: {},
          issues: [
            { field: 'ma', label: 'Mitarbeiter', code: 'required', message: 'ma: required' },
          ],
        },
      },
    });
    const c = rendere();
    await absenden(c);
    expect(c.textContent).toContain('errors.code.VALIDATION_FAILED.message');
    expect(c.textContent).toContain('Mitarbeiter: ');
    expect(c.textContent).not.toMatch(/combination|errors\.generic|recordForm\.saved/);
  });

  it('übersetzt auch jeden anderen Schrittfehler, statt den Text des Servers zu zeigen', async () => {
    postMock.mockResolvedValue({
      data: {
        status: 'error',
        error: 'the database rejected the statement (SQLSTATE 42883)',
        errorInfo: { art: 'database', teile: { state: '42883' } },
      },
    });
    const c = rendere();
    await absenden(c);
    expect(c.textContent).toContain('stepFail.database');
    expect(c.textContent).not.toContain('SQLSTATE');
  });
});

describe('Absage als Lauf-Toast', () => {
  it('der Store hält sie als `rejected` mit der Meldung', () => {
    const nachher = reduceSse(
      { notifications: [], runs: {} },
      {
        event: 'action:failed',
        data: { runId: 9, status: 'rejected', error: 'Entwurf schon vorhanden.' },
      }
    );
    expect(nachher.runs[9]).toEqual({
      runId: 9,
      stepIndex: 0,
      status: 'rejected',
      error: 'Entwurf schon vorhanden.',
    });
  });

  it('ist gelb und bleibt stehen — ein Fehler bleibt rot', () => {
    expect(toastTon({ runId: 9, stepIndex: 0, status: 'rejected', error: 'x' })).toEqual({
      ton: 'warnung',
      bleibt: true,
    });
    expect(toastTon({ runId: 9, stepIndex: 0, status: 'error' }).ton).toBe('fehler');
  });
});
