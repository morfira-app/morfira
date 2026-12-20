import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { httpConnectorConfigSchema } from '@morfira/zod-schemas';

/**
 * UI of ADR 0439/0440: the step form arises from the operation's parameters
 * (connector → operation → one field per parameter, fixed ones not), and the operations editor in the
 * connector form saves a descriptor that the server schema accepts.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));
const getMock = vi.fn();
const postMock = vi.fn().mockResolvedValue({ data: { id: 1 } });
const putMock = vi.fn().mockResolvedValue({ data: { id: 1 } });
vi.mock('../lib/api-client.js', () => ({
  api: { get: getMock, post: postMock, put: putMock },
  ApiClientError: class ApiClientError extends Error {},
}));

const { default: ConnectorCallForm } = await import('../features/admin/ConnectorCallForm.js');
const { HttpConnectorFormModal } = await import('../features/admin/HttpConnectorFormModal.js');

const OPERATION = {
  key: 'vorgang_lesen',
  label: 'Vorgang lesen',
  effect: 'read',
  method: 'GET',
  path: '/issue/{schluessel}',
  params: [
    { key: 'schluessel', label: 'Vorgang', in: 'path', type: 'text', required: true },
    { key: 'felder', in: 'query', type: 'text', default: 'summary', fixed: true },
    { key: 'erweitern', label: 'Erweitern', in: 'query', type: 'text' },
  ],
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
  return container;
}

function setze(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) {
  const proto =
    el instanceof HTMLSelectElement
      ? HTMLSelectElement.prototype
      : el instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
  el.dispatchEvent(
    new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true })
  );
}

/** Let open queries and mutations run to completion. */
const warte = () => act(async () => new Promise<void>((r) => setTimeout(r, 0)));

const feld = (c: HTMLElement, label: string) => {
  const l = [...c.querySelectorAll('label')].find((x) => x.textContent === label);
  expect(l, `Beschriftung ${label}`).toBeDefined();
  return l!.parentElement!.querySelector('input, select, textarea') as HTMLInputElement &
    HTMLSelectElement;
};

describe('Schritt-Formular connector_call', () => {
  it('Connector → Operation → je Parameter ein Feld; feste Parameter erscheinen nicht', async () => {
    getMock.mockResolvedValue({
      data: [
        { id: 3, name: 'jira', is_active: true, config: { baseUrl: 'x', operations: [OPERATION] } },
        { id: 4, name: 'ohne', is_active: true, config: { baseUrl: 'y' } },
      ],
    });
    const werte: Array<Record<string, unknown>> = [];
    function Huelle() {
      const [v, setV] = useState({
        httpConnectorId: '',
        operation: '',
        operationParams: {} as Record<string, string>,
        resultKey: '',
      });
      return createElement(ConnectorCallForm, {
        appId: 7,
        value: v,
        onChange: (p) => {
          werte.push(p);
          setV((alt) => ({ ...alt, ...p }));
        },
      });
    }
    const c = await render(createElement(Huelle));
    await warte();
    expect(getMock).toHaveBeenCalledWith('/api/admin/apps/7/http-connectors');
    const connector = feld(c, 'actions.step.connectorCall.connector');
    // A connector without operations is not offered.
    expect([...connector.options].map((o) => o.value)).toEqual(['', '3']);
    await act(async () => setze(connector, '3'));
    await act(async () => setze(feld(c, 'actions.step.connectorCall.operation'), 'vorgang_lesen'));
    expect(c.textContent).toContain('GET /issue/{schluessel}');
    expect(feld(c, 'Vorgang *')).toBeDefined();
    expect(feld(c, 'Erweitern')).toBeDefined();
    expect(c.textContent).not.toContain('felder');
    await act(async () => setze(feld(c, 'Vorgang *'), '${vars.key}'));
    expect(werte.at(-1)).toEqual({ operationParams: { schluessel: '${vars.key}' } });
  });
});

describe('Operations-Editor im Connector-Formular', () => {
  it('legt eine Operation an und speichert sie im Deskriptor', async () => {
    const c = await render(
      createElement(HttpConnectorFormModal, { onSaved: vi.fn(), onClose: vi.fn() })
    );
    await act(async () => {
      setze(feld(c, 'httpConnectors.nameLabel'), 'Jira');
      setze(feld(c, 'httpConnectors.baseUrlLabel'), 'https://jira.example');
    });
    const knopf = (text: string) =>
      [...c.querySelectorAll('button')].find((b) => b.textContent === text)!;
    await act(async () => knopf('connectorOps.add').click());
    await act(async () => {
      setze(feld(c, 'connectorOps.key'), 'vorgang_lesen');
      setze(feld(c, 'connectorOps.label'), 'Vorgang lesen');
      setze(feld(c, 'connectorOps.path'), '/issue/{schluessel}');
    });
    await act(async () => knopf('connectorOps.addParam').click());
    await act(async () => {
      setze(
        c.querySelector('[aria-label="connectorOps.param.key"]') as HTMLInputElement,
        'schluessel'
      );
      setze(c.querySelector('[aria-label="connectorOps.param.in"]') as HTMLSelectElement, 'path');
    });
    // Not required yet: the schema rejects it, the editor names the field.
    await act(async () => knopf('connectorOps.apply').click());
    expect(c.textContent).toContain('connectorOps.invalid');
    // A translated sentence at the field, not just the field path in the tooltip (acceptance M4).
    expect(c.textContent).toContain('connectorOps.issue.pathParamRequired');
    expect(c.querySelector('code[title]')).toBeNull();
    const pflicht = [...c.querySelectorAll('label')]
      .find((l) => l.textContent === 'connectorOps.param.required')!
      .querySelector('input') as HTMLInputElement;
    await act(async () => pflicht.click());
    await act(async () => knopf('connectorOps.apply').click());
    expect(c.textContent).not.toContain('connectorOps.invalid');
    // Without a saved connector no test run, but the hint.
    await act(async () => knopf('common.save').click());
    expect(postMock).toHaveBeenCalledTimes(1);
    const body = postMock.mock.calls[0]![1] as { config: unknown };
    const config = httpConnectorConfigSchema.parse(body.config);
    expect(config.operations?.[0]).toMatchObject({
      key: 'vorgang_lesen',
      path: '/issue/{schluessel}',
      params: [{ key: 'schluessel', in: 'path', required: true, type: 'text' }],
    });
  });

  it('beim Bearbeiten: Probelauf schickt die Operation des Editors an den gespeicherten Connector', async () => {
    postMock.mockResolvedValueOnce({
      data: {
        ok: true,
        sent: true,
        status: 200,
        request: { method: 'GET', url: 'https://jira.example/issue/A-1' },
        preview: '{}',
      },
    });
    const c = await render(
      createElement(HttpConnectorFormModal, {
        connector: {
          id: 9,
          name: 'Jira',
          config: {
            baseUrl: 'https://jira.example',
            auth: { kind: 'none' },
            operations: [OPERATION],
          },
          is_active: true,
        } as never,
        onSaved: vi.fn(),
        onClose: vi.fn(),
      })
    );
    const knopf = (text: string) =>
      [...c.querySelectorAll('button')].find((b) => b.textContent === text)!;
    await act(async () => knopf('connectorOps.edit').click());
    await act(async () => setze(feld(c, 'Vorgang *'), 'A-1'));
    await act(async () => knopf('connectorOps.probe.run').click());
    await warte();
    expect(postMock).toHaveBeenCalledWith('/api/admin/http-connectors/9/operation-test', {
      operation: expect.objectContaining({ key: 'vorgang_lesen' }),
      params: { schluessel: 'A-1' },
    });
    expect(c.textContent).toContain('GET https://jira.example/issue/A-1');
  });
});

describe('Korrekturrunde im Connector-Formular', () => {
  it('Entfernen einer genutzten Operation: die echte Ursache mit Fundstellen, nicht „gleichzeitig geändert“', async () => {
    const { ApiClientError } = await import('../lib/api-client.js');
    const fehler = Object.assign(new ApiClientError('x' as never), {
      code: 'OPERATION_IN_USE',
      details: {
        operationUsages: [
          {
            art: 'action',
            name: 'Ticket holen',
            app: 'Tickets',
            active: true,
            operation: 'vorgang_lesen',
            problem: 'problems.connectorCallMissingOperation',
          },
        ],
      },
    });
    putMock.mockRejectedValueOnce(fehler);
    const c = await render(
      createElement(HttpConnectorFormModal, {
        connector: {
          id: 9,
          name: 'Jira',
          config: {
            baseUrl: 'https://jira.example',
            auth: { kind: 'none' },
            operations: [OPERATION],
          },
          is_active: true,
        } as never,
        onSaved: vi.fn(),
        onClose: vi.fn(),
      })
    );
    const knopf = (text: string) =>
      [...c.querySelectorAll('button')].find((b) => b.textContent === text)!;
    await act(async () => knopf('connectorOps.remove').click());
    await act(async () => knopf('common.save').click());
    await warte();
    expect(c.textContent).toContain('connectorOps.inUse.title');
    expect(c.textContent).toContain('connectorOps.inUse.problem.connectorCallMissingOperation');
  });

  it('ein lesendes POST: der Probelauf schickt `confirmSend` erst nach dem Häkchen', async () => {
    postMock.mockResolvedValue({ data: { ok: true, sent: false, reason: 'needsConfirm' } });
    const suche = { ...OPERATION, key: 'suchen', method: 'POST', path: '/search', params: [] };
    const c = await render(
      createElement(HttpConnectorFormModal, {
        connector: {
          id: 9,
          name: 'Jira',
          config: { baseUrl: 'https://jira.example', auth: { kind: 'none' }, operations: [suche] },
          is_active: true,
        } as never,
        onSaved: vi.fn(),
        onClose: vi.fn(),
      })
    );
    const knopf = (text: string) =>
      [...c.querySelectorAll('button')].find((b) => b.textContent === text)!;
    await act(async () => knopf('connectorOps.edit').click());
    await act(async () => knopf('connectorOps.probe.run').click());
    await warte();
    expect(postMock.mock.calls.at(-1)?.[1]).not.toHaveProperty('confirmSend');
    const haken = [...c.querySelectorAll('label')]
      .find((l) => l.textContent === 'connectorOps.probe.confirmPost')!
      .querySelector('input') as HTMLInputElement;
    await act(async () => haken.click());
    await act(async () => knopf('connectorOps.probe.run').click());
    await warte();
    expect(postMock.mock.calls.at(-1)?.[1]).toMatchObject({ confirmSend: true });
  });
});

describe('Korrekturrunde 2 im Formular', () => {
  const SUCHE = {
    key: 'suchen',
    label: 'Suchen',
    effect: 'read',
    method: 'GET',
    path: '/search',
    params: [
      { key: 'q', label: 'Begriff', in: 'query', type: 'text', encode: 'jql-string' },
      { key: 'roh', label: 'Roh', in: 'query', type: 'text', encode: 'raw' },
    ],
    query: { jql: 'project = ABC AND text ~ ${param.q}' },
  };

  it('N6: ein anderer Connector mit derselben Operation behält Operation und Werte', async () => {
    getMock.mockResolvedValue({
      data: [
        { id: 3, name: 'jira', is_active: true, config: { baseUrl: 'x', operations: [OPERATION] } },
        { id: 5, name: 'test', is_active: true, config: { baseUrl: 'z', operations: [OPERATION] } },
        { id: 6, name: 'anders', is_active: true, config: { baseUrl: 'w', operations: [SUCHE] } },
      ],
    });
    const werte: Array<Record<string, unknown>> = [];
    function Huelle() {
      const [v, setV] = useState({
        httpConnectorId: '3',
        operation: 'vorgang_lesen',
        operationParams: { schluessel: 'A-1', weg: 'x' } as Record<string, string>,
        resultKey: '',
      });
      return createElement(ConnectorCallForm, {
        appId: 7,
        value: v,
        onChange: (p) => {
          werte.push(p);
          setV((alt) => ({ ...alt, ...p }));
        },
      });
    }
    const c = await render(createElement(Huelle));
    await warte();
    await act(async () => setze(feld(c, 'actions.step.connectorCall.connector'), '5'));
    // Values only for parameters that exist there.
    expect(werte.at(-1)).toEqual({
      httpConnectorId: '5',
      operation: 'vorgang_lesen',
      operationParams: { schluessel: 'A-1' },
    });
    await act(async () => setze(feld(c, 'actions.step.connectorCall.connector'), '6'));
    expect(werte.at(-1)).toEqual({ httpConnectorId: '6', operation: '', operationParams: {} });
  });

  it('N-M2/N4/N8: Editor zeigt das Entfallen und warnt bei „roh“; der Probelauf nennt keine Variablen', async () => {
    const c = await render(
      createElement(HttpConnectorFormModal, {
        connector: {
          id: 9,
          name: 'Jira',
          config: { baseUrl: 'https://jira.example', auth: { kind: 'none' }, operations: [SUCHE] },
          is_active: true,
        } as never,
        onSaved: vi.fn(),
        onClose: vi.fn(),
      })
    );
    const knopf = (text: string) =>
      [...c.querySelectorAll('button')].find((b) => b.textContent === text)!;
    await act(async () => knopf('connectorOps.edit').click());
    expect(c.querySelector('[data-testid="entfallende-vorlagen"]')?.textContent).toContain(
      'connectorOps.entfaellt.query'
    );
    expect(c.textContent).toContain('connectorOps.encodeRawWarning');
    // Test run: with an empty term the sequence is there, and the placeholder names no ${vars.…}.
    expect(c.querySelector('[data-testid="probe-entfaellt"]')?.textContent).toContain(
      'connectorOps.probe.entfaellt.query'
    );
    const begriff = c.querySelector('#probe-q') as HTMLInputElement;
    expect(begriff.placeholder).toBe('connectorOps.probe.typeHint.text');
    await act(async () => setze(begriff, 'drucker'));
    expect(c.querySelector('[data-testid="probe-entfaellt"]')).toBeNull();
  });
});
