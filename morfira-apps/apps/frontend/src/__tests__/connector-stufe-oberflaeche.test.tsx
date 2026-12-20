import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { actionConfigSchema, type ConnectorOperationLookup } from '@morfira/zod-schemas';

/**
 * ADR 0446 in the action editor: the level of a `connector_call` hangs on the operation as it stands at the
 * connector — read-only via GET on an enabled connector “ohne Rückfrage” (without follow-up question), otherwise with
 * a justification that names the effect and the operation. Without a lookup (the list is still loading)
 * the call counts as an external effect — as on the server.
 */

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../lib/api-client.js', () => ({ api: { get, post: vi.fn(), delete: vi.fn() } }));

import '../lib/i18n.js';
import i18n from 'i18next';
import { ActionContractPanel } from '../features/admin/ActionContractPanel.js';
import { stufeAus } from '../features/admin/use-http-connectors.js';

const t = i18n.t.bind(i18n);

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLElement;
let root: Root;
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function zeige(operationen: ConnectorOperationLookup | undefined): void {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const config = actionConfigSchema.parse({
    nodes: [
      { type: 'start', id: 'start', position: { x: 0, y: 0 } },
      {
        type: 'connector_call',
        id: 'n1',
        httpConnectorId: 1,
        operation: 'vorgaenge',
        position: { x: 0, y: 1 },
      },
    ],
    edges: [],
  });
  act(() =>
    root.render(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(ActionContractPanel, {
          config,
          params: [],
          requireConfirmation: false,
          operationen,
          onChange: () => undefined,
        })
      )
    )
  );
}

const nachschlagen =
  (effect: string, method: string, isActive = true): ConnectorOperationLookup =>
  (id, key) =>
    id === 1 && key === 'vorgaenge' ? { isActive, operation: { effect, method } } : undefined;

describe('Stufe eines connector_call im Aktions-Editor (ADR 0446)', () => {
  it('lesend per GET: läuft ohne Rückfrage', () => {
    zeige(nachschlagen('read', 'GET'));
    expect(container.textContent).toContain(t('actions.contract.autonomous'));
  });

  it('schreibend und löschend: nachfragen, mit Wirkung und Operation', () => {
    zeige(nachschlagen('write', 'POST'));
    expect(container.textContent).toContain(t('actions.contract.confirm'));
    expect(container.textContent).toContain(
      t('actions.contract.reason.connector.write', { operation: 'vorgaenge' })
    );
    act(() => root.unmount());
    container.remove();
    zeige(nachschlagen('delete', 'DELETE'));
    expect(container.textContent).toContain(
      t('actions.contract.reason.connector.delete', { operation: 'vorgaenge' })
    );
  });

  it('lesend per POST und ausgeschaltet: nachfragen', () => {
    zeige(nachschlagen('read', 'POST'));
    expect(container.textContent).toContain(
      t('actions.contract.reason.connector.read_not_get', { operation: 'vorgaenge' })
    );
    act(() => root.unmount());
    container.remove();
    zeige(nachschlagen('read', 'GET', false));
    expect(container.textContent).toContain(
      t('actions.contract.reason.connector.inactive', { operation: 'vorgaenge' })
    );
  });

  it('ohne Nachschlagen (lädt noch) ist der Aufruf streng', () => {
    zeige(undefined);
    expect(container.textContent).toContain(t('actions.contract.confirm'));
    expect(container.textContent).toContain(
      t('actions.contract.reason.connector.unknown', { operation: 'vorgaenge' })
    );
  });

  it('beide Sprachen haben jeden Grund — keine Sprachmischung', () => {
    for (const grund of [
      'write',
      'delete',
      'read_not_get',
      'method_override',
      'inactive',
      'invalid',
      'unknown',
    ]) {
      for (const lng of ['de', 'en']) {
        expect(
          i18n.exists(`actions.contract.reason.connector.${grund}`, { lng }),
          `${lng}/${grund}`
        ).toBe(true);
        expect(
          i18n.exists(`problems.connectorWithoutApproval.${grund}`, { lng }),
          `${lng}/${grund}`
        ).toBe(true);
      }
    }
  });
});

describe('M1 im Editor: ein Deskriptor, den das Schema ablehnt, ist für die Stufe nicht bestimmbar', () => {
  it('Überschreiber in den Standard-Kopfzeilen ⇒ ungültig; gewöhnliche Kopfzeilen ⇒ gültig', () => {
    const basis = { baseUrl: 'https://x.test', auth: { kind: 'none' } };
    const ungueltig = stufeAus({
      ...basis,
      defaultHeaders: { 'X-HTTP-Method-Override': 'DELETE' },
    });
    expect(ungueltig.gueltig).toBe(false);
    // The fields where the schema fails (post-acceptance to ADR 0446) — not just “nicht bestimmbar” (not determinable).
    expect(ungueltig.ungueltig).toMatch(/^defaultHeaders/);
    expect(stufeAus({ ...basis, defaultHeaders: { Accept: 'application/json' } })).toMatchObject({
      gueltig: true,
      defaultHeaders: { Accept: 'application/json' },
      baseUrl: 'https://x.test',
    });
  });
});

describe('Ungültiger Deskriptor: der Grund nennt das Feld (Nachabnahme zu ADR 0446)', () => {
  it('im Aktions-Editor statt „Wirkung lässt sich nicht bestimmen“', () => {
    zeige(() => ({ isActive: true, operation: undefined, ungueltig: 'defaultHeaders' }));
    const text = container.textContent ?? '';
    expect(text).toContain(
      t('actions.contract.reason.connector.invalid', {
        operation: 'vorgaenge',
        felder: 'defaultHeaders',
      })
    );
    expect(text).not.toContain(
      t('actions.contract.reason.connector.unknown', { operation: 'vorgaenge' })
    );
  });
});
