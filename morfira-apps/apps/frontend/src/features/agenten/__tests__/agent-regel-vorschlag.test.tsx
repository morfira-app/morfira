import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import '../../../lib/i18n.js';
import en from '../../../locales/en.json';
import type { AgentVoll } from '../agenten-api.js';

/**
 * A rule suggestion from the overview (Core ADR-119, ADR 0598): the rules tab opens with the
 * suggested tool chosen and says so; tools that act outward through a server (the toolbox of the
 * app) can be chosen as well. Creating the rule — with its conditions — stays with the person.
 */
const apiMock = { regeln: vi.fn(), regelAnlegen: vi.fn() };
vi.mock('../agenten-api.js', async (original) => {
  const mod = await original<typeof import('../agenten-api.js')>();
  return { ...mod, agentenApi: { ...mod.agentenApi, ...apiMock } };
});

const { default: AgentRegeln } = await import('../AgentRegeln.js');
const { useAuthStore } = await import('../../../stores/auth-store.js');

const AGENT = {
  name: 'mahnwesen',
  responsible: 'anna',
  owner: null,
  template_of: null,
  darfBearbeiten: true,
  tools: [{ tool: 'create_task', config_override: {}, require_approval: false }],
  autonomy: {
    level: 'with_approval',
    outward_tools: ['mcp_morfira-dach-mahnwesen_apps_run_action'],
    rules: 0,
  },
} as unknown as AgentVoll;

let container: HTMLDivElement | null = null;
let root: Root | null = null;
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null;
  apiMock.regeln.mockReset();
  apiMock.regelAnlegen.mockReset();
});

async function zeige(vorschlag?: string) {
  useAuthStore.setState({ user: { username: 'anna', isAdmin: true } as never });
  apiMock.regeln.mockResolvedValue([]);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root!.render(
      createElement(
        QueryClientProvider,
        { client },
        createElement(AgentRegeln, { agent: AGENT, vorschlag })
      )
    );
  });
}

describe('AgentRegeln with a suggestion', () => {
  it('opens with the suggested tool chosen and says what it is about', async () => {
    await zeige('mcp_morfira-dach-mahnwesen_apps_run_action');
    const auswahl = container!.querySelector('select')!;
    expect(auswahl.value).toBe('mcp_morfira-dach-mahnwesen_apps_run_action');
    expect(container!.querySelector('[data-testid="regel-vorschlag"]')!.textContent).toContain(
      'mcp_morfira-dach-mahnwesen_apps_run_action'
    );
    // Nothing is created on the way.
    expect(apiMock.regelAnlegen).not.toHaveBeenCalled();
  });

  it('offers the assigned tools and those acting outward through a server', async () => {
    await zeige();
    const optionen = [...container!.querySelectorAll('select')[0]!.options].map((o) => o.value);
    expect(optionen).toEqual(['create_task', 'mcp_morfira-dach-mahnwesen_apps_run_action']);
    expect(container!.querySelector('[data-testid="regel-vorschlag"]')).toBeNull();
    expect(en.agenten.regeln.vorschlag).toContain('{{werkzeug}}');
  });
});
