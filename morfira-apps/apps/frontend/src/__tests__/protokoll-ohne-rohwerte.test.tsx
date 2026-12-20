import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import i18n from '../lib/i18n.js';
import type { RunProtocolData } from '../features/elements/workflow/RunProtocol.js';

/**
 * A run's log showed raw values (demo finding electrical app): “Zu auftraege · A-2026-0004”,
 * badges `success`, steps `set_subject`. Rendered as the user sees it, with the German
 * interface.
 */

const getMock = vi.fn();
vi.mock('../lib/api-client.js', () => ({
  api: { get: getMock },
  ApiClientError: class ApiClientError extends Error {},
}));

const { default: RunProtocol } = await import('../features/elements/workflow/RunProtocol.js');

const protokoll: RunProtocolData = {
  runId: 11,
  workflowName: 'Angebotsprüfung',
  status: 'success',
  startedBy: 'admin',
  startedAt: null,
  finishedAt: null,
  subject: { collection: 'auftraege', collectionLabel: 'Aufträge', recordKey: 'A-2026-0004' },
  dueAt: null,
  steps: [
    {
      index: 0,
      label: 'set_subject',
      name: null,
      type: 'set_subject',
      status: 'success',
      startedAt: null,
      finishedAt: null,
      anzeige: null,
      decision: null,
      decidedBy: null,
      comment: null,
      error: null,
    },
  ],
  changedRecords: [
    {
      collection: 'stoerungen',
      collectionLabel: 'Störungsdienst',
      recordKey: 'S-1',
      action: 'update',
      changedAt: '',
    },
    {
      collection: 'kunden',
      collectionLabel: null,
      recordKey: 'K-1',
      action: 'update',
      changedAt: '',
    },
  ],
};

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  await i18n.changeLanguage('de');
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

describe('Protokoll ohne Rohwerte', () => {
  it('Tabelle nach ihrer Seite, Zustand und Schritt deutsch', async () => {
    getMock.mockResolvedValue({ data: protokoll });
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(createElement(RunProtocol, { appId: 476, runId: 11 }));
    });
    const text = host.textContent ?? '';
    expect(text).toContain('Aufträge · A-2026-0004');
    expect(text).not.toContain('auftraege');
    expect(text).toContain('Datensatz zuordnen');
    expect(text).toContain('Erledigt');
    expect(text).not.toMatch(/success|set_subject/);
    expect(text).toContain('Störungsdienst · S-1');
    // Without an unambiguous page the technical name stays — better than nothing.
    expect(text).toContain('kunden · K-1');
  });
});
