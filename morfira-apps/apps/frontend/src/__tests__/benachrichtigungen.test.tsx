import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { createElement, act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createRootRoute,
  createRoute,
  createRouter,
  createMemoryHistory,
  RouterProvider,
  Outlet,
} from '@tanstack/react-router';
import { APPS_ALARMARTEN, CORE_EREIGNISSE } from '@morfira/zod-schemas';

/**
 * **Whole instance › Notifications** (ADR 0465): a mixed entry — recipients & alarms and
 * “Wer bekommt was?” (who gets what?) of the apps next to the channels and event rules of the Core.
 *
 * The promises:
 * - The tabs stand in the order of the outline; above the bundle pages stands their sentence (“abgekündigt” = deprecated).
 * - **“Wer bekommt was?” shows every source** — every alarm type of the apps, every event of the Core (and an
 *   unknown one as “ohne Zuordnung” = unassigned), the channels (`smtp` as deprecated) and rules in the Core, the
 *   alarm workflows; without a Core a calm sentence instead of a gap.
 * - The recipient list: two addresses with their test status; adding and saving sends the list,
 *   a test mail to one address sends exactly that one.
 * - Old addresses arrive: the removed entry `ai-notifications` (with and without a tab, “Kontakte” (contacts)
 *   to “Empfänger & Alarme”) and `/core-console/contacts`.
 */

let antworten: Record<string, unknown> = {};
const gesendet: Array<[string, string, unknown]> = [];
vi.mock('../lib/api-client.js', () => ({
  ApiClientError: class extends Error {},
  api: {
    get: vi.fn(async (pfad: string) => {
      const a = antworten[pfad];
      if (a === undefined) throw new Error(`unerwartet: ${pfad}`);
      return a;
    }),
    put: vi.fn(async (pfad: string, body: unknown) => {
      gesendet.push(['PUT', pfad, body]);
      return { data: {} };
    }),
    post: vi.fn(async (pfad: string, body: unknown) => {
      gesendet.push(['POST', pfad, body]);
      return { data: { ok: true, results: [] } };
    }),
  },
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, o?: Record<string, unknown>) =>
      o?.['count'] !== undefined ? `${key}:${String(o['count'])}` : key,
    i18n: { language: 'de' },
  }),
  initReactI18next: { type: '3rdParty', init: () => {} },
}));
vi.mock('../features/page-viewer/PageRenderer.js', () => ({
  PageRenderer: (props: Record<string, unknown>) =>
    createElement('p', { 'data-testid': 'inhalt' }, `seite:${String(props['pageSlug'])}`),
}));
vi.mock('../features/shared/use-bestandteil.js', () => ({ useBestandteil: () => null }));

const { default: AdminBenachrichtigungenPage } =
  await import('../features/admin/AdminBenachrichtigungenPage.js');
const { entfallenerEintragAdresse, coreConsoleZiel } =
  await import('../features/verwaltung/weiterleitungen.js');
const { reiterAlias } = await import('../features/verwaltung/reiter-aliasse.js');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const BESTANDTEIL_DA = {
  data: [
    {
      schluessel: 'core-verwaltung',
      app: { id: 186, slug: 'core-console', name: 'KI-Verwaltung', isActive: true },
      abgleich: null,
    },
  ],
};
const NAV = {
  data: [
    ['channels', 'Kanäle im Core'],
    ['event-rules', 'Event-Regeln'],
  ].map(([slug, title]) => ({ slug, meta: { title } })),
};
const EINSTELLUNGEN = {
  data: {
    alerts: {
      alertEmails: ['betrieb@firma.de', 'chef@firma.de'],
      betreiber: 'admin',
      diskAlertPercent: 85,
      backupAlertHours: 50,
      smtpConfigured: true,
      alertTests: [{ email: 'betrieb@firma.de', at: '2026-11-15T08:00:00Z' }],
    },
  },
};
function uebersicht(core: Record<string, unknown>) {
  return {
    data: {
      empfaenger: {
        adressen: ['betrieb@firma.de', 'chef@firma.de'],
        tests: [],
        smtpConfigured: true,
      },
      instanzAdmins: ['admin', 'erika'],
      appsAlarme: [...APPS_ALARMARTEN],
      coreEreignisse: [
        ...CORE_EREIGNISSE.map((event) => ({
          event,
          behandlung:
            event === 'approval.requested'
              ? 'meldung'
              : event === 'run.failed'
                ? 'alarm'
                : 'protokoll',
          nurBeiFehler: false,
          anzahl30: event === 'run.failed' ? 3 : 0,
          zuletzt: event === 'run.failed' ? '2026-11-15T10:00:00Z' : null,
        })),
        {
          event: 'zukunft.neu',
          behandlung: null,
          nurBeiFehler: false,
          anzahl30: 1,
          zuletzt: '2026-11-15T10:00:00Z',
        },
      ],
      ohneZuordnung: ['zukunft.neu'],
      core,
      workflows: [{ id: 7, name: 'Alarm an Teams', pattern: 'ops:*', active: true }],
      abholung: {
        kind: 'ok',
        connection: 'env',
        at: '2026-11-15T10:01:00Z',
        imported: 2,
        zugestellt: 1,
      },
    },
  };
}
const CORE_OK = {
  kind: 'ok',
  connection: 'env',
  events: [...CORE_EREIGNISSE],
  channels: [
    { name: 'alt-mail', plugin: 'smtp', events: ['*'], active: true },
    { name: 'teams', plugin: 'webhook', events: ['run.failed'], active: false },
  ],
  rules: [{ event: 'run.failed', action: 'create_task', active: true }],
};

let container: HTMLDivElement | undefined;
let root: Root | undefined;
beforeEach(() => {
  gesendet.length = 0;
  antworten = {
    '/api/admin/bestandteile': BESTANDTEIL_DA,
    '/api/apps/186/nav': NAV,
    '/api/admin/operations': EINSTELLUNGEN,
    '/api/admin/operations/notifications': uebersicht(CORE_OK),
  };
});
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
});

async function warten() {
  for (let i = 0; i < 10; i++) {
    await act(async () => {
      await new Promise((res) => setTimeout(res, 5));
    });
  }
}

async function zeige(adresse: string) {
  const rootRoute = createRootRoute({ component: Outlet });
  const router = createRouter({
    routeTree: rootRoute.addChildren([
      createRoute({
        getParentRoute: () => rootRoute,
        path: '/admin-global/notifications',
        component: AdminBenachrichtigungenPage,
      }),
      createRoute({
        getParentRoute: () => rootRoute,
        path: '/admin-global/workflows/$workflowId',
        component: () => null,
      }),
    ]),
    history: createMemoryHistory({ initialEntries: [adresse] }),
  });
  const el = document.createElement('div');
  document.body.appendChild(el);
  container = el;
  const r = createRoot(el);
  root = r;
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    r.render(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(RouterProvider, { router: router as never })
      ) as ReactElement
    );
  });
  await warten();
  return router;
}

const $ = (sel: string) => container!.querySelector(sel);
const $$ = (sel: string) => [...container!.querySelectorAll(sel)];
const reiter = () =>
  $$('[role="tab"]').map((t) => t.getAttribute('data-testid')!.replace('admin-tab-', ''));

describe('Benachrichtigungen: ein gemischter Eintrag (ADR 0465)', () => {
  it('Reiter in der Reihenfolge der Gliederung; über den Kanälen steht, dass Mail abgekündigt ist', async () => {
    await zeige('/admin-global/notifications?tab=channels');
    expect(reiter()).toEqual(['empfaenger', 'wer-bekommt-was', 'channels', 'event-rules']);
    expect($('[data-testid="benachrichtigungen-satz"]')?.textContent).toBe(
      'benachrichtigungen.satz.channels'
    );
    expect($('[data-testid="inhalt"]')?.textContent).toBe('seite:channels');
  });

  it('„Wer bekommt was?“ zeigt jede Quelle', async () => {
    await zeige('/admin-global/notifications?tab=wer-bekommt-was');
    expect($$('[data-testid="wer-apps-zeile"]')).toHaveLength(APPS_ALARMARTEN.length);
    const core = $$('[data-testid="wer-core-zeile"]').map((z) => z.textContent ?? '');
    expect(core).toHaveLength(CORE_EREIGNISSE.length + 1);
    for (const e of CORE_EREIGNISSE)
      expect(
        core.some((z) => z.includes(e)),
        e
      ).toBe(true);
    expect(core.at(-1)).toContain('benachrichtigungen.wer.ohneZuordnung');
    // Approval → bell to the admins, alarm → to every address.
    const genehmigung = core.find((z) => z.includes('approval.requested'))!;
    expect(genehmigung).toContain('benachrichtigungen.weg.meldung');
    expect(genehmigung).toContain('benachrichtigungen.wer.glocke');
    expect(core.find((z) => z.includes('run.failed'))).toContain('betrieb@firma.de, chef@firma.de');
    const kanaele = $$('[data-testid="wer-kanal-zeile"]').map((z) => z.textContent ?? '');
    expect(kanaele).toHaveLength(2);
    expect(kanaele[0]).toContain('benachrichtigungen.wer.abgekuendigt');
    expect(kanaele[1]).toContain('benachrichtigungen.wer.inaktiv');
    expect($$('[data-testid="wer-regel-zeile"]')).toHaveLength(1);
    expect($$('[data-testid="wer-workflow-zeile"]').map((z) => z.textContent)).toEqual([
      'ops:*Alarm an Teamsbenachrichtigungen.wer.workflowAktiv',
    ]);
    expect($('[data-testid="wer-abholung"]')?.textContent).toBe(
      'benachrichtigungen.wer.abholungOk'
    );
  });

  it('ohne Core: die Kanäle sagen es in einem Satz, die Alarme der Apps bleiben', async () => {
    antworten['/api/admin/operations/notifications'] = uebersicht({
      kind: 'no-core',
      events: [],
      channels: [],
      rules: [],
    });
    await zeige('/admin-global/notifications?tab=wer-bekommt-was');
    expect($('[data-testid="wer-kanaele"]')?.textContent).toContain(
      'benachrichtigungen.wer.ohneCore'
    );
    expect($$('[data-testid="wer-apps-zeile"]')).toHaveLength(APPS_ALARMARTEN.length);
  });

  it('Empfänger: zwei Adressen mit Teststand; hinzufügen, speichern, Test an eine Adresse', async () => {
    await zeige('/admin-global/notifications');
    const zeilen = $$('[data-testid="alarm-empfaenger-zeile"]').map((z) => z.textContent ?? '');
    expect(zeilen).toHaveLength(2);
    expect(zeilen[0]).toContain('benachrichtigungen.empfaenger.getestet');
    expect(zeilen[1]).toContain('benachrichtigungen.empfaenger.ungetestet');

    // Test to exactly one address.
    const testKnopf = [
      ...$$('[data-testid="alarm-empfaenger-zeile"]')[1]!.querySelectorAll('button'),
    ][0] as HTMLButtonElement;
    await act(async () => testKnopf.click());
    await warten();
    expect(gesendet).toContainEqual([
      'POST',
      '/api/admin/operations/test-mail',
      { email: 'chef@firma.de' },
    ]);

    const feld = $('[data-testid="alarm-empfaenger-neu"]') as HTMLInputElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(feld, 'nacht@firma.de');
      feld.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      feld.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect($$('[data-testid="alarm-empfaenger-zeile"]')).toHaveLength(3);
    await act(async () =>
      ($('[data-testid="alarm-empfaenger-speichern"]') as HTMLButtonElement).click()
    );
    await warten();
    expect(
      gesendet.find(([, p]) => p === '/api/admin/operations/alert-settings')?.[2]
    ).toMatchObject({
      alertEmails: ['betrieb@firma.de', 'chef@firma.de', 'nacht@firma.de'],
      betreiber: 'admin',
    });
  });
});

describe('Alte Adressen kommen an (ADR 0465)', () => {
  it('der entfallene Eintrag ai-notifications leitet mit Reiter an den neuen Ort', () => {
    expect(entfallenerEintragAdresse('ai-notifications', '')).toBe('/admin-global/notifications');
    expect(entfallenerEintragAdresse('ai-notifications', '?tab=channels')).toBe(
      '/admin-global/notifications?tab=channels'
    );
    expect(entfallenerEintragAdresse('ai-notifications', '?tab=event-rules&x=1')).toBe(
      '/admin-global/notifications?tab=event-rules&x=1'
    );
    expect(entfallenerEintragAdresse('ai-notifications', '?tab=contacts')).toBe(
      '/admin-global/notifications?tab=empfaenger'
    );
  });

  it('/core-console/contacts und notifications?tab=contacts führen zu „Empfänger & Alarme“', () => {
    expect(coreConsoleZiel('contacts', '')).toBe('/admin-global/notifications?tab=empfaenger');
    expect(coreConsoleZiel('channels', '')).toBe('/admin-global/notifications?tab=channels');
    expect(reiterAlias('notifications', 'contacts')).toEqual({
      eintrag: 'notifications',
      tab: 'empfaenger',
    });
    // A Core page that is looked for in the wrong entry follows its location.
    expect(reiterAlias('ai-operations', 'channels')).toEqual({
      eintrag: 'notifications',
      tab: 'channels',
    });
  });
});
