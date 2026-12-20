import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ContextTree, PageElement } from '@morfira/types';

/**
 * Guard for ADR 0185: The `workflow-trigger` resolves the admin's template (`defaultValue` of an
 * input field) **in the browser**, exactly once — the server takes the values as text afterwards.
 * A typed value travels unchanged, even if it contains `${…}`. The server's half
 * is checked by `workflow-trigger-run.test.ts`.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));
const postMock = vi.fn();
vi.mock('../lib/api-client.js', () => ({
  ApiClientError: class ApiClientError extends Error {},
  api: { post: (...args: unknown[]) => postMock(...args), get: vi.fn() },
}));

const { default: WorkflowTriggerElement } =
  await import('../features/elements/workflow-trigger/WorkflowTriggerElement.js');
const { PageContextProvider } = await import('../features/page-context/PageContextProvider.js');
const { ConfirmProvider } = await import('../features/shared/ConfirmProvider.js');

const kontext = {
  params: { MONAT: '2026-07' },
  page: {
    PAGE_ID: 5,
    PAGE_NAME: 'Test',
    PAGE_SLUG: 'test',
    elements: { kunde: { value: 'ACME', _type: 'select' } },
  },
  user: { USERNAME: 'bearbeiter' },
  app: { APP_ID: 1, APP_NAME: 'Test', MANDANT: 'mandant-wert' },
  sys: {},
  flow: {},
} as unknown as ContextTree;

const element = {
  id: 9,
  app_id: 1,
  page_id: 5,
  element_type: 'workflow-trigger',
  ref_name: 'start',
  config: {
    workflowId: 8,
    confirm: false,
    payloadFields: [
      { key: 'KUNDE', label: 'Kunde', defaultValue: 'Kunde: ${page.elements.kunde.value}' },
      { key: 'NOTIZ', label: 'Notiz' },
    ],
  },
  data_source: null,
} as unknown as PageElement;

let container: HTMLDivElement;
let root: Root;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  postMock.mockReset().mockResolvedValue({ data: { runId: 1, status: 'success' } });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

/** Renders the element, optionally types into the note field and starts the run. */
async function starten(notiz?: string): Promise<Record<string, unknown>> {
  await act(async () => {
    root.render(
      createElement(ConfirmProvider, {
        children: createElement(PageContextProvider, {
          initialContext: kontext,
          children: createElement(WorkflowTriggerElement as never, {
            element,
            initialData: [],
            appId: 1,
            pageId: 5,
          }),
        }),
      })
    );
  });
  if (notiz !== undefined) {
    const feld = container.querySelectorAll('input')[1] as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => {
      setter.call(feld, notiz);
      feld.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }
  await act(async () => {
    (container.querySelector('button') as HTMLButtonElement).click();
  });
  const [, body] = postMock.mock.calls[0] as [string, Record<string, unknown>];
  return body;
}

describe('workflow-trigger: die Vorlage löst der Browser auf, der eingetippte Wert bleibt Text', () => {
  it('das Feld zeigt den aufgelösten Vorgabewert, nicht die Vorlage (Demo-Befund EA1)', async () => {
    await act(async () => {
      root.render(
        createElement(ConfirmProvider, {
          children: createElement(PageContextProvider, {
            initialContext: kontext,
            children: createElement(WorkflowTriggerElement as never, {
              element,
              initialData: [],
              appId: 1,
              pageId: 5,
            }),
          }),
        })
      );
    });
    expect((container.querySelectorAll('input')[0] as HTMLInputElement).value).toBe('Kunde: ACME');
  });

  it('ein unberührtes Feld schickt seinen defaultValue aufgelöst', async () => {
    const body = await starten();
    expect((body['vars'] as Record<string, string>)['KUNDE']).toBe('Kunde: ACME');
  });

  it('ein getipptes `${app.MANDANT}` reist wörtlich — nicht als App-Variable', async () => {
    const body = await starten('${app.MANDANT}');
    expect((body['vars'] as Record<string, string>)['NOTIZ']).toBe('${app.MANDANT}');
  });

  it('URL-Parameter reisen unverändert, der Seiten-Snapshot nicht mehr', async () => {
    const body = await starten();
    expect(body['params']).toEqual({ MONAT: '2026-07' });
    expect(body).not.toHaveProperty('elements');
    expect(body).not.toHaveProperty('flow');
  });
});
