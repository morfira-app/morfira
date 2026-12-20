import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ContextTree } from '@morfira/types';

/** ADR 0227 — `quiet` travels along in the run call, and only if it is set. */

const postMock = vi.fn();
vi.mock('../../../lib/api-client.js', async (original) => {
  const mod = await original<typeof import('../../../lib/api-client.js')>();
  return { ...mod, api: { ...mod.api, post: (...a: unknown[]) => postMock(...a) } };
});

const { createPageContextState } = await import('../../page-context/page-context-state.js');
const { runElementServerActionDetailed } = await import('../element-action.js');

const context = {
  sys: {},
  user: { USERNAME: 'admin' },
  app: { APP_ID: 3, APP_NAME: 'Wissen' },
  page: { PAGE_ID: 9, elements: {} },
  params: {},
  flow: {},
} as unknown as ContextTree;

beforeEach(() => {
  postMock.mockReset();
  postMock.mockResolvedValue({
    data: { runId: 1, status: 'success', vars: {}, events: [], artifacts: [] },
  });
});

describe('runElementServerActionDetailed: quiet', () => {
  it('schickt quiet mit, wenn das Element es verlangt', async () => {
    const ctx = createPageContextState(structuredClone(context));
    await runElementServerActionDetailed(7, { ctx, navigate: vi.fn(), quiet: true });
    expect(postMock.mock.calls[0]![0]).toBe('/api/apps/3/actions/7/run');
    expect((postMock.mock.calls[0]![1] as { quiet?: boolean }).quiet).toBe(true);
  });

  it('lässt quiet weg, wenn es nicht gesetzt ist — jeder andere Lauf meldet sich wie bisher', async () => {
    const ctx = createPageContextState(structuredClone(context));
    await runElementServerActionDetailed(7, { ctx, navigate: vi.fn() });
    expect(postMock.mock.calls[0]![1]).not.toHaveProperty('quiet');
  });
});
