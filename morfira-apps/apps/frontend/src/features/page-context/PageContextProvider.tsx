import { createContext, useEffect, useRef, type ReactNode } from 'react';
import type { ContextTree } from '@morfira/types';
import { createPageContextState, type PageContextState } from './page-context-state.js';
import { contextSnapshotOf } from './context-snapshot.js';
import { registerContextReader } from '../../stores/page-trace.js';

export const PageContext = createContext<PageContextState | null>(null);

interface Props {
  initialContext: ContextTree;
  children: ReactNode;
}

export function PageContextProvider({ initialContext, children }: Props) {
  const stateRef = useRef<PageContextState | null>(null);
  // Create once: the tree carries the registered element values, and those do not survive a
  // rebuild.
  if (!stateRef.current) {
    stateRef.current = createPageContextState(initialContext);
  }

  /**
   * The **parameters** catch up (ADR 0134).
   *
   * They are the one piece of context that changes without a re-mount: a row button sets
   * `?film=42` via the router, the route stays the same, the component stays mounted. Without this
   * catching up, `${params.film}` stayed empty — and a dialog with `openIfParam` never opened.
   */
  const paramsSchluessel = JSON.stringify(initialContext.params ?? {});
  useEffect(() => {
    stateRef.current?.setParams(initialContext.params ?? {});
    // Via the key, not via the object: the caller rebuilds it on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paramsSchluessel]);

  /**
   * The context tree becomes **readable** (ADR 0141, finding B3). The "Zustand" (state) section of
   * the diagnostics bundle from ADR 0061 was always empty — nobody filled `contextScopes`, because
   * the tree existed only inside this provider. A reader is registered, not a copy: that way it
   * costs nothing as long as nobody looks.
   */
  useEffect(() => {
    const state = stateRef.current;
    if (!state) return;
    return registerContextReader(() => contextSnapshotOf(state.getTree()));
  }, []);

  return <PageContext.Provider value={stateRef.current}>{children}</PageContext.Provider>;
}
