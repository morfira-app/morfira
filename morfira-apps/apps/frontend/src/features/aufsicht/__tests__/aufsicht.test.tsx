import { describe, it, expect, vi, beforeAll, afterEach, beforeEach } from 'vitest';
import { createElement, act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * The “Aufsicht” (Oversight) page and its button (ADR 0424): The counter is in the
 * header; decisions go through the **existing** paths — an approval of an app via its
 * resume route, one assigned by name without an app via Oversight —, undone only after
 * the safety prompt; “alle der Instanz” (all of the instance) exists only for admins. Plus B6: The history names an
 * agent and in whose name it made the change.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, o?: Record<string, unknown>) => (o?.['name'] ? `${key}:${o['name']}` : key),
    i18n: { language: 'de', changeLanguage: vi.fn() },
  }),
  initReactI18next: { type: '3rdParty', init: () => undefined },
}));
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: ReactNode }) => createElement('a', null, children),
  useNavigate: () => vi.fn(),
}));
vi.mock('../../elements/task-list/Vorlagen.js', () => ({
  default: ({ appId }: { appId: number }) =>
    createElement('div', { 'data-testid': `vorlagen-${appId}` }),
}));
let bestaetigt = true;
vi.mock('../../shared/ConfirmProvider.js', () => ({ useConfirm: () => async () => bestaetigt }));

let stand: unknown;
let offen = 0;
const post = vi.fn(async (..._a: unknown[]) => ({ data: [{ ergebnis: 'wiederherstellen' }] }));
const get = vi.fn(async (pfad: string) => {
  if (pfad.startsWith('/api/apps/aufsicht/zaehler')) return { data: { offen } };
  // Connector calls (ADR 0446) — own section with its own query; empty here.
  if (pfad.startsWith('/api/apps/aufsicht/connector-aufrufe'))
    return { data: { zeilen: [], connectoren: [], operationen: [] } };
  if (pfad.startsWith('/api/apps/aufsicht')) return { data: stand };
  if (pfad.includes('/history')) return { data: historie };
  return { data: [] };
});
vi.mock('../../../lib/api-client.js', async (orig) => ({
  ...(await orig<object>()),
  api: { get: (p: string) => get(p), post: (...a: unknown[]) => post(...a) },
}));
let historie: unknown[] = [];
vi.mock('../../page-context/use-element-value.js', () => ({ useResolvedTemplate: () => '' }));

const { default: AufsichtPage } = await import('../AufsichtPage.js');
const { default: RecordHistoryElement } =
  await import('../../elements/record-history/RecordHistoryElement.js');
const { AufsichtKnopf } = await import('../AufsichtKnopf.js');
const { useAuthStore } = await import('../../../stores/auth-store.js');
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLElement | undefined;
let root: Root | undefined;

async function zeige(el: ReturnType<typeof createElement>) {
  container = document.createElement('div');
  document.body.appendChild(container);
  const r = createRoot(container);
  root = r;
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    r.render(createElement(QueryClientProvider, { client: qc }, el));
  });
  await act(async () => {
    await new Promise((res) => setTimeout(res, 0));
  });
  return container;
}

const aufgabe = (runId: number, type = 'approval') => ({
  runId,
  workflowName: 'Urlaub',
  type,
  label: `Aufgabe ${runId}`,
  message: null,
  pageSlug: null,
  waitingSince: null,
  overdue: false,
  claimedBy: null,
  canAct: true,
});

beforeEach(() => {
  bestaetigt = true;
  offen = 0;
  post.mockClear();
  get.mockClear();
  historie = [];
  useAuthStore.setState({
    token: 't',
    user: {
      userId: 7,
      username: 'erika',
      displayName: 'Erika',
      domain: 'konten',
      roles: [],
      isAdmin: false,
      isSuperAdmin: false,
    },
  } as never);
  stand = {
    wartet: {
      apps: [
        { appId: 3, slug: 'elektro', name: 'Elektro', vorlagen: [{}], aufgaben: [aufgabe(11)] },
      ],
      zugewiesen: [aufgabe(22), aufgabe(23, 'user_interaction')],
      anzahl: 4,
    },
    inMeinemNamen: [
      {
        runId: 900,
        appName: 'Elektro',
        appSlug: 'elektro',
        kind: 'mcp',
        ausfuehrend: 'mcp:copilot#6',
        verantwortlich: 'erika',
        startedAt: new Date().toISOString(),
        stopReason: null,
        werkzeug: 'apps_run_action',
        datensaetze: 2,
      },
      {
        runId: 901,
        appName: 'Elektro',
        appSlug: 'elektro',
        kind: 'assistant',
        ausfuehrend: 'erika',
        verantwortlich: 'erika',
        startedAt: new Date().toISOString(),
        stopReason: null,
        werkzeug: null,
        datensaetze: 0,
      },
    ],
  };
});

afterEach(() => {
  const r = root;
  if (r) act(() => r.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
});

function knopf(el: HTMLElement, text: string, inner?: Element): HTMLButtonElement {
  const b = [...(inner ?? el).querySelectorAll('button')].find((x) => x.textContent === text);
  if (!b) throw new Error(`Knopf ${text} fehlt`);
  return b as HTMLButtonElement;
}

describe('Kopfzeile: Aufsicht mit Zähler', () => {
  it('zeigt die Zahl der offenen Punkte, ohne offene keinen Zähler', async () => {
    offen = 3;
    let el = await zeige(createElement(AufsichtKnopf));
    expect(el.querySelector('[data-testid="aufsicht-zaehler"]')?.textContent).toBe('3');
    act(() => root!.unmount());
    root = undefined;
    offen = 0;
    el = await zeige(createElement(AufsichtKnopf));
    expect(el.querySelector('[data-testid="aufsicht-zaehler"]')).toBeNull();
  });
});

describe('Seite „Aufsicht“', () => {
  it('zeigt Vorlagen und Aufgaben je App und die namentlich zugewiesenen ohne App', async () => {
    const el = await zeige(createElement(AufsichtPage));
    expect(el.querySelector('[data-testid="vorlagen-3"]')).not.toBeNull();
    expect(el.querySelectorAll('[data-testid="aufsicht-aufgabe"]')).toHaveLength(3);
    expect(el.querySelector('[data-testid="aufsicht-zugewiesen"]')?.textContent).toContain(
      'aufsicht.nurAufSeite'
    );
  });

  it('entscheidet eine Freigabe der App über deren Fortsetzen-Route', async () => {
    const el = await zeige(createElement(AufsichtPage));
    const app = el.querySelector('[data-testid="aufsicht-app"]')!;
    await act(async () => knopf(el, 'aufsicht.freigeben', app).click());
    await act(async () =>
      (el.querySelector('[data-testid="aufsicht-entscheiden"]') as HTMLButtonElement).click()
    );
    expect(post).toHaveBeenCalledWith('/api/apps/3/workflow-runs/11/resume', {
      decision: 'approved',
    });
  });

  it('entscheidet eine namentlich zugewiesene Freigabe ohne App über die Aufsicht (S6)', async () => {
    const el = await zeige(createElement(AufsichtPage));
    const zugewiesen = el.querySelector('[data-testid="aufsicht-zugewiesen"]')!;
    await act(async () => knopf(el, 'aufsicht.ablehnen', zugewiesen).click());
    await act(async () =>
      (el.querySelector('[data-testid="aufsicht-entscheiden"]') as HTMLButtonElement).click()
    );
    expect(post).toHaveBeenCalledWith('/api/apps/aufsicht/aufgaben/22/entscheiden', {
      decision: 'rejected',
    });
  });

  it('nimmt einen Lauf erst nach der Sicherheitsabfrage zurück — und nur mit Änderungen', async () => {
    const el = await zeige(createElement(AufsichtPage));
    expect(el.querySelectorAll('[data-testid="aufsicht-ruecknahme"]')).toHaveLength(1);
    bestaetigt = false;
    await act(async () =>
      (el.querySelector('[data-testid="aufsicht-ruecknahme"]') as HTMLButtonElement).click()
    );
    expect(post).not.toHaveBeenCalled();
    bestaetigt = true;
    await act(async () =>
      (el.querySelector('[data-testid="aufsicht-ruecknahme"]') as HTMLButtonElement).click()
    );
    expect(post).toHaveBeenCalledWith('/api/apps/aufsicht/laeufe/900/ruecknahme', {});
  });

  it('ein Bau von außen zeigt, was er geändert hat; zurück zum Stand vorher nur, wenn erlaubt', async () => {
    const bau = {
      runId: 902,
      appName: 'Elektro',
      appSlug: 'elektro',
      kind: 'builder',
      ausfuehrend: 'admin',
      verantwortlich: 'admin',
      startedAt: new Date().toISOString(),
      stopReason: 'fertig',
      werkzeug: null,
      datensaetze: 0,
      checkpointVersion: 4,
      vonAussen: true,
      zusammenfassung: 'Seiten: +1 (auftraege)',
      kannZurueckspringen: false,
    };
    stand = { ...(stand as object), inMeinemNamen: [bau] };
    const ohne = await zeige(createElement(AufsichtPage));
    expect(ohne.textContent).toContain('aufsicht.art.vonAussen');
    expect(ohne.querySelector('[data-testid="aufsicht-bau-zusammenfassung"]')?.textContent).toBe(
      'Seiten: +1 (auftraege)'
    );
    expect(ohne.querySelector('[data-testid="aufsicht-zurueck"]')).toBeNull();
    act(() => root!.unmount());
    container!.remove();

    stand = { ...(stand as object), inMeinemNamen: [{ ...bau, kannZurueckspringen: true }] };
    const el = await zeige(createElement(AufsichtPage));
    bestaetigt = false;
    await act(async () =>
      (el.querySelector('[data-testid="aufsicht-zurueck"]') as HTMLButtonElement).click()
    );
    expect(post).not.toHaveBeenCalled();
    bestaetigt = true;
    await act(async () =>
      (el.querySelector('[data-testid="aufsicht-zurueck"]') as HTMLButtonElement).click()
    );
    expect(post).toHaveBeenCalledWith(
      '/api/apps/aufsicht/laeufe/902/zurueck',
      expect.objectContaining({ keepTitle: 'aufsicht.zurueckSicherung' })
    );
  });

  it('„alle der Instanz“ nur für Admins', async () => {
    let el = await zeige(createElement(AufsichtPage));
    expect(el.querySelector('[data-testid="aufsicht-alle"]')).toBeNull();
    act(() => root!.unmount());
    root = undefined;
    useAuthStore.setState({
      user: { ...useAuthStore.getState().user!, isAdmin: true },
    } as never);
    el = await zeige(createElement(AufsichtPage));
    expect(el.querySelector('[data-testid="aufsicht-alle"]')).not.toBeNull();
  });
});

describe('B6: die Historie nennt den Agenten und in wessen Namen', () => {
  it('kennzeichnet die Änderung eines Agenten mit dem Verantwortlichen, die eines Menschen nicht', async () => {
    historie = [
      {
        id: 2,
        action: 'update',
        data: null,
        changedBy: 'mcp:copilot#6',
        changedAt: new Date().toISOString(),
        verantwortlich: 'erika',
        ausfuehrend: 'mcp',
      },
      {
        id: 1,
        action: 'update',
        data: null,
        changedBy: 'jan',
        changedAt: new Date().toISOString(),
        verantwortlich: 'jan',
        ausfuehrend: 'mensch',
      },
    ];
    const el = await zeige(
      createElement(RecordHistoryElement, {
        element: { config: { collection: 'rechnungen' } },
        initialData: [{ record_key: 'R2' }],
        appId: 3,
      } as never)
    );
    const marken = el.querySelectorAll('[data-testid="history-agent"]');
    expect(marken).toHaveLength(1);
    expect(marken[0]?.textContent).toContain('recordHistory.ausfuehrend.mcp');
    expect(marken[0]?.textContent).toContain('recordHistory.imAuftrag:erika');
  });

  it('ein Stand, den eine KI geschrieben hat, trägt das Etikett „KI“ (ADR 0618)', async () => {
    const eintrag = (id: number, ki: boolean) => ({
      id,
      action: 'update',
      data: null,
      changedBy: 'erika',
      changedAt: new Date().toISOString(),
      verantwortlich: 'erika',
      ausfuehrend: ki ? 'anwender-assistent' : 'mensch',
      ki,
    });
    historie = [eintrag(2, true), eintrag(1, false)];
    const el = await zeige(
      createElement(RecordHistoryElement, {
        element: { config: { collection: 'rechnungen' } },
        initialData: [{ record_key: 'R2' }],
        appId: 3,
      } as never)
    );
    const marken = el.querySelectorAll('[data-testid="history-ki"]');
    expect(marken).toHaveLength(1);
    expect(marken[0]?.textContent).toBe('common.kiBadge');
  });
});
