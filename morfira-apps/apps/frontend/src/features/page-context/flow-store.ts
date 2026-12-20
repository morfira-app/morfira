import type { FlowContext } from '@morfira/types';

/**
 * Cross-page / cross-step state, persisted in sessionStorage so it survives page
 * navigations within a session (but not a new tab/session). This is the client-side
 * home of the `${flow.KEY}` scope; the values are sent to the backend on resolve.
 */
const STORAGE_KEY = 'morfira-flow';

export function readFlow(): FlowContext {
  if (typeof sessionStorage === 'undefined') return {};
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as FlowContext) : {};
  } catch {
    // Corrupt/unavailable storage must not break the page — degrade to empty scope.
    return {};
  }
}

export function writeFlow(key: string, value: string): FlowContext {
  const next = { ...readFlow(), [key]: value };
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    console.warn('flow-store: could not persist flow value');
  }
  return next;
}
