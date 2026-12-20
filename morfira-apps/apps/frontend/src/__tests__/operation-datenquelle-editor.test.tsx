import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ConnectorOperation } from '@morfira/zod-schemas';

/**
 * Interface of ADR 0443: In the data source editor one chooses connector → operation → values. Only
 * reading operations are offered; a saved one that does not (or no longer) read is named. The fields
 * per parameter are the same building block as in the step (`OperationParamInput`).
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
  initReactI18next: { type: '3rdParty', init: () => undefined },
}));
vi.mock('../lib/api-client.js', () => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn() },
  ApiClientError: class ApiClientError extends Error {},
}));

const { default: OperationSourceFields, FREIE_API_FELDER } =
  await import('../features/page-editor/OperationSourceFields.js');
const { operationFields } =
  await import('../features/page-editor/table-config/use-data-source-fields.js');

const op = (extra: Partial<ConnectorOperation>): ConnectorOperation =>
  ({
    key: 'termine',
    label: 'Termine',
    effect: 'read',
    method: 'GET',
    path: '/termine/{raum}',
    params: [
      { key: 'raum', label: 'Raum', in: 'path', type: 'text', required: true },
      { key: 'fest', in: 'query', type: 'text', default: 'x', fixed: true },
    ],
    resultPath: 'value',
    fields: ['titel', 'start'],
    ...extra,
  }) as ConnectorOperation;

const connector = {
  id: 2,
  name: 'graph',
  isGlobal: false,
  isActive: true,
  operations: [
    op({}),
    op({
      key: 'suche',
      label: 'Suche',
      method: 'POST',
      path: '/suche',
      params: [],
      readConfirmed: true,
    }),
    op({ key: 'suche_offen', label: 'Suche offen', method: 'POST', path: '/suche2', params: [] }),
    op({
      key: 'anlegen',
      label: 'Anlegen',
      effect: 'write',
      method: 'POST',
      path: '/x',
      params: [],
    }),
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
});

function render(ds: Record<string, unknown>, onPatch = vi.fn()) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(
      createElement(OperationSourceFields, {
        ds: { type: 'api', httpConnectorId: 2, ...ds } as never,
        connector,
        onPatch,
      })
    );
  });
  return { c: container, onPatch };
}

function setze(el: HTMLInputElement | HTMLSelectElement, value: string) {
  const proto =
    el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
  act(() => {
    el.dispatchEvent(
      new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true })
    );
  });
}

describe('Operation als Datenquelle im Editor', () => {
  it('bietet nur lesende Operationen an — ein lesendes POST nur mit Bestätigung, nie ein schreibendes', () => {
    const { c } = render({ endpoint: '/frei' });
    const optionen = [
      ...c.querySelectorAll<HTMLOptionElement>('[data-testid="ds-operation-select"] option'),
    ].map((o) => o.value);
    expect(optionen).toEqual(['', 'termine', 'suche']);
  });

  it('die Wahl einer Operation räumt die Felder der freien Adresse ab', () => {
    const { c, onPatch } = render({ endpoint: '/frei', rootPath: 'data' });
    setze(c.querySelector<HTMLSelectElement>('[data-testid="ds-operation-select"]')!, 'termine');
    const patch = onPatch.mock.calls[0]![0] as Record<string, unknown>;
    expect(patch['operation']).toBe('termine');
    expect(patch['params']).toEqual({});
    for (const f of FREIE_API_FELDER) expect(f in patch && patch[f] === undefined).toBe(true);
  });

  it('je Parameter ein Feld, feste nicht; ein Wert landet in `params`', () => {
    const { c, onPatch } = render({ operation: 'termine', params: {} });
    const felder = [...c.querySelectorAll('input')];
    expect(felder).toHaveLength(1);
    expect(c.textContent).toContain('Raum *');
    setze(felder[0]!, '${params.raum}');
    expect(onPatch).toHaveBeenLastCalledWith({ params: { raum: '${params.raum}' } });
    // The notice names page values, not run variables.
    expect(felder[0]!.placeholder).toBe('editor.dataSource.operationTypeHint.text');
  });

  it('eine gespeicherte, schreibende Operation bleibt sichtbar und wird benannt', () => {
    const { c } = render({ operation: 'anlegen', params: {} });
    expect(c.querySelector('[role="alert"]')?.textContent).toBe(
      'editor.dataSource.operationNotRead'
    );
    const optionen = [
      ...c.querySelectorAll<HTMLOptionElement>('[data-testid="ds-operation-select"] option'),
    ].map((o) => o.value);
    expect(optionen).toContain('anlegen');
  });

  it('ohne Blättern und Paging-Parameter sagt der Editor, dass die Gesamtzahl unbekannt bleibt (Nachabnahme)', () => {
    const { c } = render({ operation: 'termine', params: {} });
    expect(c.querySelector('[data-testid="ds-op-ohne-paging"]')?.textContent).toBe(
      'editor.dataSource.operationOhnePaging'
    );
  });

  it('eine fehlende Operation wird benannt', () => {
    const { c } = render({ operation: 'weg', params: {} });
    expect(c.querySelector('[role="alert"]')?.textContent).toBe(
      'editor.dataSource.operationMissing'
    );
  });

  it('die Felder der Operation sind die Spalten-Vorschläge', () => {
    expect(operationFields(op({}))).toEqual([{ name: 'titel' }, { name: 'start' }]);
    expect(operationFields(undefined)).toEqual([]);
  });
});

describe('Korrektur M1: „liest per POST“ in Editor und Einschalten', () => {
  it('eine unbestätigte POST-Operation wird benannt, nicht angeboten', () => {
    const { c } = render({ operation: 'suche_offen', params: {} });
    expect(c.querySelector('[role="alert"]')?.textContent).toBe(
      'editor.dataSource.operationPostUnconfirmed'
    );
  });

  it('die Rückfrage beim Einschalten nennt jede Operation mit Methode, Pfad und Wirkung', async () => {
    const { operationZeile } = await import('../features/admin/AdminHttpConnectors.js');
    const t = ((k: string) => k) as never;
    expect(
      operationZeile(
        op({
          key: 'suche_offen',
          label: 'Suche offen',
          method: 'POST',
          path: '/admin/purge',
          params: [
            { key: 'limit', in: 'query', type: 'number', fixed: true, default: '50' },
            { key: 'sort', in: 'query', type: 'text', default: 'neu' },
          ],
          headers: { 'X-A': '1' },
        }),
        t
      )
    ).toBe(
      // Header rows with value, fixed and prefilled values separate; “liest per POST” (reads via POST) instead of a doubled “liest” (reads).
      '• Suche offen (suche_offen): POST /admin/purge — httpConnectors.postReadUnconfirmed (httpConnectors.opHeaders: X-A=1; httpConnectors.opFixed: limit=50; httpConnectors.opPreset: sort=neu)'
    );
  });
});

describe('Korrektur M1: die Bestätigung „liest nur“ im Operations-Editor', () => {
  it('gilt nur für einen POST, der liest — sonst fällt sie weg', async () => {
    const { draftToOperation, emptyOperationDraft } =
      await import('../features/admin/connector-operations/operation-draft.js');
    const basis = {
      ...emptyOperationDraft(),
      key: 'suche',
      label: 'Suche',
      path: '/suche',
      readConfirmed: true,
    };
    const post = draftToOperation({ ...basis, method: 'POST' });
    expect(post.ok && post.operation.readConfirmed).toBe(true);
    const get = draftToOperation({ ...basis, method: 'GET' });
    expect(get.ok && get.operation.readConfirmed).toBeUndefined();
  });
});
