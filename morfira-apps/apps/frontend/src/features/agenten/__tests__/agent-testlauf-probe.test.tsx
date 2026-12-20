import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import '../../../lib/i18n.js';
import en from '../../../locales/en.json';
import type { AgentVoll } from '../agenten-api.js';

/**
 * The test run as a dry run (ADR 0595, Core ADR-114): only on request, and then it says so to
 * the server; what the agent would have changed is listed with tool and arguments — once, not
 * twice — and a real run never claims that "nothing was changed".
 */
const T = en.agenten.probe;

const { default: AgentTestlauf } = await import('../AgentTestlauf.js');

const AGENT = { name: 'mahnwesen', parameters: [] } as unknown as AgentVoll;

function strom(ereignisse: Array<Record<string, unknown>>): Response {
  const text = ereignisse.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('');
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(new TextEncoder().encode(text));
      c.close();
    },
  });
  return { ok: true, status: 200, body } as unknown as Response;
}

const AKTION = {
  agent: 'mahnwesen',
  tool: 'email_send',
  arguments: { to: 'meier@example.org' },
  category: 'external_write',
  needs_approval: true,
};
const PROBE = [
  { type: 'agent_start', agent: 'mahnwesen' },
  { type: 'dry_action', ...AKTION },
  { type: 'tool_call', agent: 'mahnwesen', tool: 'email_send', error: false },
  {
    type: 'done',
    answer: 'Ich hätte eine Mahnung versendet.',
    approvals: [],
    dry_run: true,
    dry_actions: [AKTION],
  },
];

let container: HTMLDivElement | null = null;
let root: Root | null = null;
const fetchMock = vi.fn();

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null;
  container = null;
  fetchMock.mockReset();
});

async function zeige(props: Record<string, unknown> = {}) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(createElement(AgentTestlauf, { agent: AGENT, ...props }));
  });
}
const teil = (id: string) => container!.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const knopf = (text: string) =>
  [...container!.querySelectorAll('button')].find((b) => b.textContent?.trim() === text)!;
async function tippe(text: string) {
  const el = container!.querySelector('textarea')!;
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
  await act(async () => {
    setter.call(el, text);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const gesendet = () => JSON.parse(String(fetchMock.mock.calls.at(-1)![1].body));

describe('AgentTestlauf as a dry run', () => {
  it('is an ordinary run unless the person asks for a dry one', async () => {
    fetchMock.mockResolvedValue(strom([{ type: 'done', answer: 'ok', approvals: [] }]));
    await zeige();
    await tippe('Mahnlauf');
    await act(async () => knopf(en.agenten.test.starten).click());
    await vi.waitFor(() => expect(container!.textContent).toContain('ok'));
    expect(gesendet()).not.toHaveProperty('probe');
    // A real run does not claim that nothing was changed.
    expect(teil('agent-testlauf-getan')).toBeNull();
  });

  it('says so to the server and lists what the agent would have done — once', async () => {
    fetchMock.mockResolvedValue(strom(PROBE));
    await zeige();
    await tippe('Mahnlauf');
    await act(async () => teil('agent-testlauf-probe')!.click());
    await act(async () => knopf(T.starten).click());
    await vi.waitFor(() => expect(teil('agent-testlauf-getan')).not.toBeNull());
    expect(gesendet()).toMatchObject({ question: 'Mahnlauf', probe: true, stream: true });
    const liste = teil('agent-testlauf-getan')!;
    expect(liste.querySelectorAll('li')).toHaveLength(1);
    expect(liste.textContent).toContain('email_send');
    expect(liste.textContent).toContain(T.mitFreigabe);
    expect(liste.textContent).toContain('meier@example.org');
    // The recorded action is one step, not two (the ordinary `tool_call` follows it).
    const schritte = [...container!.querySelectorAll('ol')][0]!.querySelectorAll('li');
    expect([...schritte].filter((s) => s.textContent?.includes('email_send'))).toHaveLength(1);
  });

  it('says plainly when a dry run wanted to change nothing', async () => {
    fetchMock.mockResolvedValue(
      strom([
        { type: 'done', answer: 'Nichts zu tun.', approvals: [], dry_run: true, dry_actions: [] },
      ])
    );
    await zeige({ probe: 'immer' });
    await tippe('Mahnlauf');
    await act(async () => knopf(T.starten).click());
    await vi.waitFor(() => expect(teil('agent-testlauf-getan')).not.toBeNull());
    expect(teil('agent-testlauf-getan')!.textContent).toContain(T.nichts);
  });

  it('never calls a run a dry run that the Core did not confirm as one', async () => {
    // Asked for a rehearsal, answered like an ordinary run: then it may have been real.
    fetchMock.mockResolvedValue(strom([{ type: 'done', answer: 'Versendet.', approvals: [] }]));
    await zeige({ probe: 'immer' });
    await tippe('Mahnlauf');
    await act(async () => knopf(T.starten).click());
    await vi.waitFor(() => expect(teil('agent-testlauf-unbestaetigt')).not.toBeNull());
    expect(teil('agent-testlauf-unbestaetigt')!.textContent).toBe(T.nichtBestaetigt);
    expect(teil('agent-testlauf-getan')).toBeNull();
  });

  it('in the guided setup every run is dry: no switch, the task of the recipe prefilled', async () => {
    fetchMock.mockResolvedValue(strom(PROBE));
    await zeige({ probe: 'immer', vorgabe: 'Prüfe die Rechnungen.' });
    expect(teil('agent-testlauf-probe')).toBeNull();
    expect(container!.querySelector('textarea')!.value).toBe('Prüfe die Rechnungen.');
    await act(async () => knopf(T.starten).click());
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(gesendet().probe).toBe(true);
  });

  it('a repetition names the run it repeats (Core ADR-116) and reports its end', async () => {
    fetchMock.mockResolvedValue(strom([{ type: 'done', answer: 'ok', approvals: [] }]));
    const onFertig = vi.fn();
    await zeige({ vorgabe: 'Mahne Meier', wiederholt: 'r1', onFertig });
    await act(async () => knopf(en.agenten.test.starten).click());
    await vi.waitFor(() => expect(onFertig).toHaveBeenCalledTimes(1));
    expect(gesendet()).toMatchObject({ question: 'Mahne Meier', wiederholt: 'r1' });
  });

  it('says when the run ended with a question to the responsible person (Core ADR-117)', async () => {
    fetchMock.mockResolvedValue(
      strom([
        { type: 'question', agent: 'mahnwesen', question_id: 'q1', question: 'Stufe 1 oder 2?' },
        {
          type: 'done',
          answer: 'Ich habe nachgefragt.',
          approvals: [],
          finish_reason: 'question',
          question: { id: 'q1', question: 'Stufe 1 oder 2?' },
        },
      ])
    );
    await zeige();
    await tippe('Mahnlauf');
    await act(async () => knopf(en.agenten.test.starten).click());
    await vi.waitFor(() => expect(teil('agent-testlauf-gefragt')).not.toBeNull());
    expect(container!.textContent).toContain('Stufe 1 oder 2?');
  });
});
