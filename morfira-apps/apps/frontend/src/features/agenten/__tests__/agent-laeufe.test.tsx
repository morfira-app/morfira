import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import '../../../lib/i18n.js';
import en from '../../../locales/en.json';
import type { AgentVoll, Lauf } from '../agenten-api.js';

/**
 * The runs of an agent (ADR 0510) — and that a dry run is recognizable as one (ADR 0595): in the
 * list it would otherwise look like a run that sent the reminder.
 */
const T = en.agenten.laeufe;

const lauf = (extra: Partial<Lauf>): Lauf => ({
  id: 'r',
  agent: 'mahnwesen',
  trigger: 'morfira',
  question: 'Mahnlauf',
  answer: 'ok',
  agent_path: ['mahnwesen'],
  tokens_in: 10,
  tokens_out: 5,
  duration_ms: 1200,
  status: 'ok',
  error: null,
  started_by: 'anna',
  responsible: 'anna',
  created_at: '2026-12-10T12:00:00Z',
  ...extra,
});

const apiMock = { laeufe: vi.fn(), lauf: vi.fn() };
vi.mock('../agenten-api.js', async (original) => {
  const mod = await original<typeof import('../agenten-api.js')>();
  return { ...mod, agentenApi: { ...mod.agentenApi, ...apiMock } };
});

const testlaufProps: Array<Record<string, unknown>> = [];
vi.mock('../AgentTestlauf.js', () => ({
  default: (props: Record<string, unknown>) => {
    testlaufProps.push(props);
    return createElement('div', { 'data-testid': 'testlauf-stub' });
  },
}));

const { default: AgentLaeufe } = await import('../AgentLaeufe.js');
const AGENT = { name: 'mahnwesen', parameters: [] } as unknown as AgentVoll;

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null;
  container = null;
  apiMock.laeufe.mockReset();
  apiMock.lauf.mockReset();
  testlaufProps.length = 0;
});

async function zeige(agent?: AgentVoll) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root!.render(
      createElement(
        QueryClientProvider,
        { client },
        createElement(AgentLaeufe, { name: 'mahnwesen', ...(agent ? { agent } : {}) })
      )
    );
  });
  await vi.waitFor(() =>
    expect(container!.querySelector('[data-testid="agent-laeufe"]')).not.toBeNull()
  );
}

describe('AgentLaeufe', () => {
  it('marks a dry run — and only a dry run', async () => {
    apiMock.laeufe.mockResolvedValue([
      lauf({ id: 'probe', dry_run: true }),
      lauf({ id: 'echt', dry_run: false }),
      lauf({ id: 'alt' }), // a Core before dry runs names no flag
    ]);
    await zeige();
    const zeilen = [...container!.querySelectorAll('li')];
    expect(zeilen).toHaveLength(3);
    expect(zeilen.map((z) => z.querySelector('[data-testid="lauf-probe"]')?.textContent)).toEqual([
      T.probelauf,
      undefined,
      undefined,
    ]);
  });

  it('says of a recorded call that it was not executed', async () => {
    apiMock.laeufe.mockResolvedValue([lauf({ id: 'probe', dry_run: true })]);
    apiMock.lauf.mockResolvedValue(
      lauf({
        id: 'probe',
        dry_run: true,
        tools: [
          { tool_name: 'apps_query_records', status: 'ok', duration_ms: 40, created_at: null },
          { tool_name: 'apps_propose_action', status: 'dry', duration_ms: 0, created_at: null },
        ],
      })
    );
    await zeige();
    await act(async () => container!.querySelector('button')!.click());
    await vi.waitFor(() => expect(container!.querySelector('ol')).not.toBeNull());
    const kette = [...container!.querySelectorAll('ol li')].map((l) => l.textContent);
    expect(kette).toEqual([
      'apps_query_records · ok · 40 ms',
      `apps_propose_action · ${T.nichtAusgefuehrt}`,
    ]);
  });

  it('repeats a run with its task — and names the first run as predecessor', async () => {
    apiMock.laeufe.mockResolvedValue([lauf({ id: 'r1', question: 'Mahne Meier' })]);
    await zeige(AGENT);
    const knopf = container!.querySelector<HTMLButtonElement>('[data-testid="lauf-wiederholen"]')!;
    await act(async () => knopf.click());
    expect(container!.querySelector('[data-testid="testlauf-stub"]')).not.toBeNull();
    expect(testlaufProps.at(-1)).toMatchObject({ vorgabe: 'Mahne Meier', wiederholt: 'r1' });
  });

  it('offers no repetition of a sub-agent run or of a continuation after an answer', async () => {
    apiMock.laeufe.mockResolvedValue([
      lauf({ id: 'r1', trigger: 'subagent' }),
      lauf({ id: 'r2', trigger: 'answer', previous_run_id: 'r0' }),
    ]);
    await zeige(AGENT);
    expect(container!.querySelector('[data-testid="lauf-wiederholen"]')).toBeNull();
  });

  it('names repetition and continuation, and a run that asked', async () => {
    apiMock.laeufe.mockResolvedValue([
      lauf({ id: 'r3', trigger: 'answer', previous_run_id: 'r2' }),
      lauf({ id: 'r2', finish_reason: 'question', previous_run_id: 'r1' }),
      lauf({ id: 'r1', created_at: '2026-12-10T08:00:00Z' }),
    ]);
    await zeige();
    const zeilen = [...container!.querySelectorAll('li')];
    const herkunft = zeilen.map(
      (z) => z.querySelector('[data-testid="lauf-herkunft"]')?.textContent ?? null
    );
    expect(herkunft[0]).toContain(en.agenten.laeufe.fortsetzungVon.split('{{')[0]!.trim());
    expect(herkunft[1]).toContain(en.agenten.laeufe.wiederholungVon.split('{{')[0]!.trim());
    expect(herkunft[2]).toBeNull();
    expect(zeilen[1]!.querySelector('[data-testid="lauf-rueckfrage"]')?.textContent).toBe(
      T.rueckfrage
    );
  });
});
