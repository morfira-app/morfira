import { createElement, type ReactElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ContextTree } from '@morfira/types';
import { PageContextProvider } from '../features/page-context/PageContextProvider.js';
import { ReloadContext, type ReloadContextValue } from '../features/page-viewer/reload-context.js';

/**
 * The environment a calendar lives in within the product (ADR 0303/0304): QueryClient (data model
 * of the resources), page context (the element's value, bus) and reload context (dependents after
 * a click). The router is mocked per test file — `vi.mock` applies only where it is written.
 */
export function nachladen(over: Partial<ReloadContextValue> = {}): ReloadContextValue {
  return {
    liveData: {},
    reloadingIds: new Set<number>(),
    elementErrors: {},
    triggerReload: () => {},
    triggerReloadMany: () => {},
    reloadAll: () => {},
    ...over,
  } as ReloadContextValue;
}

export const SEITE = {
  params: {},
  page: { PAGE_ID: 1, PAGE_NAME: 'T', PAGE_SLUG: 't', elements: {} },
  user: {},
  app: { APP_ID: 1 },
  sys: {},
  flow: {},
} as unknown as ContextTree;

/** Only the reload context — for tests that build the page and QueryClient themselves. */
export function mitNachladen(kind: ReactElement, reload = nachladen()): ReactElement {
  return createElement(ReloadContext.Provider, { value: reload }, kind);
}

/** QueryClient, page context and reload context around an element. */
export function kalenderUmgebung(
  kind: ReactElement,
  opts: { reload?: ReloadContextValue; seite?: ContextTree } = {}
): ReactElement {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return createElement(
    QueryClientProvider,
    { client },
    createElement(PageContextProvider, {
      initialContext: opts.seite ?? SEITE,
      children: mitNachladen(kind, opts.reload),
    })
  );
}
