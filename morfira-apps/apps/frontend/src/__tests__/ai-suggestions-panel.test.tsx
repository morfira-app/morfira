import { describe, it, expect, afterEach, beforeAll } from 'vitest';
import { createElement, act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
// Side-effect: initialize the global i18n instance so `useTranslation()` works in jsdom.
import '../lib/i18n.js';
import AiSuggestionsPanel from '../features/admin/AiSuggestionsPanel.js';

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

/** Primes the query cache so the panel renders synchronously without hitting the network. */
function withPrimedClient(actionId: number, suggestions: unknown[]): ReactElement {
  const qc = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } },
  });
  qc.setQueryData(['action-ai-suggestions', actionId], { data: suggestions });
  return createElement(
    QueryClientProvider,
    { client: qc },
    createElement(AiSuggestionsPanel, { actionId })
  );
}

describe('AiSuggestionsPanel (P2.4)', () => {
  it('renders each from→to suggestion with its reason', () => {
    mount(
      withPrimedClient(5, [
        { fromType: 'transform', toType: 'ai_summarize', reason: 'Verdichten kann KI übernehmen.' },
      ])
    );
    const text = container.textContent ?? '';
    expect(text).toContain('transform');
    expect(text).toContain('ai_summarize');
    expect(text).toContain('Verdichten kann KI übernehmen.');
  });

  it('renders nothing when the action has no replaceable steps', () => {
    mount(withPrimedClient(5, []));
    expect(container.querySelector('ul')).toBeNull();
    expect(container.textContent).toBe('');
  });
});
