import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import '../../../lib/i18n.js';
import de from '../../../locales/de.json';
import en from '../../../locales/en.json';
import type { AgentVoll, AgentenRezept } from '../agenten-api.js';

/**
 * Guided setup (ADR 0595): four steps over the routes of the workspace. The agent arises from the
 * recipe with its schedule switched off; the schedule is switched on only in the last step, by
 * the person; every run in the setup is a dry run.
 */
const T = en.agenten.einrichten;

const REZEPTE: AgentenRezept[] = [
  {
    key: 'mahnlauf',
    name: 'mahnwesen',
    profile_md: 'You handle dunning.',
    playbook_md: '1. Read.\n2. Draft.',
    output_schema: { type: 'object' },
    cron: '0 7 * * 1',
    brauchtApp: true,
  },
  {
    key: 'wochenbericht',
    name: 'wochenbericht',
    profile_md: 'You write the weekly report.',
    playbook_md: '1. Read.\n2. Write.',
    output_schema: {},
    cron: '0 16 * * 5',
    brauchtApp: true,
  },
];

const agentVon = (extra: Partial<AgentVoll> = {}): AgentVoll =>
  ({
    id: 'a-1',
    name: 'mahnwesen',
    model: 'gpt-lokal',
    app_slug: 'dach',
    heartbeat_cron: '0 7 * * 1',
    heartbeat_enabled: false,
    parameters: [],
    tools: [],
    ...extra,
  }) as unknown as AgentVoll;

const apiMock = {
  rezepte: vi.fn(),
  katalog: vi.fn(),
  anlegen: vi.fn(),
  holen: vi.fn(),
  werkzeugkasten: vi.fn(),
  aendern: vi.fn(),
};
vi.mock('../agenten-api.js', async (original) => {
  const mod = await original<typeof import('../agenten-api.js')>();
  return { ...mod, agentenApi: { ...mod.agentenApi, ...apiMock } };
});
const appsMock = vi.fn();
vi.mock('../../../lib/api-client.js', async (original) => {
  const mod = await original<typeof import('../../../lib/api-client.js')>();
  return { ...mod, api: { ...mod.api, get: (...a: unknown[]) => appsMock(...a) } };
});
const confirmMock = vi.fn();
vi.mock('../../shared/ConfirmProvider.js', () => ({ useConfirm: () => confirmMock }));
const testlaufProps: Array<Record<string, unknown>> = [];
vi.mock('../AgentTestlauf.js', () => ({
  default: (props: Record<string, unknown>) => {
    testlaufProps.push(props);
    return createElement('div', { 'data-testid': 'testlauf-stub' });
  },
}));

const { default: AgentEinrichten, freierName } = await import('../AgentEinrichten.js');
const { useAuthStore } = await import('../../../stores/auth-store.js');

let container: HTMLDivElement | null = null;
let root: Root | null = null;
const onFertig = vi.fn();

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null;
  container = null;
  for (const f of Object.values(apiMock)) f.mockReset();
  confirmMock.mockReset();
  appsMock.mockReset();
  onFertig.mockReset();
  testlaufProps.length = 0;
});

async function zeige(
  isAdmin = true,
  agent: AgentVoll = agentVon(),
  vergeben: string[] = [],
  appSlug: string | null = 'dach'
) {
  appsMock.mockResolvedValue({
    data: [
      { id: 3, slug: 'dach', name: 'Dachdeckerei', systemKey: null },
      { id: 4, slug: 'laden', name: 'Dorfladen', systemKey: null },
      // A built-in part is no place for an agent of a business (ADR 0452).
      { id: 5, slug: 'core-console', name: 'KI-Verwaltung', systemKey: 'core-verwaltung' },
      { id: 6, slug: 'wissen', name: 'Wissen', systemKey: 'wissen' },
    ],
  });
  useAuthStore.setState({ user: { username: 'anna', isAdmin } as never });
  apiMock.rezepte.mockResolvedValue(REZEPTE);
  apiMock.katalog.mockResolvedValue({ models: ['gpt-lokal'], tools: [], mcp_servers: [] });
  apiMock.anlegen.mockResolvedValue({ data: agent });
  apiMock.holen.mockResolvedValue(agent);
  apiMock.aendern.mockResolvedValue({ data: agent });
  apiMock.werkzeugkasten.mockResolvedValue({
    data: { zugang: 'z', server: 's', werkzeuge: ['a', 'b'] },
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root!.render(
      createElement(
        QueryClientProvider,
        { client },
        createElement(AgentEinrichten, {
          appSlug: appSlug ?? undefined,
          isAdmin,
          vergeben,
          onFertig,
        })
      )
    );
  });
  await vi.waitFor(() => expect(teil('rezept-mahnlauf')).not.toBeNull());
}

const teil = (id: string) => container!.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const knopf = (text: string) =>
  [...container!.querySelectorAll('button')].find((b) => b.textContent?.trim() === text)!;
const klick = async (el: HTMLElement) => {
  await act(async () => {
    el.click();
  });
};
async function setze(el: HTMLInputElement | HTMLSelectElement, wert: string) {
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement : HTMLInputElement;
  const setter = Object.getOwnPropertyDescriptor(proto.prototype, 'value')!.set!;
  await act(async () => {
    setter.call(el, wert);
    el.dispatchEvent(
      new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true })
    );
  });
}
const warteAuf = (id: string) => vi.waitFor(() => expect(teil(id)).not.toBeNull());

async function bisWerkzeuge() {
  await klick(teil('rezept-mahnlauf')!);
  await setze(container!.querySelector('select')!, 'gpt-lokal');
  await klick(knopf(T.anlegenWeiter));
  await warteAuf('einrichten-werkzeuge');
}

describe('AgentEinrichten', () => {
  it('creates the agent from the recipe — with the schedule prepared and switched off', async () => {
    await zeige();
    await klick(teil('rezept-mahnlauf')!);
    // The recipe proposes the name; the app comes from the page the workspace stands on.
    expect(container!.querySelector<HTMLInputElement>('input')!.value).toBe('mahnwesen');
    await setze(container!.querySelector('select')!, 'gpt-lokal');
    await klick(knopf(T.anlegenWeiter));
    expect(apiMock.anlegen).toHaveBeenCalledWith({
      name: 'mahnwesen',
      profile_md: 'You handle dunning.',
      playbook_md: '1. Read.\n2. Draft.',
      output_schema: { type: 'object' },
      responsible: 'anna',
      heartbeat_cron: '0 7 * * 1',
      heartbeat_enabled: false,
      app_slug: 'dach',
      model: 'gpt-lokal',
    });
    await warteAuf('einrichten-werkzeuge');
  });

  it('proposes a free name and keeps one the person typed', async () => {
    expect(freierName('mahnwesen', [])).toBe('mahnwesen');
    expect(freierName('mahnwesen', ['mahnwesen', 'mahnwesen-2'])).toBe('mahnwesen-3');
    await zeige(true, agentVon(), ['mahnwesen']);
    const feld = () => container!.querySelector<HTMLInputElement>('input')!;
    await klick(teil('rezept-mahnlauf')!);
    expect(feld().value).toBe('mahnwesen-2');
    // A proposed name follows the recipe …
    await klick(teil('rezept-wochenbericht')!);
    expect(feld().value).toBe('wochenbericht');
    // … a typed one stays.
    await setze(feld(), 'mahnungen-nord');
    await klick(teil('rezept-mahnlauf')!);
    expect(feld().value).toBe('mahnungen-nord');
  });

  it('offers the apps to choose from when the workspace stands on none', async () => {
    await zeige(true, agentVon(), [], null);
    await warteAuf('einrichten-app');
    const wahl = teil('einrichten-app') as HTMLSelectElement;
    expect([...wahl.options].map((o) => o.value)).toEqual(['', 'dach', 'laden']);
    await klick(teil('rezept-mahnlauf')!);
    // A recipe that reads an app cannot be created without one.
    expect(knopf(T.anlegenWeiter).disabled).toBe(true);
    await setze(wahl, 'laden');
    expect(knopf(T.anlegenWeiter).disabled).toBe(false);
    await klick(knopf(T.anlegenWeiter));
    expect(apiMock.anlegen.mock.calls[0]![0]).toMatchObject({ app_slug: 'laden' });
  });

  it('on a page of an app the app is fixed, and no list is fetched', async () => {
    await zeige();
    expect(teil('einrichten-app')).toBeNull();
    expect(appsMock).not.toHaveBeenCalled();
  });

  it('cannot create without a goal', async () => {
    await zeige();
    expect(knopf(T.anlegenWeiter).disabled).toBe(true);
    await klick(teil('rezept-wochenbericht')!);
    expect(knopf(T.anlegenWeiter).disabled).toBe(false);
  });

  it('connects the tools of the app and asks before releasing them', async () => {
    await zeige();
    await bisWerkzeuge();
    apiMock.werkzeugkasten.mockRejectedValueOnce(
      Object.assign(new Error('disabled'), { code: 'FEATURE_DISABLED' })
    );
    confirmMock.mockResolvedValueOnce(true);
    await klick(knopf(en.agenten.kasten.anschliessen));
    await vi.waitFor(() => expect(apiMock.werkzeugkasten).toHaveBeenCalledTimes(2));
    expect(apiMock.werkzeugkasten.mock.calls).toEqual([
      ['mahnwesen', false],
      ['mahnwesen', true],
    ]);
    await vi.waitFor(() =>
      expect(container!.textContent).toContain(T.werkzeugeFertig_other.replace('{{count}}', '2'))
    );
  });

  it('releases nothing when the person says no', async () => {
    await zeige();
    await bisWerkzeuge();
    apiMock.werkzeugkasten.mockRejectedValueOnce(
      Object.assign(new Error('disabled'), { code: 'FEATURE_DISABLED' })
    );
    confirmMock.mockResolvedValueOnce(false);
    await klick(knopf(en.agenten.kasten.anschliessen));
    await vi.waitFor(() => expect(confirmMock).toHaveBeenCalled());
    expect(apiMock.werkzeugkasten).toHaveBeenCalledTimes(1);
  });

  it('stores the schedule switched off, runs only dry, and switches on last — by the person', async () => {
    await zeige();
    await bisWerkzeuge();
    await klick(knopf(T.ohneWeiter));
    await warteAuf('einrichten-zeitplan');
    const [, nachZeitplan] = [
      ...container!.querySelectorAll<HTMLInputElement>('input[type=radio]'),
    ];
    await klick(nachZeitplan!);
    await klick(knopf(T.weiter));
    await warteAuf('einrichten-probe');
    expect(apiMock.aendern).toHaveBeenLastCalledWith('mahnwesen', {
      heartbeat_cron: '0 7 * * 1',
      heartbeat_enabled: false,
    });
    // Every run in the setup is a dry run, started with the example task of the recipe.
    expect(testlaufProps.at(-1)).toMatchObject({
      probe: 'immer',
      vorgabe: en.agenten.rezepte.mahnlauf.aufgabe,
    });
    // Until here nothing has switched the schedule on.
    expect(apiMock.aendern.mock.calls.some((c) => c[1].heartbeat_enabled === true)).toBe(false);
    await klick(knopf(T.zeitplanEinschalten));
    expect(apiMock.aendern).toHaveBeenLastCalledWith('mahnwesen', { heartbeat_enabled: true });
    // The first run comes at the next slot (Core ADR-115) — the setup says so before and after.
    expect(T.zeitplanEinschaltenFrage).toMatch(/next slot, not at once/);
    await vi.waitFor(() =>
      expect(container!.textContent).toContain(
        T.zeitplanIstAn.replace('{{zeit}}', 'Mondays at 07:00')
      )
    );
    await klick(knopf(T.fertig));
    expect(onFertig).toHaveBeenCalledWith('mahnwesen');
  });

  it('"only on request" removes the proposed schedule', async () => {
    await zeige(true, agentVon({ heartbeat_cron: null }));
    await bisWerkzeuge();
    await klick(knopf(T.ohneWeiter));
    await warteAuf('einrichten-zeitplan');
    await klick(knopf(T.weiter));
    await warteAuf('einrichten-probe');
    expect(apiMock.aendern).toHaveBeenLastCalledWith('mahnwesen', {
      heartbeat_cron: null,
      heartbeat_enabled: false,
    });
    expect(knopf(T.zeitplanEinschalten)).toBeUndefined();
  });

  it('an app manager gets no model to choose, and no run without one', async () => {
    await zeige(false, agentVon({ model: null }));
    expect(apiMock.katalog).not.toHaveBeenCalled();
    expect(container!.querySelector('select')).toBeNull();
    expect(container!.textContent).toContain(T.modellVomAdmin);
    await klick(teil('rezept-mahnlauf')!);
    await klick(knopf(T.anlegenWeiter));
    expect(apiMock.anlegen.mock.calls[0]![0]).not.toHaveProperty('model');
    await warteAuf('einrichten-werkzeuge');
    await klick(knopf(T.ohneWeiter));
    await warteAuf('einrichten-zeitplan');
    await klick(knopf(T.weiter));
    await warteAuf('einrichten-probe');
    expect(teil('testlauf-stub')).toBeNull();
    expect(container!.textContent).toContain(T.ohneModell);
  });

  it('shows what the server refuses and stays on the step', async () => {
    await zeige();
    apiMock.anlegen.mockRejectedValueOnce(new Error('Agent exists'));
    await klick(teil('rezept-mahnlauf')!);
    await klick(knopf(T.anlegenWeiter));
    await vi.waitFor(() => expect(container!.querySelector('[role="alert"]')).not.toBeNull());
    expect(teil('einrichten-ziel')).not.toBeNull();
  });

  it('every recipe and every text exists in both languages', () => {
    const schluessel = (o: object): string[] =>
      Object.entries(o).flatMap(([k, v]) =>
        typeof v === 'object' && v !== null ? schluessel(v).map((s) => `${k}.${s}`) : [k]
      );
    for (const gruppe of ['einrichten', 'rezepte', 'probe'] as const) {
      expect(schluessel(de.agenten[gruppe]).sort(), gruppe).toEqual(
        schluessel(en.agenten[gruppe]).sort()
      );
    }
    for (const key of ['mahnlauf', 'bestellvorschlag', 'wochenbericht'] as const) {
      expect(Object.keys(de.agenten.rezepte[key]).sort()).toEqual([
        'aufgabe',
        'beschreibung',
        'titel',
      ]);
    }
  });
});
