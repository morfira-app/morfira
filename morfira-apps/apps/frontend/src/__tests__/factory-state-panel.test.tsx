import { describe, it, expect, afterEach, beforeAll } from 'vitest';
import { createElement, act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Application } from '@morfira/types';
// Side-effect: initialize the global i18n instance so `useTranslation()` works in jsdom.
// i18n runs in the test on the default language (en) — the expectations below therefore check the
// English texts; the behavior is checked, not the translation.
import '../lib/i18n.js';
import { FactoryStatePanel } from '../features/admin/FactoryStatePanel.js';
import { ConfirmProvider } from '../features/shared/ConfirmProvider.js';

/**
 * Factory-state UI (ADR 0066). The return path is only worth as much as the list from which you select
 * it: if it shows unchanged pages too, the real hit drowns in noise; if it
 * offers a page of its own for “Zurücksetzen” (reset), it misleads — there is nothing to fetch there.
 */

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLElement;
let root: Root;

function mount(node: ReactElement) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(node));
}

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const app = { id: 7, name: 'Core Console', slug: 'core-console' } as Application;

function mitDiff(diff: unknown): ReactElement {
  const qc = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  qc.setQueryData(['app-factory', app.id], { data: diff });
  // The panel's follow-up questions run via useConfirm (rule 19d) — without a provider the hook throws.
  return createElement(
    QueryClientProvider,
    { client: qc },
    createElement(
      ConfirmProvider,
      null,
      createElement(FactoryStatePanel, { apps: [app], appId: app.id, onAppChange: () => {} })
    )
  );
}

const diff = (pages: Array<{ slug: string; title: string; status: string }>) => ({
  hasFactoryState: true,
  capturedAt: '2026-08-11T04:05:47.000Z',
  pages,
  summary: {
    changed: pages.filter((p) => p.status === 'changed').length,
    added: pages.filter((p) => p.status === 'added').length,
    removed: pages.filter((p) => p.status === 'removed').length,
    unchanged: pages.filter((p) => p.status === 'unchanged').length,
  },
});

describe('FactoryStatePanel', () => {
  it('listet nur abweichende Seiten', () => {
    mount(
      mitDiff(
        diff([
          { slug: 'models', title: 'Modelle', status: 'changed' },
          { slug: 'plugins', title: 'Plugins', status: 'unchanged' },
        ])
      )
    );
    expect(container.textContent).toContain('Modelle');
    expect(container.textContent).not.toContain('Plugins');
  });

  it('bietet für eine eigene Seite keinen Rückweg an', () => {
    // `added` = never present in the factory state. A checkmark there would promise a restore that
    // would in fact be a deletion — the one case in which the return path could do harm.
    mount(mitDiff(diff([{ slug: 'eigen', title: 'Meine Seite', status: 'added' }])));
    const box = container.querySelector('input[type="checkbox"]') as HTMLInputElement;
    expect(box.disabled).toBe(true);
  });

  it('erlaubt die Auswahl einer geänderten Seite', () => {
    mount(mitDiff(diff([{ slug: 'models', title: 'Modelle', status: 'changed' }])));
    const box = container.querySelector('input[type="checkbox"]') as HTMLInputElement;
    expect(box.disabled).toBe(false);
  });

  it('hält den Zurücksetzen-Knopf gesperrt, solange nichts gewählt ist', () => {
    // An active button without a selection invites a blind click — and “0 Seiten zurücksetzen” (reset 0 pages) is
    // no feedback anyone expects.
    mount(mitDiff(diff([{ slug: 'models', title: 'Modelle', status: 'changed' }])));
    const knopf = [...container.querySelectorAll('button')].find((b) =>
      /^Reset \d+ page/i.test(b.textContent ?? '')
    );
    expect(knopf?.hasAttribute('disabled')).toBe(true);
  });

  it('meldet Deckungsgleichheit statt einer leeren Liste', () => {
    mount(mitDiff(diff([{ slug: 'models', title: 'Modelle', status: 'unchanged' }])));
    expect(container.textContent).toContain('No deviation');
  });

  it('weist auf den fehlenden Werkszustand hin, statt Leere zu zeigen', () => {
    mount(mitDiff({ hasFactoryState: false, capturedAt: null, pages: [], summary: {} }));
    expect(container.textContent).toContain('No factory state has been captured');
  });
});
