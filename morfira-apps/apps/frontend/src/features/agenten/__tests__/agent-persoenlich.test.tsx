import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * The personal agent in the workspace (ADR 0545): The tabs are the template and read-only for
 * everyone; above them is what belongs to the person — and only that is saved. Up to this point the
 * interface offered the owner every field, including tools and MCP servers.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: 'de', changeLanguage: vi.fn() },
  }),
  initReactI18next: { type: '3rdParty', init: () => undefined },
}));
vi.mock('../../shared/ConfirmProvider.js', () => ({ useConfirm: () => async () => true }));
vi.mock('../AgentLaeufe.js', () => ({ default: () => null }));
vi.mock('../AgentRegeln.js', () => ({ default: () => null }));
vi.mock('../AgentTestlauf.js', () => ({ default: () => null }));

const basis = {
  id: '1',
  name: 'anna-post',
  parent: null,
  model: 'test-model',
  profile_md: 'Du sortierst Post.',
  playbook_md: null,
  playbook_suggestion: null,
  variables: { ton: 'sachlich', geheim: 'x' },
  temperature: null,
  max_iterations: 5,
  max_tokens_per_day: null,
  output_schema: {},
  routing_keywords: [],
  pre_search: false,
  heartbeat_cron: '0 7 * * 1-5',
  heartbeat_enabled: false,
  reflection_enabled: false,
  active: true,
  paused: false,
  responsible: 'anna',
  app_slug: 'dach',
  param_policy: { ton: { mode: 'choice', choices: ['sachlich', 'knapp'] } },
  is_template: false,
  template_of: 'post-vorlage',
  owner: 'anna',
  expires_at: null,
  personal_instructions: 'Nur Kundenpost.',
  prompts: [],
  tools: [{ tool: 'email_send', config_override: {}, require_approval: false }],
  skills: [],
  collections: [],
  mcp_servers: [],
  parameters: [
    { name: 'ton', mode: 'choice', default: 'sachlich', choices: ['sachlich', 'knapp'] },
  ],
  darfBearbeiten: true,
};
let agent:
  | typeof basis
  | (Omit<typeof basis, 'owner' | 'template_of'> & { owner: null; template_of: null });
const aendern = vi.fn(async (..._a: unknown[]) => ({ data: agent }));
vi.mock('../agenten-api.js', async (orig) => {
  const echt = await orig<typeof import('../agenten-api.js')>();
  return {
    ...echt,
    agentenApi: {
      ...echt.agentenApi,
      holen: async () => agent,
      katalog: async () => ({
        tools: [],
        mcp_servers: [],
        models: [],
        skills: [],
        collections: [],
      }),
      aendern: (...a: unknown[]) => aendern(...a),
    },
  };
});

const { default: AgentDetail } = await import('../AgentDetail.js');
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLElement | undefined;
let root: Root | undefined;

async function zeige(extra: Record<string, unknown> = {}): Promise<HTMLElement> {
  container = document.createElement('div');
  document.body.appendChild(container);
  const r = createRoot(container);
  root = r;
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    r.render(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(AgentDetail, {
          name: 'anna-post',
          alle: [],
          isAdmin: false,
          zeitzone: 'Europe/Berlin',
          onGeloescht: () => undefined,
          ...extra,
        })
      )
    );
  });
  await act(async () => {
    await new Promise((res) => setTimeout(res, 0));
  });
  return container;
}

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  aendern.mockClear();
});

function knopf(el: HTMLElement, text: string): HTMLButtonElement {
  const b = [...el.querySelectorAll('button')].find((x) => x.textContent === text);
  if (!b) throw new Error(`Knopf „${text}“ nicht gefunden`);
  return b;
}

describe('Ein persönlicher Agent im Arbeitsplatz', () => {
  it('zeigt die eigenen Einstellungen bearbeitbar und die Reiter der Vorlage nur lesend', async () => {
    agent = basis;
    const el = await zeige();
    const eigen = el.querySelector<HTMLFieldSetElement>('[data-testid="agent-eigen"]');
    expect(eigen).not.toBeNull();
    expect(eigen!.disabled).toBe(false);
    expect(eigen!.querySelector('textarea')!.value).toBe('Nur Kundenpost.');
    expect(eigen!.querySelector('select')!.value).toBe('sachlich');
    const reiter = [...el.querySelectorAll('fieldset')].filter((f) => f !== eigen);
    expect(reiter.length).toBe(1);
    expect(reiter[0]!.disabled).toBe(true);
  });

  it('speichert nur, was der Person gehört', async () => {
    agent = basis;
    const el = await zeige();
    const haken = el.querySelector<HTMLInputElement>(
      '[data-testid="agent-eigen"] input[type="checkbox"]'
    )!;
    await act(async () => {
      haken.click();
    });
    await act(async () => {
      knopf(el, 'agenten.speichern').click();
      await new Promise((res) => setTimeout(res, 0));
    });
    expect(aendern).toHaveBeenCalledTimes(1);
    expect(aendern).toHaveBeenCalledWith('anna-post', {
      personal_instructions: 'Nur Kundenpost.',
      variables: { ton: 'sachlich', geheim: 'x' },
      paused: true,
    });
  });

  it('ein gewöhnlicher Agent bleibt, wie er war: keine eigenen Einstellungen, Reiter bearbeitbar', async () => {
    agent = { ...basis, owner: null, template_of: null };
    const el = await zeige();
    expect(el.querySelector('[data-testid="agent-eigen"]')).toBeNull();
    expect(el.querySelector('fieldset')!.disabled).toBe(false);
    await act(async () => {
      knopf(el, 'agenten.speichern').click();
      await new Promise((res) => setTimeout(res, 0));
    });
    expect(aendern.mock.calls[0]![1]).toHaveProperty('tools');
  });
});

describe('unsaved draft', () => {
  it('reports a changed draft, so the workspace can ask before switching', async () => {
    agent = basis;
    const onDirtyChange = vi.fn();
    const el = await zeige({ onDirtyChange });
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);

    const haken = el.querySelector<HTMLInputElement>(
      '[data-testid="agent-eigen"] input[type="checkbox"]'
    )!;
    await act(async () => {
      haken.click();
    });
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);

    // Leaving clears the report.
    act(() => root?.unmount());
    root = undefined;
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);
  });
});
