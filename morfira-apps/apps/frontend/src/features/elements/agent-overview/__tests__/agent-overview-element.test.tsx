import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ContextTree, PageElement } from '@morfira/types';

import '../../../../lib/i18n.js';
import de from '../../../../locales/de.json';
import en from '../../../../locales/en.json';
import {
  budgetProzent,
  kachelTon,
  sortiert,
  ueberfaellig,
  type AgentenZeile,
} from '../agent-overview.js';

/**
 * The element `agent-overview` (ADR 0594): one tile per agent, what needs someone first; pausing
 * and continuing; cancelling only where the server offers a run and only after the question;
 * a waiting approval leads to oversight; the selection is the element's value.
 */
const T = en.agentOverview;

const getMock = vi.fn();
const postMock = vi.fn();
vi.mock('../../../../lib/api-client.js', async (original) => {
  const mod = await original<typeof import('../../../../lib/api-client.js')>();
  return {
    ...mod,
    api: {
      ...mod.api,
      get: (...a: unknown[]) => getMock(...a),
      post: (...a: unknown[]) => postMock(...a),
    },
  };
});
const navigateMock = vi.fn();
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => navigateMock }));
const confirmMock = vi.fn();
vi.mock('../../../shared/ConfirmProvider.js', () => ({ useConfirm: () => confirmMock }));

const { default: AgentOverviewElement } = await import('../AgentOverviewElement.js');
const { PageContext } = await import('../../../page-context/PageContextProvider.js');
const { createPageContextState } = await import('../../../page-context/page-context-state.js');

const zeile = (agent: string, extra: Partial<AgentenZeile> = {}): AgentenZeile => ({
  agent,
  responsible: 'anna',
  state: 'active',
  runs: 4,
  delegated_runs: 0,
  error_rate: 0,
  intervention_rate: 0.25,
  approvals_pending: 0,
  budget_used: null,
  last_run_at: '2026-12-09T08:00:00+00:00',
  last_run_status: 'ok',
  schedule_enabled: false,
  next_run_at: null,
  tasks_open: 0,
  messages_unread: 0,
  questions_open: 0,
  next_task: null,
  running: 0,
  cancel_run_id: null,
  ...extra,
});

describe('what a tile derives from its row', () => {
  it('reads the tone from what needs someone', () => {
    expect(kachelTon(zeile('a'))).toBe('gut');
    expect(kachelTon(zeile('a', { last_run_status: 'error' }))).toBe('kritisch');
    // Core ADR-117: a question waiting for its responsible person needs someone, like an approval.
    expect(kachelTon(zeile('a', { questions_open: 1 }))).toBe('warnung');
    expect(kachelTon(zeile('a', { approvals_pending: 1 }))).toBe('warnung');
    expect(kachelTon(zeile('a', { state: 'paused' }))).toBe('warnung');
    expect(kachelTon(zeile('a', { last_run_status: 'cancelled' }))).toBe('warnung');
    expect(kachelTon(zeile('a', { last_run_status: null, last_run_at: null }))).toBe('neutral');
    // Switched off outranks everything: nothing there needs anyone.
    expect(kachelTon(zeile('a', { state: 'off', last_run_status: 'error' }))).toBe('neutral');
  });

  it('puts first what needs someone, then by name', () => {
    const reihenfolge = sortiert([
      zeile('zebra'),
      zeile('ruhig'),
      zeile('wartet', { approvals_pending: 2 }),
      zeile('kaputt', { last_run_status: 'error' }),
      zeile('aus', { state: 'off' }),
    ]).map((a) => a.agent);
    expect(reihenfolge).toEqual(['kaputt', 'wartet', 'ruhig', 'zebra', 'aus']);
  });

  it('calls a schedule overdue only after a grace period', () => {
    const jetzt = Date.parse('2026-12-10T10:00:00Z');
    expect(ueberfaellig(zeile('a', { next_run_at: '2026-12-10T09:00:00Z' }), jetzt)).toBe(true);
    expect(ueberfaellig(zeile('a', { next_run_at: '2026-12-10T09:58:00Z' }), jetzt)).toBe(false);
    expect(ueberfaellig(zeile('a', { next_run_at: '2026-12-11T07:00:00Z' }), jetzt)).toBe(false);
    expect(ueberfaellig(zeile('a'), jetzt)).toBe(false);
  });

  it('clamps the budget and knows "no limit"', () => {
    expect(budgetProzent(zeile('a'))).toBeNull();
    expect(budgetProzent(zeile('a', { budget_used: 0.254 }))).toBe(25);
    expect(budgetProzent(zeile('a', { budget_used: 1.7 }))).toBe(100);
  });
});

const ELEMENT = {
  id: 5,
  element_type: 'agent-overview',
  ref_name: 'agenten',
  config: { label: 'Unsere Agenten' },
} as unknown as PageElement;

let container: HTMLDivElement | null = null;
let root: Root | null = null;
let ctx: ReturnType<typeof createPageContextState>;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
function raeumeAb() {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null;
  container = null;
}
afterEach(() => {
  raeumeAb();
  getMock.mockReset();
  postMock.mockReset();
  navigateMock.mockReset();
  confirmMock.mockReset();
});

async function zeige(agenten: AgentenZeile[], verfuegbar = true) {
  getMock.mockResolvedValue({ data: { verfuegbar, agenten } });
  postMock.mockResolvedValue({ data: {} });
  ctx = createPageContextState({
    params: {},
    page: { PAGE_ID: 11, PAGE_NAME: 'Agenten', PAGE_SLUG: 'agenten', elements: {} },
    user: { USERNAME: 'anna' },
    app: { APP_ID: 3, APP_NAME: 'Dach', APP_SLUG: 'dach' },
    sys: {},
    flow: {},
  } as unknown as ContextTree);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root!.render(
      createElement(
        QueryClientProvider,
        { client },
        createElement(
          PageContext.Provider,
          { value: ctx },
          createElement(AgentOverviewElement, {
            element: ELEMENT,
            initialData: [],
            appId: 3,
            pageId: 11,
          })
        )
      )
    );
  });
  // The tiles come from a request — wait until it has been answered.
  await vi.waitFor(() => expect(container!.textContent).not.toContain(T.laedt), {
    timeout: 5000,
    interval: 20,
  });
}

const kachel = (agent: string) =>
  container!.querySelector<HTMLElement>(`[data-testid="agent-kachel-${agent}"]`)!;
const knopf = (in_: HTMLElement, text: string) =>
  [...in_.querySelectorAll('button')].find((b) => b.textContent?.trim() === text)!;
const klick = async (el: HTMLElement) => {
  await act(async () => {
    el.click();
  });
};

describe('AgentOverviewElement', () => {
  it('asks for its own page and element, and shows one tile per agent', async () => {
    await zeige([zeile('mahnwesen'), zeile('bestellung', { last_run_status: 'error' })]);
    expect(getMock).toHaveBeenCalledWith('/api/apps/3/agenten/uebersicht?pageId=11&elementId=5');
    const kacheln = [...container!.querySelectorAll('[data-testid^="agent-kachel-"]')];
    // The failed one first.
    expect(kacheln.map((k) => k.getAttribute('data-testid'))).toEqual([
      'agent-kachel-bestellung',
      'agent-kachel-mahnwesen',
    ]);
    expect(kachel('bestellung').getAttribute('data-ton')).toBe('kritisch');
    expect(container!.textContent).toContain('Unsere Agenten');
  });

  it('the selection is the value of the element — empty from the start, toggled by a click', async () => {
    await zeige([zeile('mahnwesen')]);
    const wert = () => ctx.getTree().page.elements['agenten']?.value;
    expect(wert()).toEqual({ agent: '' });
    await klick(kachel('mahnwesen').querySelector('button')!);
    expect(wert()).toEqual({ agent: 'mahnwesen' });
    await klick(kachel('mahnwesen').querySelector('button')!);
    expect(wert()).toEqual({ agent: '' });
  });

  it('pauses an active agent and lets a paused one continue', async () => {
    await zeige([zeile('mahnwesen'), zeile('ruht', { state: 'paused' })]);
    await klick(knopf(kachel('mahnwesen'), T.pausieren));
    expect(postMock).toHaveBeenLastCalledWith('/api/agenten/mahnwesen/pausieren', {
      pausiert: true,
    });
    // While one change is under way the buttons rest; then the tiles are read again.
    await vi.waitFor(() => expect(knopf(kachel('ruht'), T.fortsetzen).disabled).toBe(false));
    expect(getMock.mock.calls.length).toBeGreaterThanOrEqual(2);
    await klick(knopf(kachel('ruht'), T.fortsetzen));
    expect(postMock).toHaveBeenLastCalledWith('/api/agenten/ruht/pausieren', { pausiert: false });
  });

  it('says that a sub-agent worked although nobody asked it directly', async () => {
    await zeige([zeile('bestand', { runs: 0, delegated_runs: 3, intervention_rate: null })]);
    expect(kachel('bestand').textContent).toContain(T.delegiert_other.replace('{{count}}', '3'));
  });

  it('an agent that is switched off is not paused from here', async () => {
    await zeige([zeile('aus', { state: 'off' })]);
    expect(knopf(kachel('aus'), T.pausieren)).toBeUndefined();
    expect(knopf(kachel('aus'), T.fortsetzen)).toBeUndefined();
  });

  it('cancels only a run the server offers, and only after the question', async () => {
    await zeige([
      zeile('darf', { running: 1, cancel_run_id: 'lauf-1' }),
      zeile('darfnicht', { running: 1, cancel_run_id: null }),
    ]);
    expect(kachel('darfnicht').textContent).toContain(T.laeuft);
    expect(knopf(kachel('darfnicht'), T.abbrechen)).toBeUndefined();

    confirmMock.mockResolvedValueOnce(false);
    await klick(knopf(kachel('darf'), T.abbrechen));
    expect(postMock).not.toHaveBeenCalled();

    confirmMock.mockResolvedValueOnce(true);
    await klick(knopf(kachel('darf'), T.abbrechen));
    expect(postMock).toHaveBeenCalledWith('/api/apps/aufsicht/agenten-laeufe/lauf-1/abbrechen', {});
  });

  it('a waiting approval leads to oversight — nothing is decided here', async () => {
    await zeige([zeile('mahnwesen', { approvals_pending: 2 })]);
    const hinweis = [...kachel('mahnwesen').querySelectorAll('button')].find((b) =>
      b.textContent?.includes('2')
    )!;
    await klick(hinweis);
    expect(navigateMock).toHaveBeenCalledWith({ to: '/aufsicht' });
    expect(postMock).not.toHaveBeenCalled();
  });

  it('opens the agent in the workspace', async () => {
    await zeige([zeile('mahnwesen')]);
    await klick(knopf(kachel('mahnwesen'), T.oeffnen));
    expect(navigateMock).toHaveBeenCalledWith({ to: '/agenten', search: { agent: 'mahnwesen' } });
  });

  it('names how far the agent acts on its own (Core ADR-119), and nothing from an older Core', async () => {
    await zeige([
      zeile('mahnwesen', { autonomy_level: 'by_rules' }),
      zeile('bestellung', { autonomy_level: null }),
    ]);
    expect(kachel('mahnwesen').querySelector('[data-testid="agent-stufe"]')!.textContent).toBe(
      T.stufe.by_rules.name
    );
    expect(kachel('bestellung').querySelector('[data-testid="agent-stufe"]')).toBeNull();
  });

  it('a rule suggestion leads to the rules of the agent with the tool — nothing is created here', async () => {
    await zeige([
      zeile('mahnwesen', {
        rule_suggestion_tool: 'mcp_morfira-dach-mahnwesen_email_send',
        rule_suggestion_label: 'email_send',
        rule_suggestion_approved: 7,
      }),
    ]);
    const vorschlag = kachel('mahnwesen').querySelector<HTMLElement>(
      '[data-testid="agent-regel-vorschlag"]'
    )!;
    // The tile names the tool as a person knows it; the jump carries the catalog name.
    expect(vorschlag.textContent).toContain('email_send');
    expect(vorschlag.textContent).not.toContain('mcp_morfira');
    expect(vorschlag.textContent).toContain('7');
    await klick(vorschlag);
    expect(navigateMock).toHaveBeenCalledWith({
      to: '/agenten',
      search: {
        agent: 'mahnwesen',
        reiter: 'regeln',
        werkzeug: 'mcp_morfira-dach-mahnwesen_email_send',
      },
    });
    expect(postMock).not.toHaveBeenCalled();
  });

  it('shows the feedback on results, and nothing without any', async () => {
    await zeige([
      zeile('mahnwesen', { rated_up: 3, rated_down: 1 }),
      zeile('bestellung', { rated_up: 0, rated_down: 0 }),
    ]);
    expect(
      kachel('mahnwesen').querySelector('[data-testid="agent-rueckmeldung"]')!.textContent
    ).toContain('3');
    expect(kachel('bestellung').querySelector('[data-testid="agent-rueckmeldung"]')).toBeNull();
  });

  it('says when there is no Core, and when the person sees no agent', async () => {
    await zeige([], false);
    expect(container!.textContent).toContain(T.ohneCore);
    raeumeAb();
    await zeige([]);
    expect(container!.textContent).toContain(T.leer);
  });

  it('shows a rejection of the server instead of swallowing it', async () => {
    await zeige([zeile('mahnwesen')]);
    postMock.mockRejectedValueOnce(new Error('You may not pause this agent'));
    await klick(knopf(kachel('mahnwesen'), T.pausieren));
    await act(async () => {
      await Promise.resolve();
    });
    expect(container!.querySelector('[role="alert"]')).not.toBeNull();
  });

  it('both languages carry the same texts', () => {
    const schluessel = (o: object): string[] =>
      Object.entries(o).flatMap(([k, v]) =>
        typeof v === 'object' && v !== null ? schluessel(v).map((s) => `${k}.${s}`) : [k]
      );
    expect(schluessel(de.agentOverview).sort()).toEqual(schluessel(en.agentOverview).sort());
  });
});
