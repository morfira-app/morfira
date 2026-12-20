import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * The editor of an app manager (ADR 0588): Permissions are granted by the instance admin. The manager sees only
 * what the agent already has and can take it away, but cannot choose a model and cannot pick an agent of
 * a foreign app as parent agent. The admin sees the whole catalog.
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

const agent = {
  id: '1',
  name: 'berater',
  parent: null,
  model: 'lokal',
  profile_md: 'Hilft.',
  playbook_md: null,
  playbook_suggestion: null,
  variables: {},
  temperature: null,
  max_iterations: 5,
  max_tokens_per_day: null,
  output_schema: {},
  routing_keywords: [],
  pre_search: false,
  heartbeat_cron: null,
  heartbeat_enabled: false,
  reflection_enabled: false,
  active: true,
  paused: false,
  responsible: 'anna',
  app_slug: 'dach',
  param_policy: {},
  is_template: false,
  template_of: null,
  owner: null,
  expires_at: null,
  prompts: [],
  tools: [{ tool: 'knowledge_search', config_override: { k: 3 }, require_approval: true }],
  skills: [],
  collections: ['dach-wissen'],
  mcp_servers: ['morfira-dach-berater'],
  darfBearbeiten: true,
};

const katalogVoll = {
  tools: [
    {
      name: 'http_request',
      description: '',
      kind: 'builtin',
      category: null,
      requires_approval: false,
      active: true,
    },
  ],
  mcp_servers: [{ name: 'morfira-lager-x', active: true }],
  models: ['lokal', 'cloud-gross'],
  skills: [],
  collections: ['lager-wissen'],
};
const katalogLeer = {
  tools: [],
  mcp_servers: [],
  models: [],
  skills: [],
  collections: [],
  nurAdminVergibt: true,
};
let katalog: typeof katalogVoll | typeof katalogLeer = katalogLeer;

vi.mock('../agenten-api.js', async (orig) => {
  const echt = await orig<typeof import('../agenten-api.js')>();
  return {
    ...echt,
    agentenApi: {
      ...echt.agentenApi,
      holen: async () => agent,
      katalog: async () => katalog,
      aendern: vi.fn(async () => ({ data: agent })),
    },
  };
});

const { default: AgentDetail } = await import('../AgentDetail.js');
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');

const kurz = (name: string, app: string | null) => ({
  name,
  parent: null,
  model: null,
  profile: '',
  active: true,
  paused: false,
  responsible: null,
  app_slug: app,
  is_template: false,
  template_of: null,
  owner: null,
  expires_at: null,
  heartbeat_enabled: false,
  heartbeat_cron: null,
  has_output_schema: false,
  tools: [],
  mcp_servers: [],
  playbook_suggestion: false,
  darfBearbeiten: true,
});
const alle = [kurz('berater', 'dach'), kurz('dach-chef', 'dach'), kurz('lager-chef', 'lager')];

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLElement | undefined;
let root: Root | undefined;

async function zeige(isAdmin: boolean): Promise<HTMLElement> {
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
        createElement(AgentDetail, { name: 'berater', alle, isAdmin, onGeloescht: () => undefined })
      )
    );
  });
  await act(async () => {
    await new Promise((res) => setTimeout(res, 0));
  });
  return container;
}

async function reiter(el: HTMLElement, r: string): Promise<void> {
  const b = [...el.querySelectorAll('button')].find((x) => x.textContent === `agenten.reiter.${r}`);
  if (!b) throw new Error(`Reiter ${r} nicht gefunden`);
  await act(async () => {
    b.click();
  });
}

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
});

const texte = (el: HTMLElement) => el.textContent ?? '';

describe('Der Editor eines App-Verwalters', () => {
  it('sperrt das Modell und bietet als Eltern-Agent nur die eigene App an', async () => {
    katalog = katalogLeer;
    const el = await zeige(false);
    const [modell, eltern] = [...el.querySelectorAll('select')];
    expect(modell!.disabled).toBe(true);
    const optionen = [...eltern!.querySelectorAll('option')].map((o) => o.value);
    expect(optionen).toContain('dach-chef');
    expect(optionen).not.toContain('lager-chef');
  });

  it('zeigt bei Werkzeugen und Wissen nur, was der Agent hat, mit Hinweis', async () => {
    katalog = katalogLeer;
    const el = await zeige(false);
    await reiter(el, 'werkzeuge');
    expect(el.querySelector('[data-testid="nur-admin-vergibt"]')).not.toBeNull();
    expect(texte(el)).toContain('knowledge_search');
    expect(texte(el)).toContain('morfira-dach-berater');
    // The approval required by the admin cannot be unchecked.
    const zeile = [...el.querySelectorAll('tr')].find((tr) =>
      tr.textContent?.includes('knowledge_search')
    )!;
    const [, freigabe] = [...zeile.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    expect(freigabe!.disabled).toBe(true);
    await reiter(el, 'wissen');
    expect(texte(el)).toContain('dach-wissen');
  });
});

describe('Der Editor des Instanz-Admins', () => {
  it('bietet den ganzen Katalog an', async () => {
    katalog = katalogVoll;
    const el = await zeige(true);
    const [modell, eltern] = [...el.querySelectorAll('select')];
    expect(modell!.disabled).toBe(false);
    expect([...eltern!.querySelectorAll('option')].map((o) => o.value)).toContain('lager-chef');
    await reiter(el, 'werkzeuge');
    expect(el.querySelector('[data-testid="nur-admin-vergibt"]')).toBeNull();
    expect(texte(el)).toContain('http_request');
    expect(texte(el)).toContain('morfira-lager-x');
  });
});
