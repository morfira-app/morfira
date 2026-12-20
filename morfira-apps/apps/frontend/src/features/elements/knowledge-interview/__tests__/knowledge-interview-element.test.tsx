import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ContextTree, PageElement } from '@morfira/types';

import '../../../../lib/i18n.js';
import en from '../../../../locales/en.json';

/**
 * The interview (ADR 0351) on the rendered element: table from the address or by choice, an
 * unresolved token is not a table, what has already been answered is collapsed, and “Festhalten”
 * (record it) sends the finding, the question and the person's words — nothing the model wrote,
 * except the question.
 */
const T = en.knowledgeInterview;

const getMock = vi.fn();
const postMock = vi.fn();
vi.mock('../../../../lib/api-client.js', async (original) => {
  const mod = await original<typeof import('../../../../lib/api-client.js')>();
  return {
    ...mod,
    api: {
      ...mod.api,
      get: (...a: unknown[]) => getMock(...a),
      post: (...a: unknown[]) => postMock(...a),
    },
  };
});

const { default: KnowledgeInterviewElement } = await import('../KnowledgeInterviewElement.js');
const { PageContextProvider } = await import('../../../page-context/PageContextProvider.js');

function kontext(params: Record<string, string>): ContextTree {
  return {
    params,
    page: { PAGE_ID: 4, PAGE_NAME: 'Interview', PAGE_SLUG: 'interview', elements: {} },
    user: { USERNAME: 't' },
    app: { APP_ID: 9, APP_NAME: 'Wissen', APP_SLUG: 'wissen-test' },
    sys: {},
    flow: {},
  } as unknown as ContextTree;
}

const FRAGE = {
  key: 'app:dach/auftraege|negative:tage',
  kind: 'negative',
  field: 'tage',
  fieldLabel: 'Lieferzeit',
  facts: '1 von 12 Werten in „Lieferzeit“ sind negativ.',
  examples: ['„-3“'],
  question: 'Was bedeutet eine Lieferzeit von -3 Tagen?',
  title: 'Negative Lieferzeit',
  answered: false,
};
const ALT = { ...FRAGE, key: 'app:dach/auftraege|sparse:kunde', question: 'Warum fehlt der Kunde?', answered: true };
const ERGEBNIS = {
  configured: true,
  table: { slug: 'dach', appName: 'Dach', table: 'auftraege' },
  questions: [FRAGE, ALT],
};

let container: HTMLDivElement;
let root: Root;
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  getMock.mockReset();
  postMock.mockReset();
});

async function rendere(config: Record<string, unknown>, params: Record<string, string> = {}) {
  const element = {
    id: 5,
    element_type: 'knowledge-interview',
    ref_name: null,
    config,
    data_source: null,
  } as unknown as PageElement;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () =>
    root.render(
      createElement(QueryClientProvider, {
        client,
        children: createElement(PageContextProvider, {
          initialContext: kontext(params),
          children: createElement(KnowledgeInterviewElement, {
            element,
            initialData: [],
            appId: 9,
            pageId: 4,
          } as never),
        }),
      })
    )
  );
  return container;
}

const warte = (pruefe: () => void) => vi.waitFor(pruefe, { timeout: 5000, interval: 20 });
const knopf = (c: HTMLElement, text: string) =>
  [...c.querySelectorAll('button')].find((b) => b.textContent?.trim() === text);
const tippe = async (el: HTMLInputElement | HTMLTextAreaElement, wert: string) =>
  act(async () => {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, wert);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
const KONFIG = { app: '${params.app}', collection: '${params.table}', notePage: '/${app.APP_SLUG}/notizen' };

describe('knowledge-interview', () => {
  it('fragt über die Tabelle aus der Adresse und klappt Beantwortetes zu', async () => {
    postMock.mockResolvedValue({ data: ERGEBNIS });
    const c = await rendere(KONFIG, { app: 'dach', table: 'auftraege' });
    expect(getMock).not.toHaveBeenCalled();
    expect(c.textContent).toContain('dach/auftraege');
    await act(async () => knopf(c, T.ask)!.click());
    expect(postMock).toHaveBeenCalledWith('/api/apps/9/knowledge/interview/questions', {
      pageId: 4,
      elementId: 5,
      app: 'dach',
      table: 'auftraege',
    });
    await warte(() => expect(c.textContent).toContain(FRAGE.question));
    expect(c.textContent).not.toContain(ALT.question);
    const zeige = c.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    await act(async () => zeige.click());
    expect(c.textContent).toContain(ALT.question);
    expect(c.textContent).toContain(T.answered);
  });

  it('ein unaufgelöstes Token ist keine Tabelle — dann wählt die Person', async () => {
    getMock.mockResolvedValue({ data: [{ slug: 'dach', appName: 'Dach', table: 'auftraege' }] });
    const c = await rendere(KONFIG);
    await warte(() => expect(c.querySelectorAll('option')).toHaveLength(2));
    expect(getMock).toHaveBeenCalledWith('/api/apps/9/knowledge/interview/tables?pageId=4&elementId=5');
    expect(knopf(c, T.ask)!.disabled).toBe(true);
    const select = c.querySelector('select')!;
    await act(async () => {
      select.value = 'dach/auftraege';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    postMock.mockResolvedValue({ data: ERGEBNIS });
    await act(async () => knopf(c, T.ask)!.click());
    expect(postMock.mock.calls[0]![1]).toMatchObject({ app: 'dach', table: 'auftraege' });
  });

  it('hält die Antwort fest — mit Befund, Frage und den Worten der Person', async () => {
    postMock.mockResolvedValueOnce({ data: { ...ERGEBNIS, questions: [FRAGE] } });
    const c = await rendere(KONFIG, { app: 'dach', table: 'auftraege' });
    await act(async () => knopf(c, T.ask)!.click());
    await warte(() => expect(c.querySelector('textarea')).not.toBeNull());
    expect(knopf(c, T.save)!.disabled).toBe(true);
    await tippe(c.querySelector('textarea')!, 'Eine Gutschrift.');
    postMock.mockResolvedValueOnce({ data: { id: 'n1', title: 'Negative Lieferzeit' } });
    await act(async () => knopf(c, T.save)!.click());
    expect(postMock).toHaveBeenLastCalledWith('/api/apps/9/knowledge/interview/answers', {
      pageId: 4,
      elementId: 5,
      app: 'dach',
      table: 'auftraege',
      key: FRAGE.key,
      title: 'Negative Lieferzeit',
      question: FRAGE.question,
      answer: 'Eine Gutschrift.',
    });
    await warte(() => expect(c.querySelector('[role="status"]')).not.toBeNull());
    const link = c.querySelector<HTMLAnchorElement>('[role="status"] a')!;
    expect(link.getAttribute('href')).toBe('/wissen-test/notizen?note_id=n1');
  });

  it('sagt, wenn kein Wissen eingerichtet ist', async () => {
    postMock.mockResolvedValue({ data: { ...ERGEBNIS, configured: false, questions: [] } });
    const c = await rendere(KONFIG, { app: 'dach', table: 'auftraege' });
    await act(async () => knopf(c, T.ask)!.click());
    await warte(() => expect(c.textContent).toContain(T.notConfigured));
  });
});
