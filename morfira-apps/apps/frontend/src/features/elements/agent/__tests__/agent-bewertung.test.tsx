import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import '../../../../lib/i18n.js';
import en from '../../../../locales/en.json';
import de from '../../../../locales/de.json';
import type { PageElement } from '@morfira/types';

/**
 * Feedback on a result (Core ADR-119, ADR 0598): after a run the element asks “was this helpful?”;
 * a thumb sends the value for exactly this run, page and element; the same thumb again takes it
 * back. A cancelled run and a run without its identifier offer nothing to rate.
 */
const T = en.element.agent.bewertung;

const getMock = vi.fn();
const postMock = vi.fn();
vi.mock('../../../../lib/api-client.js', async (orig) => ({
  ...(await orig<typeof import('../../../../lib/api-client.js')>()),
  api: { get: getMock, post: postMock },
}));
const fetchMock = vi.fn();

const { default: AgentElement } = await import('../AgentElement.js');

const ELEMENT = {
  id: 5,
  element_type: 'agent',
  config: { agent: 'mahnwesen', mode: 'auftrag', instruction: 'Mahnlauf' },
} as unknown as PageElement;

function strom(ereignisse: Array<Record<string, unknown>>): Response {
  const text = ereignisse.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('');
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(new TextEncoder().encode(text));
      c.close();
    },
  });
  return { ok: true, status: 200, body } as unknown as Response;
}

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null;
  container = null;
  getMock.mockReset();
  postMock.mockReset();
  fetchMock.mockReset();
});

async function laufe(ereignisse: Array<Record<string, unknown>>) {
  getMock.mockImplementation(async (url: string) =>
    url.includes('/agenten/info')
      ? {
          data: {
            name: 'mahnwesen',
            vorhanden: true,
            profil: '',
            pausiert: false,
            agentenAn: true,
          },
        }
      : { data: [] }
  );
  postMock.mockResolvedValue({ data: {} });
  fetchMock.mockResolvedValue(strom(ereignisse));
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root!.render(
      createElement(
        QueryClientProvider,
        { client },
        createElement(AgentElement, {
          element: ELEMENT,
          appId: 3,
          pageId: 11,
          initialData: [],
        } as never)
      )
    );
  });
  const start = [...container.querySelectorAll('button')].find(
    (b) => b.textContent === en.element.agent.starten
  )!;
  await act(async () => start.click());
  await vi.waitFor(() => expect(container!.textContent).toContain('Zwei Mahnungen'));
}

const daumen = (label: string) =>
  container!.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`);
const klick = async (el: HTMLElement) => {
  await act(async () => {
    el.click();
    await new Promise((r) => setTimeout(r, 0));
  });
};
const FERTIG = [
  { type: 'run', run_id: 'lauf-1', agent: 'mahnwesen' },
  { type: 'done', answer: 'Zwei Mahnungen entworfen.', approvals: [] },
];

describe('Rückmeldung am Ergebnis', () => {
  it('sends the value for this run, page and element — the same thumb again takes it back', async () => {
    await laufe(FERTIG);
    expect(container!.textContent).toContain(T.frage);
    await klick(daumen(T.gut)!);
    expect(postMock).toHaveBeenLastCalledWith('/api/apps/3/agenten/laeufe/lauf-1/bewertung', {
      pageId: 11,
      elementId: 5,
      wert: 1,
    });
    expect(daumen(T.gut)!.getAttribute('aria-pressed')).toBe('true');
    await klick(daumen(T.schlecht)!);
    expect(postMock).toHaveBeenLastCalledWith(
      '/api/apps/3/agenten/laeufe/lauf-1/bewertung',
      expect.objectContaining({ wert: -1 })
    );
    await klick(daumen(T.schlecht)!);
    expect(postMock).toHaveBeenLastCalledWith(
      '/api/apps/3/agenten/laeufe/lauf-1/bewertung',
      expect.objectContaining({ wert: null })
    );
    expect(daumen(T.schlecht)!.getAttribute('aria-pressed')).toBe('false');
  });

  it('nothing to rate without the identifier of the run', async () => {
    await laufe([{ type: 'done', answer: 'Zwei Mahnungen entworfen.', approvals: [] }]);
    expect(container!.querySelector('[data-testid="agent-bewertung"]')).toBeNull();
  });

  it('both languages ask the same', () => {
    expect(Object.keys(de.element.agent.bewertung).sort()).toEqual(Object.keys(T).sort());
  });
});
