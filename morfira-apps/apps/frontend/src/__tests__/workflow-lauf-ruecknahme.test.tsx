import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * ADR 0615 in the frontend — the data changes of a **workflow run** can be undone (README limitation
 * “workflows with AI steps write without approval and cannot be undone”, fixed 2026-12):
 *  - The drill-down of a finished workflow run offers the undo next to the changed records — only
 *    after the follow-up question with the computation from the preview, like for an AI run.
 *  - A run that is still working or waiting offers nothing: it could write again right after.
 */

const { post, get } = vi.hoisted(() => ({ post: vi.fn(), get: vi.fn() }));
vi.mock('../lib/api-client.js', () => ({ api: { post, get, delete: vi.fn() } }));

import '../lib/i18n.js';
import i18n from 'i18next';
import RunDetailModal from '../features/admin/monitoring/RunDetailModal.js';
import { ConfirmProvider } from '../features/shared/ConfirmProvider.js';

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
const $ = (sel: string) => container.querySelector<HTMLElement>(sel);

const POSTEN = [
  { collection: 'kunden', recordKey: 'A', ergebnis: 'wiederherstellen' },
  { collection: 'kunden', recordKey: 'D', ergebnis: 'loeschen' },
  { collection: 'kunden', recordKey: 'C', ergebnis: 'konflikt', grund: 'später geändert' },
];

function lauf(status: string, changedRecords: unknown[]): void {
  get.mockReset().mockImplementation(async (url: string) => {
    if (url === '/api/admin/monitoring/runs/workflow/31') {
      return {
        data: {
          kind: 'workflow',
          id: 31,
          objectName: 'Mahnlauf',
          appId: null,
          appName: null,
          status,
          startedBy: 'system:cron',
          requestId: null,
          error: null,
          startedAt: null,
          finishedAt: null,
          durationMs: 10,
          steps: [],
          changedRecords,
        },
      };
    }
    if (url === '/api/admin/workflow-runs/31/data-rollback') return { data: POSTEN };
    throw new Error(`unerwartet: ${url}`);
  });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() =>
    root.render(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(
          ConfirmProvider,
          null,
          createElement(RunDetailModal, { kind: 'workflow', id: 31, onClose: () => {} })
        )
      )
    )
  );
}

const GEAENDERT = [
  {
    collection: 'kunden',
    recordKey: 'A',
    action: 'update',
    changedAt: null,
    before: {},
    after: {},
  },
];

describe('Rücknahme der Datenänderungen eines Workflow-Laufs (ADR 0615)', () => {
  it('nimmt erst nach der Rückfrage zurück und nennt, was stehen bleibt', async () => {
    lauf('success', GEAENDERT);
    await warte();
    await warte();
    expect($('[data-testid="run-data-rollback"]')?.textContent).toBe(t('ai.build.dataRollback'));

    post.mockReset().mockResolvedValue({ data: POSTEN });
    await act(async () => $('[data-testid="run-data-rollback"]')!.click());
    await warte();
    // The follow-up question carries the computation from the preview — nothing has happened yet.
    expect(document.body.textContent).toContain(
      t('ai.build.dataRollbackConfirm', { restore: 1, remove: 1, open: 1 })
    );
    expect(post).not.toHaveBeenCalled();

    const bestaetigen = [...document.querySelectorAll('button')].filter(
      (b) => b.textContent === t('ai.build.dataRollback')
    );
    await act(async () => bestaetigen.at(-1)!.click());
    await warte();
    expect(post).toHaveBeenCalledWith('/api/admin/workflow-runs/31/data-rollback', {});
    expect($('[data-testid="run-data-rolled-back"]')?.textContent).toContain(
      t('ai.build.dataRolledBack', { count: 2 })
    );
    expect($('[data-testid="run-data-rolled-back"]')?.textContent).toContain(
      'kunden/C (später geändert)'
    );
    expect($('[data-testid="run-data-rollback"]')).toBeNull();
  });

  it('ein wartender Lauf bietet keine Rücknahme an — er kann noch schreiben', async () => {
    lauf('waiting', GEAENDERT);
    await warte();
    await warte();
    expect($('[data-testid="run-changed-records"]')).not.toBeNull();
    expect($('[data-testid="run-data-rollback"]')).toBeNull();
  });

  it('ohne geänderte Datensätze gibt es nichts zurückzunehmen', async () => {
    lauf('success', []);
    await warte();
    await warte();
    expect($('[data-testid="run-changed-records"]')).not.toBeNull();
    expect($('[data-testid="run-data-rollback"]')).toBeNull();
  });
});
