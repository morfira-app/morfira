import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { actionConfigSchema } from '@morfira/zod-schemas';

/**
 * ADR 0252 in the frontend — the assistant changes data, the human keeps control over it:
 *  - In the chat, next to the answer, it shows how many records the run touched, and a button
 *    takes them back — only after the follow-up question with the computation from the preview.
 *  - In the action editor, risk level and parameter contract are shown; the admin can set the
 *    requirement for confirmation.
 */

const { post, get } = vi.hoisted(() => ({ post: vi.fn(), get: vi.fn() }));
vi.mock('../lib/api-client.js', () => ({ api: { post, get, delete: vi.fn() } }));

import '../lib/i18n.js';
import i18n from 'i18next';
import { AiAgentChat } from '../features/admin/AiAgentChat.js';
import { ActionContractPanel } from '../features/admin/ActionContractPanel.js';
import { ConfirmProvider } from '../features/shared/ConfirmProvider.js';

const t = i18n.t.bind(i18n);

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // jsdom has no scrolling; the chat jumps to the end after loading.
  Element.prototype.scrollTo ??= () => undefined;
});

let container: HTMLElement;
let root: Root;

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function zeige(el: ReturnType<typeof createElement>): void {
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
const knopf = (label: string) =>
  [...document.querySelectorAll('button')].find((b) => b.textContent === label);

describe('Rücknahme der Datenänderungen im Chat (ADR 0252)', () => {
  const posten = [
    { collection: 'rechnungen', recordKey: 'R-1', ergebnis: 'wiederherstellen' },
    { collection: 'rechnungen', recordKey: 'R-9', ergebnis: 'loeschen' },
    { collection: 'rechnungen', recordKey: 'R-2', ergebnis: 'konflikt', grund: 'später geändert' },
  ];

  function chatMitLauf(): void {
    get.mockReset().mockImplementation(async (url: string) => {
      if (url.startsWith('/api/admin/ai-agent/status')) return { data: { configured: true } };
      if (url.startsWith('/api/admin/ai-agent/conversations/')) {
        return {
          data: {
            id: 5,
            messages: [
              { role: 'user', content: 'Setz R-1 auf bezahlt und leg R-9 an' },
              {
                role: 'assistant',
                content: 'Erledigt.',
                build: {
                  runId: 77,
                  dataChanges: {
                    datensaetze: 3,
                    tabellen: [{ collection: 'rechnungen', datensaetze: 3 }],
                  },
                },
              },
            ],
          },
        };
      }
      if (url.startsWith('/api/admin/ai-agent/conversations')) {
        return { data: [{ id: 5, title: 'x', updatedAt: '2026-10-10' }] };
      }
      if (url === '/api/admin/ai-runs/77/data-rollback') return { data: posten };
      return { data: [] };
    });
    zeige(createElement(AiAgentChat, { appId: 7 }));
  }

  it('zeigt die Bilanz und nimmt erst nach der Rückfrage zurück', async () => {
    chatMitLauf();
    await warte();
    await warte();
    expect(container.textContent).toContain(
      t('ai.build.dataRecords', { count: 3, tables: 'rechnungen' })
    );

    post.mockReset().mockResolvedValue({ data: posten.map((p) => ({ ...p })) });
    await act(async () => knopf(t('ai.build.dataRollback'))!.click());
    await warte();
    // The follow-up question names the computation from the preview — nothing has happened yet.
    expect(document.body.textContent).toContain(
      t('ai.build.dataRollbackConfirm', { restore: 1, remove: 1, open: 1 })
    );
    expect(post).not.toHaveBeenCalled();

    const bestaetigen = [...document.querySelectorAll('button')].filter(
      (b) => b.textContent === t('ai.build.dataRollback')
    );
    await act(async () => bestaetigen.at(-1)!.click());
    await warte();
    expect(post).toHaveBeenCalledWith('/api/admin/ai-runs/77/data-rollback', {});
    expect(container.textContent).toContain(t('ai.build.dataRolledBack', { count: 2 }));
    expect(container.textContent).toContain('rechnungen/R-2 (später geändert)');
  });
});

describe('Vertrag und Stufe im Aktions-Editor (ADR 0252)', () => {
  const graph = (steps: Array<Record<string, unknown>>) =>
    actionConfigSchema.parse({
      nodes: [
        { type: 'start', id: 'start', position: { x: 0, y: 0 } },
        ...steps.map((s, i) => ({ ...s, id: `n${i}`, position: { x: 0, y: i } })),
      ],
      edges: [],
    });

  it('eine reine Datenaktion läuft ohne Rückfrage; gelesene Parameter lassen sich übernehmen', async () => {
    const onChange = vi.fn();
    zeige(
      createElement(ActionContractPanel, {
        config: graph([
          {
            type: 'upsert_record',
            collection: 'c',
            recordKey: '${params.recordKey}',
            data: { s: '${params.status}' },
          },
        ]),
        params: [],
        requireConfirmation: false,
        onChange,
      })
    );
    expect(container.textContent).toContain(t('actions.contract.autonomous'));
    await act(async () =>
      knopf(t('actions.contract.adopt', { keys: 'recordKey, status' }))!.click()
    );
    expect(onChange).toHaveBeenCalledWith({
      params: [
        { key: 'recordKey', type: 'text' },
        { key: 'status', type: 'text' },
      ],
    });
  });

  it('eine Aktion mit E-Mail fragt nach und sagt warum; die Pflicht lässt sich setzen', async () => {
    const onChange = vi.fn();
    zeige(
      createElement(ActionContractPanel, {
        config: graph([{ type: 'send_email', to: 'a@b.de', subject: 's', body: 'b' }]),
        params: [{ key: 'nr', type: 'text', required: true }],
        requireConfirmation: false,
        onChange,
      })
    );
    expect(container.textContent).toContain(t('actions.contract.confirm'));
    expect(container.textContent).toContain(
      t('actions.contract.reason.side_effect', { step: 'send_email' })
    );
    const box = [...container.querySelectorAll('label')]
      .find((l) => l.textContent === t('actions.contract.requireConfirmation'))!
      .querySelector('input')!;
    await act(async () => box.click());
    expect(onChange).toHaveBeenCalledWith({ requireConfirmation: true });
  });

  // ADR 0606: a parameter may mean a record — table and display field as at a reference field.
  // Waits for the option first: the tables arrive through React Query on a timer of its own, and a
  // value the <select> does not offer is dropped without a sound — the test then saw `reference:
  // undefined` in some runs. Bounded, and it fails by name if the option never comes.
  const waehle = async (label: string, wert: string) => {
    const finde = () => container.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!;
    const bietet = () => [...finde().options].some((o) => o.value === wert);
    for (let i = 0; i < 50 && !bietet(); i++) await warte();
    expect([...finde().options].map((o) => o.value)).toContain(wert);
    const select = finde();
    await act(async () => {
      select.value = wert;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
  };

  it('ein Parameter kann einen Datensatz meinen: Tabelle und Anzeigefeld sind wählbar (ADR 0606)', async () => {
    get.mockImplementation(async (url: string) =>
      url === '/api/admin/apps/5/records/schemas'
        ? {
            data: [
              {
                collection: 'kunden',
                fields: [{ name: 'kd_nr' }, { name: 'name', label: 'Name' }],
              },
              { collection: 'objekte', fields: [] },
            ],
          }
        : { data: [] }
    );
    const onChange = vi.fn();
    const zeigeMit = (params: Array<Record<string, unknown>>) =>
      createElement(ActionContractPanel, {
        config: graph([]),
        params: params as never,
        requireConfirmation: false,
        appId: 5,
        onChange,
      });
    zeige(zeigeMit([{ key: 'kunde', type: 'text' }]));
    await warte();
    // Without a reference there is no display field to choose.
    expect(
      container.querySelector(`select[aria-label="${t('actions.contract.referenceDisplay')}"]`)
    ).toBeNull();
    await waehle(t('actions.contract.reference'), 'kunden');
    expect(onChange).toHaveBeenLastCalledWith({
      params: [{ key: 'kunde', type: 'text', reference: { collection: 'kunden' } }],
    });

    act(() =>
      root.render(
        createElement(
          QueryClientProvider,
          { client: new QueryClient() },
          zeigeMit([{ key: 'kunde', type: 'text', reference: { collection: 'kunden' } }])
        )
      )
    );
    await warte();
    await waehle(t('actions.contract.referenceDisplay'), 'name');
    expect(onChange).toHaveBeenLastCalledWith({
      params: [
        { key: 'kunde', type: 'text', reference: { collection: 'kunden', display: 'name' } },
      ],
    });
    // Taking the table away takes the whole reference away.
    await waehle(t('actions.contract.reference'), '');
    expect(onChange).toHaveBeenLastCalledWith({
      params: [{ key: 'kunde', type: 'text', reference: undefined }],
    });
    get.mockReset();
  });

  it('ein gespeicherter Verweis bleibt sichtbar, auch wenn die Tabellen nicht geladen sind', () => {
    zeige(
      createElement(ActionContractPanel, {
        config: graph([]),
        params: [
          { key: 'kunde', type: 'text', reference: { collection: 'kunden', display: 'name' } },
        ],
        requireConfirmation: false,
        onChange: vi.fn(),
      })
    );
    const tabelle = container.querySelector<HTMLSelectElement>(
      `select[aria-label="${t('actions.contract.reference')}"]`
    )!;
    expect(tabelle.value).toBe('kunden');
    const feld = container.querySelector<HTMLSelectElement>(
      `select[aria-label="${t('actions.contract.referenceDisplay')}"]`
    )!;
    expect(feld.value).toBe('name');
  });

  it('ohne App und ohne Verweis zeigt der Vertrag keine Verweis-Auswahl', () => {
    zeige(
      createElement(ActionContractPanel, {
        config: graph([]),
        params: [{ key: 'nr', type: 'text' }],
        requireConfirmation: false,
        onChange: vi.fn(),
      })
    );
    expect(
      container.querySelector(`select[aria-label="${t('actions.contract.reference')}"]`)
    ).toBeNull();
  });
});
