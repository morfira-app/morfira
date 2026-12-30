import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Application } from '@morfira/types';

/**
 * Back to a version from before a table rule (ADR 0642, finding BP28): the follow-up question names the
 * rule that goes with its field, and a version that does not fit today's data gives its reason — in the
 * version list and at the button in the assistant's chat, where a refusal used to leave no trace at all.
 */
const { post, get } = vi.hoisted(() => ({ post: vi.fn(), get: vi.fn() }));
vi.mock('../lib/api-client.js', async (original) => ({
  ...(await original<typeof import('../lib/api-client.js')>()),
  api: { post, get, delete: vi.fn() },
}));

import i18n from '../lib/i18n.js';
import { ApiClientError } from '../lib/api-client.js';
import { formatSchemaLosses } from '../lib/schema-loss.js';
import { AppVersionsPanel } from '../features/admin/AppVersionsPanel.js';
import { AiAgentChat } from '../features/admin/AiAgentChat.js';
import { ConfirmProvider } from '../features/shared/ConfirmProvider.js';

let container: HTMLElement;
let root: Root;

beforeAll(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Element.prototype.scrollTo ??= () => undefined;
  await i18n.changeLanguage('de');
});
beforeEach(() => {
  post.mockReset();
  get.mockReset();
});
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
});

function zeige(el: ReactElement): void {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() =>
    root.render(
      createElement(QueryClientProvider, { client: qc }, createElement(ConfirmProvider, null, el))
    )
  );
}
const warte = () => act(async () => new Promise((r) => setTimeout(r, 0)));
const klick = async (label: string) => {
  const knopf = [...document.querySelectorAll('button')].filter((b) => b.textContent === label);
  await act(async () => knopf.at(-1)!.click());
  await warte();
};

const LOSSES = [
  { collection: 'messungen', field: 'grenzwert', kind: 'field_removed', values: 14 },
  { collection: 'messungen', field: 'massnahme_pflicht', kind: 'rule_removed', values: 0 },
  { collection: 'termine', field: 'status', kind: 'transition_removed', values: 0 },
  { collection: 'termine', field: 'raum_frei', kind: 'group_rule_removed', values: 0 },
];
const verlust = () =>
  new ApiClientError(
    {
      code: 'CONFLICT',
      message: 'confirm to proceed',
      details: { confirmLoss: true, losses: LOSSES },
    },
    409
  );
const passtNicht = () =>
  new ApiClientError(
    {
      code: 'CONFLICT',
      message:
        "This version does not fit the data of table 'messungen': temperatur: cannot become required",
      messageKey: 'serverErrors.versions.doesNotFit',
      messageParams: { table: 'messungen' },
      details: {
        reason: 'version_mismatch',
        record: {
          issues: [{ field: 'temperatur', code: 'required_gap', message: 'records without value' }],
        },
      },
    },
    409
  );
const GRUND =
  'Diese Version lässt sich nicht zurückholen, die Tabelle „messungen“ passt heute nicht dazu. ' +
  'temperatur: Einige Datensätze haben hier keinen Wert — so kann das Feld nicht Pflicht werden.';

describe('formatSchemaLosses', () => {
  it('nennt Werte mit Zahl, Regeln und Statusfolgen mit Namen und Tabelle', () => {
    expect(formatSchemaLosses(LOSSES, i18n.t)).toBe(
      'messungen.grenzwert (14), Regel „massnahme_pflicht“ in „messungen“, ' +
        'Statusfolge von „status“ in „termine“, Regel „raum_frei“ in „termine“'
    );
  });
});

describe('Versionsliste', () => {
  const app = { id: 7, name: 'Dorfladen', slug: 'dorfladen' } as Application;
  beforeEach(() => {
    get.mockImplementation(async (url: string) =>
      url.endsWith('/versions')
        ? {
            data: [
              {
                id: 3,
                version: 2,
                title: 'davor',
                description: null,
                created_by: 'n',
                created_at: '2026-12-01',
              },
            ],
          }
        : { data: [] }
    );
    zeige(createElement(AppVersionsPanel, { apps: [app], appId: 7, onAppChange: () => undefined }));
  });

  it('fragt mit der Regel in der Aufzählung und kehrt erst dann zurück', async () => {
    post.mockRejectedValueOnce(verlust()).mockResolvedValueOnce({ data: {} });
    await warte();
    await klick(i18n.t('manageApps.versionRestore'));
    await klick(i18n.t('manageApps.versionRestore'));
    expect(document.body.textContent).toContain(
      'Dabei geht verloren: messungen.grenzwert (14), Regel „massnahme_pflicht“ in „messungen“'
    );
    await klick(i18n.t('manageApps.versionRestoreLossConfirm'));
    expect(post).toHaveBeenLastCalledWith(
      '/api/admin/apps/7/versions/3/restore',
      expect.objectContaining({ confirmLoss: true })
    );
    expect(container.textContent).toContain(i18n.t('manageApps.versionRestored'));
  });

  it('zeigt Tabelle und Grund, wenn die Version nicht zu den Daten passt', async () => {
    post.mockRejectedValueOnce(passtNicht());
    await warte();
    await klick(i18n.t('manageApps.versionRestore'));
    await klick(i18n.t('manageApps.versionRestore'));
    expect(container.textContent).toContain(GRUND);
  });
});

describe('Bau zurücknehmen im Chat', () => {
  it('eine Ablehnung steht am Knopf und verschwindet beim nächsten Versuch', async () => {
    get.mockImplementation(async (url: string) => {
      if (url.startsWith('/api/admin/ai-agent/status')) return { data: { configured: true } };
      if (url.startsWith('/api/admin/ai-agent/conversations/'))
        return {
          data: {
            id: 5,
            messages: [
              { role: 'user', content: 'Bau um' },
              {
                role: 'assistant',
                content: 'Fertig.',
                build: { runId: 77, checkpoint: { id: 41, version: 6 } },
              },
            ],
          },
        };
      if (url.startsWith('/api/admin/ai-agent/conversations'))
        return { data: [{ id: 5, title: 'x', updatedAt: '2026-12-30' }] };
      return { data: [] };
    });
    zeige(createElement(AiAgentChat, { appId: 7 }));
    await warte();
    await warte();
    post.mockRejectedValueOnce(passtNicht());
    await klick(i18n.t('ai.build.revert'));
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(GRUND);

    post.mockResolvedValueOnce({ data: {} });
    await klick(i18n.t('ai.build.revert'));
    expect(container.textContent).toContain(i18n.t('ai.build.reverted'));
    expect(container.textContent).not.toContain('lässt sich nicht zurückholen');
  });
});
