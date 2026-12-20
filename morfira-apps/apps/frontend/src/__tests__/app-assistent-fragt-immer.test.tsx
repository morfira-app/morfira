import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Application } from '@morfira/types';

/**
 * ADR 0615 in the frontend — the per-app switch “the assistant asks before every action” (README
 * limitation “the assistant of an app executes simple actions immediately”, fixed 2026-12): it sits
 * in the settings of an existing app, shows the stored state and travels with the save.
 */

const { put, get } = vi.hoisted(() => ({ put: vi.fn(), get: vi.fn() }));
vi.mock('../lib/api-client.js', () => ({ api: { put, get, post: vi.fn(), delete: vi.fn() } }));

import '../lib/i18n.js';
import i18n from 'i18next';
import { AppFormModal } from '../features/admin/AppFormModal.js';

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

const warte = () => act(async () => new Promise((r) => setTimeout(r, 0)));
const $ = <T extends HTMLElement = HTMLElement>(sel: string) => container.querySelector<T>(sel);

const APP: Application = {
  id: 7,
  slug: 'werkstatt',
  name: 'Werkstatt',
  meta: {},
  isActive: true,
  isPublic: false,
  dbSchema: 'werkstatt',
  createdAt: '2026-12-01T00:00:00.000Z',
};

function zeige(app?: Application): void {
  get.mockReset().mockResolvedValue({ data: [] });
  put.mockReset().mockImplementation(async (_url: string, body: Record<string, unknown>) => ({
    data: { ...APP, ...body },
  }));
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() =>
    root.render(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(AppFormModal, {
          ...(app ? { app } : {}),
          onSaved: () => {},
          onClose: () => {},
        })
      )
    )
  );
}

describe('Schalter „Assistent fragt vor jeder Aktion nach“ (ADR 0615)', () => {
  it('steht in den Einstellungen einer App, ab Werk aus, und wird mitgespeichert', async () => {
    zeige(APP);
    await warte();
    const haken = $<HTMLInputElement>('[data-testid="app-assistant-always-confirm"]')!;
    expect(haken.checked).toBe(false);
    expect(container.textContent).toContain(t('manageApps.assistantConfirmLabel'));

    await act(async () => haken.click());
    await act(async () => $('[data-testid="app-save"]')!.click());
    await warte();
    expect(put).toHaveBeenCalledWith(
      '/api/admin/apps/7',
      expect.objectContaining({ assistantAlwaysConfirm: true })
    );
  });

  it('zeigt den gespeicherten Stand', async () => {
    zeige({ ...APP, assistantAlwaysConfirm: true });
    await warte();
    expect($<HTMLInputElement>('[data-testid="app-assistant-always-confirm"]')!.checked).toBe(true);
  });

  it('beim Anlegen einer App gibt es ihn noch nicht', async () => {
    zeige();
    await warte();
    expect($('[data-testid="app-assistant-always-confirm"]')).toBeNull();
  });
});
