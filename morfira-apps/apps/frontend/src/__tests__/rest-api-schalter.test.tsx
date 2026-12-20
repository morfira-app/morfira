import { describe, it, expect, vi, afterEach, beforeAll, beforeEach } from 'vitest';
import { createElement, act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
// i18n runs in the test on the default language (en).
import '../lib/i18n.js';

/**
 * ADR 0353 — a REST API that the assistant had created as a draft could not be switched on in the
 * administration: The row showed “Entwurf” (draft), and there was no button. Now every own row
 * carries the switch; switching off asks first, because data sources fail afterwards.
 * An inherited (instance-wide) row stays unchanged in the app — there is only the link there.
 */

const getMock = vi.fn();
const putMock = vi.fn();
const deleteMock = vi.fn();
vi.mock('../lib/api-client.js', () => ({
  api: { get: getMock, post: vi.fn(), put: putMock, delete: deleteMock },
}));
vi.mock('@tanstack/react-router', () => ({
  useParams: () => ({ appSlug: 'listen' }),
  Link: ({ children, ...rest }: { children: ReactNode }) => createElement('a', rest, children),
}));

const { AdminHttpConnectors } = await import('../features/admin/AdminHttpConnectors.js');
const { ConnectionScopeProvider } = await import('../features/admin/connections/scope.js');
const { ConfirmProvider } = await import('../features/shared/ConfirmProvider.js');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const zeile = (id: number, name: string, is_active: boolean, is_global = false) => ({
  id,
  name,
  config: { baseUrl: 'https://www.googleapis.com/books/v1', auth: { kind: 'none' } },
  secret_ref: null,
  is_active,
  is_global,
});

let container: HTMLElement;
let root: Root;

async function warten() {
  for (let i = 0; i < 3; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

async function zeige() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(
          ConfirmProvider,
          null,
          createElement(ConnectionScopeProvider, {
            global: false,
            children: createElement(AdminHttpConnectors),
          })
        )
      )
    );
  });
  await warten();
}

const schalter = (id: number) =>
  container.querySelector<HTMLButtonElement>(`[data-testid="http-connector-toggle-${id}"]`);

beforeEach(() => {
  putMock.mockReset().mockResolvedValue({ data: {} });
  deleteMock.mockReset().mockResolvedValue({ data: {} });
  getMock.mockReset().mockImplementation((pfad: string) => {
    if (pfad === '/api/apps')
      return Promise.resolve({ data: [{ id: 7, slug: 'listen', name: 'Listen' }] });
    if (pfad.endsWith('/http-connectors'))
      return Promise.resolve({
        data: [
          zeile(237, 'Google Books API', false),
          zeile(126, 'TMDb Bilder', true),
          zeile(4, 'Zentral', true, true),
        ],
      });
    return Promise.resolve({ data: [] });
  });
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = '';
});

describe('REST-API ein- und ausschalten', () => {
  it('ein Entwurf hat „Activate" und wird ohne Rückfrage eingeschaltet', async () => {
    await zeige();
    expect(container.textContent).toContain('Inactive');
    expect(schalter(237)?.textContent).toBe('Activate');
    await act(async () => schalter(237)!.click());
    await warten();
    expect(putMock).toHaveBeenCalledWith('/api/admin/http-connectors/237', { isActive: true });
  });

  it('eine aktive fragt vor dem Ausschalten nach', async () => {
    await zeige();
    expect(schalter(126)?.textContent).toBe('Deactivate');
    await act(async () => schalter(126)!.click());
    await warten();
    expect(putMock).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('Data sources and steps using it will fail');
    const bestaetigen = [...document.body.querySelectorAll('button')].filter(
      (b) => b.textContent === 'Deactivate' && b !== schalter(126)
    );
    await act(async () => bestaetigen.at(-1)!.click());
    await warten();
    expect(putMock).toHaveBeenCalledWith('/api/admin/http-connectors/126', { isActive: false });
  });

  it('eine geerbte instanzweite Zeile bekommt in der App keinen Schalter', async () => {
    await zeige();
    expect(schalter(4)).toBeNull();
  });
});

/**
 * ADR 0354 — “Löschen” (delete) on an already inactive entry visibly did nothing (the route only set
 * `is_active = false`). Now it really deletes; if the REST API is still needed, the
 * server refuses, and the row names the places where it is used, instead of staying silent.
 */
describe('REST-API löschen', () => {
  const loeschen = async (id: number) => {
    const knoepfe = () =>
      [...document.body.querySelectorAll('button')].filter((b) => b.textContent === 'Delete');
    const vorher = knoepfe();
    const zeilen = [...container.querySelectorAll('[data-testid^="http-connector-toggle-"]')];
    const index = zeilen.findIndex(
      (z) => z.getAttribute('data-testid') === `http-connector-toggle-${id}`
    );
    await act(async () => vorher[index]!.click());
    await warten();
    // The dialog's confirm button is the only new “Delete”.
    const bestaetigen = knoepfe().find((b) => !vorher.includes(b))!;
    await act(async () => bestaetigen.click());
    await warten();
  };

  it('löscht nach Rückfrage über die Löschroute', async () => {
    await zeige();
    await loeschen(237);
    expect(deleteMock).toHaveBeenCalledWith('/api/admin/http-connectors/237');
  });

  it('nennt die Fundorte, wenn der Server ablehnt', async () => {
    deleteMock.mockRejectedValue(
      Object.assign(new Error('still used'), {
        details: { usages: [{ art: 'element', name: 'buecher', seite: 'Suche', app: 'Listen' }] },
      })
    );
    await zeige();
    await loeschen(237);
    expect(container.textContent).toContain('is still used in 1 place(s)');
    expect(container.textContent).toContain('Element "buecher" on page "Suche" (Listen)');
  });
});
