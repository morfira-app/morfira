import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ContextTree } from '@morfira/types';

/**
 * A click that has no effect says so (ADR 0641). A failed **run** reports itself over the event stream;
 * a request the server refuses before the run has none — the person pressed a button and saw nothing.
 */

vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }));
const postMock = vi.fn();
vi.mock('../../../lib/api-client.js', async (original) => {
  const mod = await original<typeof import('../../../lib/api-client.js')>();
  return { ...mod, api: { ...mod.api, post: (...a: unknown[]) => postMock(...a) } };
});

const i18n = (await import('../../../lib/i18n.js')).default;
const { ApiClientError } = await import('../../../lib/api-client.js');
const { createPageContextState } = await import('../../page-context/page-context-state.js');
const { executeElementAction, runElementServerActionDetailed } =
  await import('../element-action.js');
const { useNotificationsStore } = await import('../../notifications/notifications-store.js');
const { RunProgressToasts } = await import('../../notifications/RunProgressToasts.js');

const context = {
  sys: {},
  user: { USERNAME: 'kai' },
  app: { APP_ID: 3, APP_NAME: 'Dach' },
  page: { PAGE_ID: 9, elements: {} },
  params: {},
  flow: {},
} as unknown as ContextTree;
const failures = () => useNotificationsStore.getState().failures;
const press = () =>
  executeElementAction(
    { type: 'run_action', actionId: 7 },
    { ctx: createPageContextState(structuredClone(context)), navigate: vi.fn() }
  );

let host: HTMLDivElement | null = null;
let root: Root | null = null;

beforeAll(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  await i18n.changeLanguage('de');
});
beforeEach(() => {
  postMock.mockReset();
  useNotificationsStore.setState({ failures: [], runs: {} });
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
});

const missing = () =>
  new ApiClientError(
    {
      code: 'VALIDATION_ERROR',
      message: `The parameters do not match the action's contract: parameter "kunde" is required`,
      messageKey: 'serverErrors.seitenAktionen.paramsMismatch',
      details: {
        record: {
          issues: [
            {
              field: 'kunde',
              label: 'Kunde',
              code: 'required',
              message: 'parameter "kunde" is required',
            },
          ],
        },
      },
    },
    400
  );

describe('abgelehnt, bevor ein Lauf entsteht', () => {
  it('sagt, was fehlt — in der Sprache der Person und mit der Beschriftung des Feldes', async () => {
    postMock.mockRejectedValue(missing());
    await press();
    expect(failures()).toEqual([
      {
        title: 'Die Aktion wurde nicht ausgeführt',
        detail:
          'Für diese Aktion fehlt eine Angabe, oder eine passt nicht. Kunde: Pflichtfeld ohne Wert.',
      },
    ]);
  });

  it('nennt ein fehlendes Recht', async () => {
    postMock.mockRejectedValue(
      new ApiClientError({ code: 'FORBIDDEN', message: 'Forbidden' }, 403)
    );
    await press();
    expect(failures()[0]).toMatchObject({
      title: 'Die Aktion wurde nicht ausgeführt',
      detail: 'Dafür fehlt die Berechtigung.',
    });
  });

  it('stapelt dieselbe Meldung nicht, wenn noch einmal gedrückt wird', async () => {
    postMock.mockRejectedValue(missing());
    await press();
    await press();
    expect(failures()).toHaveLength(1);
  });

  it('schweigt, wo das Element den Fehler selbst zeigt — und bei abgelaufener Anmeldung', async () => {
    postMock.mockRejectedValue(missing());
    const ctx = createPageContextState(structuredClone(context));
    const outcome = await runElementServerActionDetailed(7, {
      ctx,
      navigate: vi.fn(),
      showsFailure: true,
    });
    expect(outcome).toMatchObject({ ok: false, error: expect.stringContaining('Kunde') });
    postMock.mockRejectedValue(new ApiClientError({ code: 'UNAUTHORIZED', message: 'x' }, 401));
    await press();
    expect(failures()).toEqual([]);
  });
});

describe('keine Antwort', () => {
  it.each([
    ['Netz weg', new TypeError('Failed to fetch')],
    ['Serverfehler', new ApiClientError({ code: 'INTERNAL_ERROR', message: 'x' }, 500)],
    ['Vorbau ohne Dienst', new ApiClientError({ code: 'HTTP_ERROR', message: 'HTTP 502' }, 502)],
  ])('%s: behauptet nicht, dass nichts passiert ist', async (_name, err) => {
    postMock.mockRejectedValue(err);
    await press();
    expect(failures()).toHaveLength(1);
    expect(failures()[0]!.title).toBe('Unklar, ob die Aktion gelaufen ist');
    expect(failures()[0]!.detail).toContain('Bitte erst das Ergebnis prüfen');
    expect(failures()[0]!.detail).not.toMatch(/fetch|HTTP/);
  });
});

describe('ein gescheiterter Lauf', () => {
  it('meldet sich über den Ereignisstrom — hier kommt keine zweite Meldung dazu', async () => {
    postMock.mockResolvedValue({
      data: { runId: 5, status: 'error', error: 'x', events: [] },
    });
    await press();
    expect(failures()).toEqual([]);
  });
});

describe('die Anzeige', () => {
  it('bleibt stehen, bis sie geschlossen wird, und hält den Platz unter der Seite frei', async () => {
    postMock.mockRejectedValue(missing());
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      height: 60,
    } as DOMRect);
    const belegt = vi.fn();
    act(() => root!.render(<RunProgressToasts onBelegt={belegt} />));
    expect(host.textContent).toBe('');
    await act(() => press());

    const meldung = host.querySelector('[role="alert"]')!;
    expect(meldung.textContent).toContain('Die Aktion wurde nicht ausgeführt');
    expect(meldung.textContent).toContain('Kunde: Pflichtfeld ohne Wert.');
    expect(belegt).toHaveBeenLastCalledWith(76);
    act(() => meldung.querySelector('button')!.click());
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(belegt).toHaveBeenLastCalledWith(0);
    vi.restoreAllMocks();
  });

  it('gehört der angemeldeten Person — nach dem Abmelden ist sie weg', () => {
    useNotificationsStore.getState().reportFailure({ title: 'x' });
    useNotificationsStore.getState().stop();
    expect(failures()).toEqual([]);
  });
});
