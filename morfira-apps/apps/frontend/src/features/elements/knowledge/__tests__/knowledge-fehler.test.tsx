import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ContextTree, PageElement } from '@morfira/types';

// i18n as in confirm-dialog.test.tsx: default language en.
import '../../../../lib/i18n.js';

import en from '../../../../locales/en.json';

/**
 * ADR 0225 — if a service behind “Fragen” (ask) fails, plain text appears and the question is back in the field.
 * Before, it vanished together with the input, and raw JSON appeared below (visual check 2026-10-04).
 */

const { default: KnowledgeElement } = await import('../KnowledgeElement.js');
const { PageContextProvider } = await import('../../../page-context/PageContextProvider.js');

function kontext(): ContextTree {
  return {
    params: {},
    page: { PAGE_ID: 1, PAGE_NAME: 'Fragen', PAGE_SLUG: 'fragen', elements: {} },
    user: { USERNAME: 't' },
    app: { APP_ID: 1, APP_NAME: 'Wissen', APP_SLUG: 'wissen' },
    sys: {},
    flow: {},
  } as unknown as ContextTree;
}

let container: HTMLDivElement;
let root: Root;
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

async function frage(status: number, body: unknown) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify(body), { status }))
  );
  const element = {
    id: 1,
    element_type: 'knowledge',
    ref_name: 'wissensfrage',
    config: { knowledgeBase: 'wissen' },
    data_source: null,
  } as unknown as PageElement;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() =>
    root.render(
      createElement(PageContextProvider, {
        initialContext: kontext(),
        children: createElement(KnowledgeElement, {
          element,
          initialData: [],
          appId: 1,
          pageId: 1,
        } as never),
      })
    )
  );
  const feld = container.querySelector('textarea')!;
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
  await act(async () => {
    setter.call(feld, 'Welche Pakete gibt es?');
    feld.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const knopf = [...container.querySelectorAll('button')].find(
    (b) => b.textContent === en.element.knowledge.ask
  )!;
  await act(async () => knopf.click());
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
  return container;
}

describe('knowledge: Fehler eines Dienstes', () => {
  it('zeigt Klartext, die Rohmeldung nur aufklappbar, und gibt die Frage zurück ins Feld', async () => {
    const c = await frage(502, {
      code: 'AI_ERROR',
      message: 'OpenAI-compatible provider returned 500: {"code":"INTERNAL_ERROR"}',
    });
    expect(c.querySelector('[role="alert"] p')?.textContent).toBe(en.element.knowledge.unavailable);
    expect(c.querySelector('[role="alert"] details')?.textContent).toContain(
      'provider returned 500'
    );
    expect(c.querySelector('textarea')!.value).toBe('Welche Pakete gibt es?');
  });

  it('zeigt eine Meldung der Anfrage selbst (4xx) wie bisher', async () => {
    const c = await frage(400, { code: 'VALIDATION_ERROR', message: 'Frage zu lang' });
    expect(c.querySelector('[role="alert"] p')?.textContent).toContain('Frage zu lang');
    expect(c.querySelector('[role="alert"] details')).toBeNull();
  });
});
