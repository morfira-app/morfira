import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { actionConfigSchema } from '@morfira/zod-schemas';

/**
 * The two switches of row access in phase 2 (ADR 0627):
 *
 * - **“Mit Systemsicht”** in the action editor — offered where an app has a table with a row rule,
 *   or where the action carries it already; ticking it reports `systemView`.
 * - **“Alle Zeilen”** for an MCP access without a person (decision E9) — sent only when chosen.
 */

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../lib/api-client.js', () => ({
  api: { get, post: vi.fn(), put: vi.fn(), delete: vi.fn() },
}));

import '../lib/i18n.js';
import i18n from 'i18next';
import { ActionContractPanel } from '../features/admin/ActionContractPanel.js';
import { mcpClientRequest } from '../features/admin/AdminMcpClients.js';

const t = i18n.t.bind(i18n);

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLElement;
let root: Root;
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  get.mockReset();
});

async function zeige(
  tabellen: Array<{ collection: string; rowAccess?: unknown }>,
  systemView: boolean,
  onChange: (next: { systemView?: boolean }) => void = () => undefined
): Promise<void> {
  get.mockResolvedValue({ data: tabellen });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(ActionContractPanel, {
          config: actionConfigSchema.parse({ nodes: [], edges: [] }),
          params: [],
          requireConfirmation: false,
          systemView,
          appId: 7,
          onChange,
        })
      )
    );
  });
  for (let i = 0; i < 5; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

const schalter = () =>
  container.querySelector<HTMLInputElement>('[data-testid="action-system-view"]');

describe('system view of an action (ADR 0627)', () => {
  it('is offered once the app has a table with a row rule, and reports the tick', async () => {
    const onChange = vi.fn();
    await zeige(
      [{ collection: 'kunden' }, { collection: 'zeiten', rowAccess: { see: {} } }],
      false,
      onChange
    );
    expect(schalter()).not.toBeNull();
    expect(container.textContent).toContain(t('actions.contract.systemView'));
    act(() => schalter()!.click());
    expect(onChange).toHaveBeenCalledWith({ systemView: true });
  });

  it('is not offered in an app without a row rule', async () => {
    await zeige([{ collection: 'kunden' }], false);
    expect(schalter()).toBeNull();
  });

  it('stays visible where it is set already, so it can be switched off', async () => {
    await zeige([{ collection: 'kunden' }], true);
    expect(schalter()?.checked).toBe(true);
  });
});

describe('mcpClientRequest — all rows (ADR 0627, E9)', () => {
  const basis = {
    name: 'auswertung',
    scopes: ['records:read' as const],
    appIds: [3],
    allApps: false,
    expiresOn: '',
  };

  it('sends “all rows” only when chosen', () => {
    expect(mcpClientRequest({ ...basis, alleZeilen: true })).toMatchObject({ alleZeilen: true });
    expect(mcpClientRequest({ ...basis, alleZeilen: false })).not.toHaveProperty('alleZeilen');
    expect(mcpClientRequest(basis)).not.toHaveProperty('alleZeilen');
  });
});
