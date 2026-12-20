import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * ADR 0254 in the administration: The write permission `actions:invoke` exists only with explicitly
 * chosen apps, and the operator sees the action calls of the accesses together with data changes —
 * and takes them back via their route, only after the follow-up question.
 */

const { post, get } = vi.hoisted(() => ({ post: vi.fn(), get: vi.fn() }));
vi.mock('../lib/api-client.js', () => ({
  api: { post, get, delete: vi.fn(), put: vi.fn() },
  ApiClientError: class extends Error {},
}));
vi.mock('@tanstack/react-router', () => ({ useParams: () => ({}), Link: () => null }));

import '../lib/i18n.js';
import i18n from 'i18next';
import { AdminMcpClients, mcpClientRequest } from '../features/admin/AdminMcpClients.js';
import { ConfirmProvider } from '../features/shared/ConfirmProvider.js';

const t = i18n.t.bind(i18n);

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLElement | undefined;
let root: Root | undefined;

afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
});

const warte = () => act(async () => new Promise((r) => setTimeout(r, 0)));
const knopf = (label: string) =>
  [...document.querySelectorAll('button')].filter((b) => b.textContent === label);

describe('mcpClientRequest — Aktionen nur mit ausdrücklichen Apps', () => {
  const basis = { name: 'crm', scopes: ['actions:invoke' as const], expiresOn: '' };

  it('„alle freigegebenen Apps" mit actions:invoke ergibt keinen Anfragekörper', () => {
    expect(mcpClientRequest({ ...basis, appIds: [], allApps: true })).toBeNull();
  });

  it('mit gewählten Apps reist der Scope mit', () => {
    expect(mcpClientRequest({ ...basis, appIds: [3], allApps: false })).toMatchObject({
      scopes: ['actions:invoke'],
      appIds: [3],
    });
  });
});

describe('mcpClientRequest — an eine Fachrolle gebunden (ADR 0331)', () => {
  const basis = { name: 'baustelle', appIds: [3], allApps: false, expiresOn: '' };

  it('nimmt die Fachrolle mit, klein geschrieben', () => {
    expect(
      mcpClientRequest({ ...basis, scopes: ['actions:invoke'], fachrolle: ' Geselle ' })
    ).toMatchObject({ scopes: ['actions:invoke'], fachrolle: 'geselle' });
  });

  it('gebunden nur mit actions:invoke — sonst kein Anfragekörper', () => {
    expect(
      mcpClientRequest({
        ...basis,
        scopes: ['actions:invoke', 'records:read'],
        fachrolle: 'geselle',
      })
    ).toBeNull();
  });

  it('ohne Fachrolle bleibt der Körper wie bisher', () => {
    expect(
      mcpClientRequest({ ...basis, scopes: ['records:read'], fachrolle: '' })
    ).not.toHaveProperty('fachrolle');
  });
});

describe('Aktionsaufrufe der Zugänge', () => {
  const posten = [{ collection: 'rechnungen', recordKey: 'R-1', ergebnis: 'wiederherstellen' }];

  it('listet den Lauf mit Zugang, Aktion und Bilanz und nimmt ihn über die Admin-Route zurück', async () => {
    get.mockReset().mockImplementation(async (url: string) => {
      if (url === '/api/admin/mcp-clients/runs') {
        return {
          data: [
            {
              runId: 88,
              appId: 5,
              traeger: 'mcp:crm-team#7',
              action: 'Bezahlt setzen',
              ok: true,
              error: null,
              startedAt: '2026-10-10T12:00:00.000Z',
              dataChanges: {
                datensaetze: 1,
                tabellen: [{ collection: 'rechnungen', datensaetze: 1 }],
              },
            },
          ],
        };
      }
      if (url === '/api/apps') return { data: [{ id: 5, name: 'Elektro', slug: 'elektro' }] };
      if (url === '/api/admin/ai-runs/88/data-rollback') return { data: posten };
      return { data: [] };
    });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    container = document.createElement('div');
    document.body.appendChild(container);
    const r = createRoot(container);
    root = r;
    act(() =>
      r.render(
        createElement(
          QueryClientProvider,
          { client: qc },
          createElement(ConfirmProvider, null, createElement(AdminMcpClients))
        )
      )
    );
    await warte();
    await warte();

    const zeile = container!.querySelector('[data-testid="mcp-run"]');
    expect(zeile?.textContent).toContain('crm-team');
    expect(zeile?.textContent).not.toContain('#7');
    expect(zeile?.textContent).toContain('Elektro');
    expect(zeile?.textContent).toContain('Bezahlt setzen');
    expect(zeile?.textContent).toContain(
      t('ai.build.dataRecords', { count: 1, tables: 'rechnungen' })
    );

    post.mockReset().mockResolvedValue({ data: posten });
    await act(async () => knopf(t('ai.build.dataRollback'))[0]!.click());
    await warte();
    expect(post).not.toHaveBeenCalled();
    await act(async () => knopf(t('ai.build.dataRollback')).at(-1)!.click());
    await warte();
    expect(post).toHaveBeenCalledWith('/api/admin/ai-runs/88/data-rollback', {});
    expect(container!.textContent).toContain(t('ai.build.dataRolledBack', { count: 1 }));
  });
});

describe('Entziehen bleibt erreichbar (B17, Spike V16)', () => {
  // Live 2026-11-10: The table was 1400 px wide, its frame 896 px (`max-w-4xl`) — “Entziehen” (revoke)
  // stood outside on the right, the scrollbar only at the foot of a long list. An admin found no
  // way to revoke an in-house access. The table now adapts to the width (`fitColumns`).
  it('die Zugangstabelle füllt ihren Rahmen statt über ihn hinauszuwachsen', async () => {
    get.mockReset().mockImplementation(async (url: string) => {
      if (url === '/api/admin/mcp-clients') {
        return {
          data: [
            {
              id: 29,
              name: 'Test',
              scopes: ['sources:read', 'records:read', 'connectors:read', 'actions:invoke'],
              appIds: [5],
              fachrolle: null,
              verantwortlich: 'admin',
              besitzer: null,
              bauenBis: null,
              isActive: true,
              expiresAt: '2026-11-10T22:59:59.000Z',
              lastUsedAt: null,
              createdAt: '2026-11-10T21:05:05.909Z',
              revokedAt: null,
            },
          ],
        };
      }
      if (url === '/api/apps') return { data: [{ id: 5, name: 'Elektro', slug: 'elektro' }] };
      return { data: [] };
    });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    container = document.createElement('div');
    document.body.appendChild(container);
    const r = createRoot(container);
    root = r;
    act(() =>
      r.render(
        createElement(
          QueryClientProvider,
          { client: qc },
          createElement(ConfirmProvider, null, createElement(AdminMcpClients))
        )
      )
    );
    await warte();
    await warte();

    const tabelle = [...container.querySelectorAll('table')].find((x) =>
      (x.querySelector('thead')?.textContent ?? '').includes(t('mcpClients.verantwortlich'))
    );
    expect(tabelle).toBeDefined();
    expect(tabelle!.className).toContain('w-full');
    expect(tabelle!.className).toContain('table-fixed');
    // Next to revoking only “all rows” for an access without a person (ADR 0627, E9).
    expect([...tabelle!.querySelectorAll('button')].map((b) => b.textContent)).toEqual([
      t('mcpClients.alleZeilenGeben'),
      t('mcpClients.revoke'),
    ]);
  });
});
