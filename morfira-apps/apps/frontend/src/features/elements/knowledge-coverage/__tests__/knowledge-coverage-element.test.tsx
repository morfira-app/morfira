import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ContextTree, PageElement } from '@morfira/types';

import '../../../../lib/i18n.js';
import en from '../../../../locales/en.json';

/**
 * Knowledge in the apps (ADR 0350) on the rendered element: the summary and the filter “nur ohne
 * Wissen” (only without knowledge), notes with a dead anchor as a jump into the Knowledge app (under
 * the app's slug), and re-attaching only for whoever the server offers it to — with a follow-up
 * question and a message that stays even if the row disappears afterwards.
 */
const T = en.knowledgeCoverage;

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

const { default: KnowledgeCoverageElement } = await import('../KnowledgeCoverageElement.js');
const { PageContextProvider } = await import('../../../page-context/PageContextProvider.js');
const { ConfirmProvider } = await import('../../../shared/ConfirmProvider.js');

const kontext = {
  params: {},
  page: { PAGE_ID: 1, PAGE_NAME: 'Abdeckung', PAGE_SLUG: 'abdeckung', elements: {} },
  user: { USERNAME: 't' },
  app: { APP_ID: 9, APP_NAME: 'Wissen', APP_SLUG: 'wissen-test' },
  sys: {},
  flow: {},
} as unknown as ContextTree;

const TOT = {
  anchor: 'app:dach/auftrag',
  reason: 'table',
  notes: [{ id: 'n1', title: 'Regiestunden' }],
  more: false,
};

function abdeckung(over: Record<string, unknown> = {}) {
  return {
    configured: true,
    tables: 2,
    withKnowledge: 1,
    apps: [
      {
        slug: 'dach',
        name: 'Dach',
        tables: [
          { table: 'auftraege', notes: 3, fieldCount: 2, fields: [{ name: 'dachart', notes: 2 }], records: 1 },
          { table: 'kunden', notes: 0, fieldCount: 1, fields: [], records: 0 },
        ],
      },
    ],
    dead: [TOT],
    deadTruncated: false,
    canRetarget: false,
    ...over,
  };
}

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

async function rendere(config: Record<string, unknown> = {}) {
  const element = {
    id: 5,
    element_type: 'knowledge-coverage',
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
        children: createElement(ConfirmProvider, {
          children: createElement(PageContextProvider, {
            initialContext: kontext,
            children: createElement(KnowledgeCoverageElement, {
              element,
              initialData: [],
              appId: 9,
              pageId: 1,
            } as never),
          }),
        }),
      })
    )
  );
  return container;
}

const warte = (pruefe: () => void) => vi.waitFor(pruefe, { timeout: 5000, interval: 20 });
const knopf = (text: string) =>
  [...document.body.querySelectorAll('button')].find((b) => b.textContent?.trim() === text);

describe('knowledge-coverage', () => {
  it('fasst zusammen und zeigt auf Wunsch nur die Tabellen ohne Wissen', async () => {
    getMock.mockResolvedValue({ data: abdeckung() });
    const c = await rendere();
    await warte(() => expect(c.textContent).toContain('1 of 2 tables have knowledge.'));
    expect(getMock).toHaveBeenCalledWith('/api/apps/9/knowledge/coverage');
    expect(c.querySelector('[data-testid="coverage-dach-auftraege"]')?.textContent).toContain(
      'dachart (2)'
    );
    const filter = c.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    await act(async () => filter.click());
    expect(c.querySelector('[data-testid="coverage-dach-auftraege"]')).toBeNull();
    expect(c.querySelector('[data-testid="coverage-dach-kunden"]')?.textContent).toContain(T.none);
  });

  it('springt aus einem toten Anker in die Notiz — unter dem Kürzel der App', async () => {
    getMock.mockResolvedValue({ data: abdeckung() });
    const c = await rendere({ notePage: '/${app.APP_SLUG}/notizen' });
    await warte(() => expect(c.textContent).toContain('Regiestunden'));
    const link = [...c.querySelectorAll('a')].find((a) => a.textContent === 'Regiestunden');
    expect(link?.getAttribute('href')).toBe('/wissen-test/notizen?note_id=n1');
    expect(c.textContent).toContain(T.reason_table);
  });

  it('bietet das Umhängen nur an, wo der Server es erlaubt', async () => {
    getMock.mockResolvedValue({ data: abdeckung({ dead: [{ ...TOT, candidates: ['app:dach/auftraege'] }] }) });
    const c = await rendere();
    await warte(() => expect(c.textContent).toContain('Regiestunden'));
    expect(c.querySelector('select')).toBeNull();
  });

  it('hängt nach Rückfrage um und meldet es, auch wenn die Zeile danach verschwindet', async () => {
    getMock.mockResolvedValueOnce({
      data: abdeckung({ canRetarget: true, dead: [{ ...TOT, candidates: ['app:dach/auftraege'] }] }),
    });
    getMock.mockResolvedValue({ data: abdeckung({ canRetarget: true, dead: [] }) });
    postMock.mockResolvedValue({ data: { status: 'done', notes: 2, unproven: 0 } });
    const c = await rendere();
    await warte(() => expect(c.querySelector('select')).not.toBeNull());
    const select = c.querySelector('select')!;
    await act(async () => {
      select.value = 'app:dach/auftraege';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await act(async () => knopf(T.retarget)!.click());
    // First the follow-up question, then the call.
    expect(postMock).not.toHaveBeenCalled();
    const bestaetigen = [...document.body.querySelectorAll('[role="dialog"] button')].find(
      (b) => b.textContent?.trim() === T.retarget
    ) as HTMLButtonElement | undefined;
    expect(bestaetigen).toBeDefined();
    await act(async () => bestaetigen!.click());
    expect(postMock).toHaveBeenCalledWith('/api/apps/9/knowledge/coverage/retarget', {
      from: 'app:dach/auftrag',
      to: 'app:dach/auftraege',
    });
    await warte(() => expect(c.textContent).toContain(T.deadNone));
    expect(c.textContent).toContain('2 notes are now attached to app:dach/auftraege.');
  });

  it('sagt, wenn kein Wissen eingerichtet ist', async () => {
    getMock.mockResolvedValue({ data: abdeckung({ configured: false, apps: [], dead: [] }) });
    const c = await rendere();
    await warte(() => expect(c.textContent).toContain(T.notConfigured));
    expect(c.textContent).not.toContain(T.deadNone);
  });
});
