import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { workflowPollTriggerSchema } from '@morfira/zod-schemas';

/**
 * UI of the query trigger (ADR 0445): the sentence on “at least once” delivery is there, only
 * read operations are offered, the marker parameter gets no field of its own, and the form yields a
 * declaration that the server schema accepts — there and back. The state names the error, the
 * text of the remote system and the two buttons; “Stand zurücksetzen” (reset state) asks first.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, o?: Record<string, unknown>) =>
      o && 'param' in o ? `${key}:${o['param']}` : key,
    i18n: { language: 'de' },
  }),
}));
const getMock = vi.fn();
const postMock = vi.fn().mockResolvedValue({ data: { ergebnis: 'ok', neu: 2 } });
vi.mock('../lib/api-client.js', () => ({
  api: { get: getMock, post: postMock },
  ApiClientError: class ApiClientError extends Error {},
}));
const confirmMock = vi.fn().mockResolvedValue(true);
vi.mock('../features/shared/ConfirmProvider.js', () => ({ useConfirm: () => confirmMock }));

const { default: AbfrageAusloeser } =
  await import('../features/admin/workflow-abfrage/AbfrageAusloeser.js');
const { default: AbfrageZustand } =
  await import('../features/admin/workflow-abfrage/AbfrageZustand.js');
const { abfrageFormularAus, abfrageKonfigAus, abfrageSchemaFehler, leeresAbfrageFormular } =
  await import('../features/admin/workflow-abfrage/abfrage-form.js');

const CONNECTOR = {
  id: 4,
  name: 'jira',
  is_global: false,
  is_active: true,
  config: {
    operations: [
      {
        key: 'suche',
        label: 'Suche',
        effect: 'read',
        method: 'GET',
        path: '/search',
        params: [
          { key: 'seit', in: 'query', type: 'datetime' },
          { key: 'projekt', label: 'Projekt', in: 'query', type: 'text', required: true },
        ],
        resultPath: 'issues',
      },
      {
        key: 'anlegen',
        label: 'Anlegen',
        effect: 'write',
        method: 'POST',
        path: '/issue',
        params: [],
      },
    ],
  },
};

let container: HTMLDivElement;
let root: Root;
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.clearAllMocks();
});

async function render(el: ReturnType<typeof createElement>) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root.render(createElement(QueryClientProvider, { client: qc }, el));
  });
  await act(async () => new Promise<void>((r) => setTimeout(r, 0)));
  return container;
}

describe('Abfrage-Trigger: Formular', () => {
  it('nennt „mindestens einmal“, bietet nur lesende Operationen, den Marken-Parameter ohne eigenes Feld', async () => {
    getMock.mockResolvedValue({ data: [CONNECTOR] });
    function Huelle() {
      const [v, setV] = useState({
        ...leeresAbfrageFormular(),
        appId: '7',
        httpConnectorId: '4',
        operation: 'suche',
        param: 'seit',
      });
      return createElement(AbfrageAusloeser, {
        value: v,
        apps: [{ id: 7, name: 'Service' } as never],
        onChange: (p) => setV((a) => ({ ...a, ...p })),
      });
    }
    const c = await render(createElement(Huelle));
    expect(c.textContent).toContain('workflows.poll.atLeastOnce');
    const ops = [...c.querySelectorAll('option')].map((o) => o.value);
    expect(ops).toContain('suche');
    expect(ops).not.toContain('anlegen');
    // `seit` is set by the trigger — no input field, but the hint.
    expect(c.querySelector('#abfrage-seit')).toBeNull();
    expect(c.querySelector('#abfrage-projekt')).not.toBeNull();
    expect(c.textContent).toContain('workflows.poll.markerParamNote:seit');
  });

  it('übernimmt beim Wählen der Operation ihre Empfehlung für den Abruf (pollHint, ADR 0447 K7)', async () => {
    const mitHint = {
      ...CONNECTOR,
      config: {
        operations: [
          {
            ...CONNECTOR.config.operations[0],
            key: 'geaendert',
            label: 'Geändert seit',
            pollHint: {
              kind: 'timestamp',
              field: 'fields.updated',
              param: 'seit',
              idField: 'key',
              overlapSeconds: 600,
            },
          },
        ],
      },
    };
    getMock.mockResolvedValue({ data: [mitHint] });
    let stand: Record<string, unknown> = {};
    function Huelle() {
      const [v, setV] = useState({ ...leeresAbfrageFormular(), appId: '7', httpConnectorId: '4' });
      stand = v;
      return createElement(AbfrageAusloeser, {
        value: v,
        apps: [{ id: 7, name: 'Service' } as never],
        onChange: (p) => setV((a) => ({ ...a, ...p })),
      });
    }
    const c = await render(createElement(Huelle));
    const wahl = [...c.querySelectorAll('select')].find((s) =>
      [...s.options].some((o) => o.value === 'geaendert')
    )!;
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(
      wahl,
      'geaendert'
    );
    await act(async () => {
      wahl.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(stand).toMatchObject({
      operation: 'geaendert',
      kind: 'timestamp',
      field: 'fields.updated',
      param: 'seit',
      idField: 'key',
      overlapSeconds: '600',
    });
  });

  it('Formular → Deklaration → Formular: das Schema nimmt sie an, der Marken-Parameter steht nie unter params', () => {
    const f = {
      ...leeresAbfrageFormular(),
      appId: '7',
      httpConnectorId: '4',
      operation: 'suche',
      params: { projekt: 'ABC', seit: 'darf nicht mit' },
      field: 'fields.updated',
      param: 'seit',
      idField: 'key',
      firstRun: 'all' as const,
      delivery: 'batch' as const,
    };
    const k = abfrageKonfigAus(f);
    expect(abfrageSchemaFehler(k)).toBeNull();
    const parsed = workflowPollTriggerSchema.parse(k);
    expect(parsed.params).toEqual({ projekt: 'ABC' });
    expect(parsed.state).toMatchObject({ kind: 'timestamp', param: 'seit', overlapSeconds: 120 });
    expect(abfrageFormularAus(parsed)).toMatchObject({
      appId: '7',
      operation: 'suche',
      delivery: 'batch',
      firstRun: 'all',
      field: 'fields.updated',
    });
  });

  it('ein Takt unter einer Minute wird nicht angenommen', () => {
    const k = abfrageKonfigAus({
      ...leeresAbfrageFormular(),
      httpConnectorId: '4',
      operation: 'suche',
      kind: 'seen_ids',
      idField: 'id',
      intervalSeconds: '30',
    });
    expect(abfrageSchemaFehler(k)).toMatch(/intervalSeconds/);
  });
});

describe('Abfrage-Trigger: Zustand', () => {
  it('zeigt Fehler samt Text der Gegenstelle, Störung, und fragt vor dem Zurücksetzen', async () => {
    getMock.mockResolvedValue({
      data: {
        stand: {
          einrichtung: null,
          marke: '2026-11-12T10:00:00.000Z',
          folge: null,
          folgeArt: null,
          gesehen: [{ k: 'a' }],
          letzterAbruf: '2026-11-12T10:05:00.000Z',
          naechsterAbruf: '2026-11-12T10:10:00.000Z',
          letzterErfolg: '2026-11-12T10:00:00.000Z',
          fehlerArt: 'anmeldung',
          fehler: 'connector_call jira/suche: the service answered HTTP 401',
          fehlerGegenstelle: 'Token expired',
          fehlerInFolge: 1,
          zugestellt: 12,
          abrufe: 30,
          sperre: null,
          gesperrtBis: null,
        },
        abrufe: [],
        angelegt: 0,
      },
    });
    const c = await render(
      createElement(AbfrageZustand, { workflowId: 9, isActive: true, maxItems: '100' })
    );
    expect(c.textContent).toContain('workflows.poll.fail.anmeldung');
    expect(c.textContent).toContain('Token expired');
    expect(c.textContent).toContain('workflows.poll.status.disturbance');
    const knopf = [...c.querySelectorAll('button')].find(
      (b) => b.textContent === 'workflows.poll.status.reset'
    )!;
    await act(async () => knopf.click());
    await act(async () => new Promise<void>((r) => setTimeout(r, 0)));
    expect(confirmMock).toHaveBeenCalledWith(
      expect.objectContaining({ text: 'workflows.poll.status.resetTextFromNow' })
    );
    expect(postMock).toHaveBeenCalledWith('/api/admin/workflows/9/abfrage/zuruecksetzen', {
      firstRun: 'from_now',
    });
  });

  const STAND = {
    einrichtung: null,
    marke: null,
    folge: 'https://g.example/v1.0/me/messages/delta?$deltatoken=x',
    folgeArt: 'delta',
    gesehen: [],
    letzterAbruf: null,
    naechsterAbruf: null,
    letzterErfolg: null,
    fehlerArt: null,
    fehler: null,
    fehlerGegenstelle: null,
    fehlerInFolge: 0,
    zugestellt: 0,
    abrufe: 0,
    sperre: null,
    gesperrtBis: null,
  };
  const knopf = (c: HTMLElement, text: string) =>
    [...c.querySelectorAll('button')].find((b) => b.textContent === text)!;
  const warten = () => act(async () => new Promise<void>((r) => setTimeout(r, 0)));

  it('„Jetzt abrufen“ während einer verlangten Pause fragt ausdrücklich nach (K-a)', async () => {
    confirmMock.mockClear();
    postMock.mockClear();
    const bis = new Date(Date.now() + 3_600_000).toISOString();
    getMock.mockResolvedValue({
      data: { stand: { ...STAND, pauseBis: bis }, abrufe: [], angelegt: 0 },
    });
    const c = await render(
      createElement(AbfrageZustand, { workflowId: 9, isActive: true, maxItems: '100' })
    );
    confirmMock.mockResolvedValueOnce(false);
    await act(async () => knopf(c, 'workflows.poll.status.pollNow').click());
    await warten();
    expect(confirmMock).toHaveBeenCalledWith(
      expect.objectContaining({ text: 'workflows.poll.status.pauseConfirmText' })
    );
    expect(postMock).not.toHaveBeenCalled();
    await act(async () => knopf(c, 'workflows.poll.status.pollNow').click());
    await warten();
    expect(postMock).toHaveBeenCalledWith('/api/admin/workflows/9/abfrage/jetzt', {
      trotzPause: true,
    });
  });

  it('Folgeadresse scheitert wiederholt: Zurücksetzen wird beim Fehler angeboten (K-c)', async () => {
    getMock.mockResolvedValue({
      data: {
        stand: { ...STAND, fehlerArt: 'gegenstelle', fehler: 'HTTP 410', fehlerInFolge: 5 },
        abrufe: [],
        angelegt: 0,
      },
    });
    const c = await render(
      createElement(AbfrageZustand, { workflowId: 9, isActive: true, maxItems: '100' })
    );
    expect(c.textContent).toContain('workflows.poll.status.folgeHaengt');
    expect(
      [...c.querySelectorAll('button')].filter(
        (b) => b.textContent === 'workflows.poll.status.reset'
      )
    ).toHaveLength(2);
  });

  it('zweimal abgebrochene Läufe: erneut zustellen oder verwerfen, je mit Rückfrage (N5)', async () => {
    confirmMock.mockClear();
    postMock.mockClear();
    confirmMock.mockResolvedValue(true);
    postMock.mockResolvedValue({ data: { runId: 77 } });
    getMock.mockResolvedValue({
      data: {
        stand: STAND,
        abrufe: [],
        angelegt: 0,
        abgebrochen: [{ runId: 41, versuch: 2, beendet: '2026-11-12T10:00:00.000Z' }],
      },
    });
    const c = await render(
      createElement(AbfrageZustand, { workflowId: 9, isActive: true, maxItems: '100' })
    );
    expect(c.textContent).toContain('workflows.poll.status.abgebrochenTitle');
    await act(async () => knopf(c, 'workflows.poll.status.redeliver').click());
    await warten();
    expect(confirmMock).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'workflows.poll.status.redeliverTitle' })
    );
    expect(postMock).toHaveBeenCalledWith('/api/admin/workflows/9/abfrage/laeufe/41/erneut', {});
    await act(async () => knopf(c, 'workflows.poll.status.drop').click());
    await warten();
    expect(postMock).toHaveBeenCalledWith('/api/admin/workflows/9/abfrage/laeufe/41/verwerfen', {});
    postMock.mockResolvedValue({ data: { ergebnis: 'ok', neu: 2 } });
  });

  it('ausgeschaltet: „jetzt abrufen“ geht nicht', async () => {
    getMock.mockResolvedValue({ data: { stand: null, abrufe: [], angelegt: 0 } });
    const c = await render(
      createElement(AbfrageZustand, { workflowId: 9, isActive: false, maxItems: '100' })
    );
    const knopf = [...c.querySelectorAll('button')].find(
      (b) => b.textContent === 'workflows.poll.status.pollNow'
    )!;
    expect(knopf.disabled).toBe(true);
    expect(c.textContent).toContain('workflows.poll.status.inactive');
  });
});
