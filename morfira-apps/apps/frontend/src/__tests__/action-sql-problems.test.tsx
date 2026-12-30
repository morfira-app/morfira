import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { BuilderProblem, FlowProblemConfig } from '@morfira/builder-shared';

/**
 * The problems panel of the action editor asks the database about the SQL of the draft (ADR 0641) —
 * after a pause in typing, without the steps of a foreign database, and without flickering while the
 * next answer is on its way.
 */

const postMock = vi.fn();
vi.mock('../lib/api-client.js', () => ({ api: { post: (...a: unknown[]) => postMock(...a) } }));
const { useActionSqlProblems } = await import('../features/admin/use-action-sql-problems.js');

const finding = (reason: string): BuilderProblem => ({
  id: 'step-sql:n1',
  severity: 'error',
  messageKey: 'problems.stepSqlRejected',
  messageParams: { name: 'Schreiben', reason },
  targetId: 'n1',
});
const draft = (...nodes: Array<Record<string, unknown>>) =>
  ({
    nodes: [{ id: 'start', type: 'start' }, ...nodes],
    edges: [],
  }) as unknown as FlowProblemConfig;
const write = (query: string) => ({ id: 'n1', type: 'write', name: 'Schreiben', query });

let host: HTMLDivElement;
let root: Root;
let seen: BuilderProblem[] = [];
const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
let queries = client();

function Panel({ config }: { config: FlowProblemConfig | null }) {
  seen = useActionSqlProblems(7, config);
  return null;
}
const show = (config: FlowProblemConfig | null) =>
  act(async () =>
    root.render(
      <QueryClientProvider client={queries}>
        <Panel config={config} />
      </QueryClientProvider>
    )
  );
/** The answer reaches the component one tick after the request. */
const pause = async (ms: number) => {
  for (const part of [ms, 1]) await act(async () => void (await vi.advanceTimersByTimeAsync(part)));
};

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  vi.useFakeTimers();
  postMock.mockReset();
  queries = client();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

describe('useActionSqlProblems', () => {
  it('fragt nach einer Pause und zeigt, was die Datenbank sagt', async () => {
    postMock.mockResolvedValue({ data: [finding('column "x" does not exist')] });
    const config = draft(write('UPDATE a SET x = 1'), {
      id: 'n2',
      type: 'query',
      query: 'SELECT TOP 5 * FROM kunden',
      connectorId: 3,
    });
    await show(null);
    await show(config);
    expect(postMock).not.toHaveBeenCalled();
    await pause(700);
    expect(postMock).toHaveBeenCalledExactlyOnceWith('/api/admin/apps/7/actions/check-sql', {
      nodes: [write('UPDATE a SET x = 1')],
    });
    expect(seen).toEqual([finding('column "x" does not exist')]);
  });

  it('fragt beim Tippen nicht bei jedem Zeichen und behält so lange die letzte Antwort', async () => {
    postMock.mockResolvedValueOnce({ data: [finding('alt')] });
    await show(draft(write('A')));
    await pause(700);
    let answer: (v: unknown) => void = () => undefined;
    postMock.mockReturnValueOnce(new Promise((r) => (answer = r)));
    for (const query of ['AB', 'ABC', 'ABCD']) {
      await show(draft(write(query)));
      await pause(100);
    }
    expect(postMock).toHaveBeenCalledTimes(1);
    await pause(700);
    expect(postMock).toHaveBeenCalledTimes(2);
    expect(seen).toEqual([finding('alt')]);
    answer({ data: [] });
    await pause(1);
    expect(seen).toEqual([]);
  });

  it('fragt nicht, wenn es kein eigenes SQL gibt, und schweigt, wenn die Antwort ausbleibt', async () => {
    await show(draft({ id: 'n1', type: 'notify' }, write('  ')));
    await pause(700);
    expect(postMock).not.toHaveBeenCalled();
    postMock.mockRejectedValue(new Error('502'));
    await show(draft(write('SELECT 1')));
    await pause(700);
    expect(postMock).toHaveBeenCalledTimes(1);
    expect(seen).toEqual([]);
  });
});
