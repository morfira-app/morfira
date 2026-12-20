import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ContextTree, PageElement } from '@morfira/types';

/**
 * Guard for ADR 0184: the council element's question is resolved **exactly once** — here, in the
 * browser, where the values of the other elements live. The server takes it as text afterwards.
 *
 * What is checked is the browser's half: the author's template (`${page.elements.input_2.value}`)
 * is resolved, but the inserted value is not resolved again — a typed `${app.MANDANT}`
 * travels literally. The server's half is checked by `nutzertext-bleibt-text.test.ts`.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));
const postMock = vi.fn();
vi.mock('../lib/api-client.js', () => ({
  ApiClientError: class ApiClientError extends Error {},
  api: { post: (...args: unknown[]) => postMock(...args), get: vi.fn() },
}));

const { default: CouncilElement } = await import('../features/elements/council/CouncilElement.js');
const { PageContextProvider } = await import('../features/page-context/PageContextProvider.js');

const kontext = (eingabe: string) =>
  ({
    params: {},
    page: {
      PAGE_ID: 5,
      PAGE_NAME: 'Test',
      PAGE_SLUG: 'test',
      elements: { input_2: { value: eingabe, _type: 'input' } },
    },
    user: { USERNAME: 'betrachter' },
    app: { APP_ID: 1, APP_NAME: 'Test', MANDANT: 'mandant-wert' },
    sys: {},
    flow: {},
  }) as unknown as ContextTree;

let container: HTMLDivElement;
let root: Root;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  postMock.mockReset().mockResolvedValue({
    data: {
      answer: 'ok',
      council: { turns: [], agreements: [], disagreements: [], stances: {}, failed: [] },
    },
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

/** The element as on the live page: the question comes from an input field. */
async function fragen(eingabe: string): Promise<Record<string, unknown>> {
  const element = {
    id: 9,
    app_id: 1,
    page_id: 5,
    element_type: 'council',
    ref_name: 'rat',
    config: { question: 'Frage: ${page.elements.input_2.value}', model: '@env/rat' },
    data_source: null,
  } as unknown as PageElement;
  await act(async () => {
    root.render(
      createElement(PageContextProvider, {
        initialContext: kontext(eingabe),
        children: createElement(CouncilElement as never, {
          element,
          initialData: [],
          appId: 1,
          pageId: 5,
        }),
      })
    );
  });
  await act(async () => {
    (container.querySelector('button') as HTMLButtonElement).click();
  });
  const [, body] = postMock.mock.calls[0] as [string, Record<string, unknown>];
  return body;
}

describe('Council-Frage: die Vorlage wird aufgelöst, der Wert darin nicht', () => {
  it('der Wert des Eingabefeldes steht in der Frage', async () => {
    expect((await fragen('Soll das Projekt starten?'))['question']).toBe(
      'Frage: Soll das Projekt starten?'
    );
  });

  it('ein getipptes `${app.MANDANT}` reist wörtlich — nicht als App-Variable', async () => {
    expect((await fragen('${app.MANDANT}'))['question']).toBe('Frage: ${app.MANDANT}');
  });
});
