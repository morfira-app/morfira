import { useContext } from 'react';
import { PageContext } from './PageContextProvider.js';
import type { PageContextState } from './page-context-state.js';

export function usePageContext(): PageContextState {
  const ctx = useContext(PageContext);
  if (!ctx) throw new Error('usePageContext must be used inside <PageContextProvider>');
  return ctx;
}
