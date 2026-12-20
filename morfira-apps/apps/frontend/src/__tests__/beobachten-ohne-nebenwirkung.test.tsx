import { describe, it, expect, vi, beforeEach, afterEach, beforeAll } from 'vitest';
import { createElement, act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { usePageData, buildPageQuery } from '../features/page-viewer/hooks/use-page-data.js';
import { useInspectStore } from '../stores/inspect-store.js';
import { useAuthStore } from '../stores/auth-store.js';

/**
 * Guard for ADR 0143, **spike V4**: switching on does not reload.
 *
 * `debug` was in the query key. Toggling the inspection mode thereby fetched the **whole page**
 * again, bypassed the cache (ADR 0116) and made the error banner disappear (ADR 0140,
 * B1) — a tool that changes the picture when you look is only good for half the cases.
 *
 * Both are checked: that toggling triggers **no** fetch and that a
 * parameter change still triggers one — the second half is the one you break when
 * repairing the first.
 */

const getMock = vi.fn();
vi.mock('../lib/api-client.js', () => ({
  api: { get: (...args: unknown[]) => getMock(...args) },
}));

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLElement;
let root: Root;
let client: QueryClient;

function Huelle({ children }: { children: ReactNode }) {
  return createElement(QueryClientProvider, { client }, children);
}

function Probe({ params }: { params?: Record<string, string> }) {
  usePageData(1, 'home', '/api/apps', params);
  return null;
}

function mount(params?: Record<string, string>) {
  act(() =>
    root.render(createElement(Huelle, null, createElement(Probe, params ? { params } : {})))
  );
}

beforeEach(() => {
  getMock.mockReset();
  getMock.mockResolvedValue({ data: { page: {}, elements: [], initialData: {} } });
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  useAuthStore.setState({ user: { username: 'admin', isAdmin: true } as never });
  useInspectStore.setState({ enabled: false });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  useAuthStore.setState({ user: null });
  useInspectStore.setState({ enabled: false });
});

describe('V4 — der Inspektionsmodus steht nicht im Query-Key', () => {
  it('holt beim Umschalten **nicht** neu', async () => {
    mount();
    await act(async () => undefined);
    expect(getMock).toHaveBeenCalledTimes(1);

    act(() => useInspectStore.getState().toggle());
    await act(async () => undefined);

    expect(getMock).toHaveBeenCalledTimes(1);
  });

  it('holt bei einem Parameter-Wechsel weiterhin neu', async () => {
    mount({ film: '1' });
    await act(async () => undefined);
    expect(getMock).toHaveBeenCalledTimes(1);

    mount({ film: '2' });
    await act(async () => undefined);

    expect(getMock).toHaveBeenCalledTimes(2);
  });

  it('trägt `debug=1`, wenn der Modus **beim Auslösen** aktiv war', async () => {
    useInspectStore.setState({ enabled: true });
    mount();
    await act(async () => undefined);
    expect(String(getMock.mock.calls[0]?.[0])).toContain('debug=1');
  });

  it('trägt es nicht, wenn er aus war', async () => {
    mount();
    await act(async () => undefined);
    expect(String(getMock.mock.calls[0]?.[0])).not.toContain('debug=1');
  });

  it('trägt es auch für einen Admin nicht, solange der Modus aus ist', async () => {
    useAuthStore.setState({ user: { username: 'anna', isAdmin: false } as never });
    useInspectStore.setState({ enabled: true });
    mount();
    await act(async () => undefined);
    // A non-admin gets no debug information anyway — the request is not even made.
    expect(String(getMock.mock.calls[0]?.[0])).not.toContain('debug=1');
  });
});

describe('buildPageQuery bleibt, was es war', () => {
  it('hängt das Flag an, wenn es verlangt wird', () => {
    expect(buildPageQuery(undefined, true)).toBe('?debug=1');
  });
});
