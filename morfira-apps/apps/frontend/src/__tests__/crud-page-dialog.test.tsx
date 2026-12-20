import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * GUARD for “Seite erzeugen” (create page; ADR 0261): the button no longer creates immediately but asks
 * for form, title, address and menu — and names pages that already show the table as a list.
 * Before, every click created another page with a timestamp address.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) =>
      opts && 'count' in opts ? `${key}:${String(opts['count'])}` : key,
  }),
}));
const navigate = vi.fn();
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => navigate }));

const get = vi.fn();
const post = vi.fn();
vi.mock('../lib/api-client.js', () => ({
  ApiClientError: class extends Error {},
  api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a) },
}));

const { default: CrudPageDialog } = await import('../features/admin/records/CrudPageDialog.js');

const URL = '/api/admin/apps/7/collections/ip_adressen/crud-page';

let root: Root | null = null;
let host: HTMLDivElement | null = null;
beforeEach(() => {
  navigate.mockReset();
  post.mockReset().mockResolvedValue({ data: { id: 500, slug: 'ip-adressen', form: 'list' } });
  get.mockReset().mockResolvedValue({
    data: { title: 'Ip adressen', slug: 'ip-adressen', existing: [] },
  });
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
});

async function mount(
  props: { appSlug?: string | undefined; onCreated?: (slug: string) => void } = {}
) {
  const onClose = vi.fn();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root!.render(
      createElement(
        QueryClientProvider,
        { client },
        createElement(CrudPageDialog, {
          appId: 7,
          appSlug: 'appSlug' in props ? props.appSlug : 'netz',
          collection: 'ip_adressen',
          onClose,
          ...(props.onCreated ? { onCreated: props.onCreated } : {}),
        })
      )
    );
  });
  await settle();
  const el = host;
  const byId = <T extends HTMLElement>(id: string) =>
    el.querySelector(`[data-testid="${id}"]`) as T | null;
  return { el, byId, onClose };
}

/** React Query reports results batched after a tick — wait that long. */
async function settle() {
  for (let i = 0; i < 3; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

/** Sets the value of a controlled input field so that React sees the change. */
function type(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function click(button: HTMLElement | null) {
  await act(async () => {
    button!.click();
  });
  await settle();
}

describe('CrudPageDialog', () => {
  it('belegt Titel und Adresse aus dem Vorschlag und erzeugt erst auf Knopfdruck', async () => {
    const p = await mount();
    expect(get).toHaveBeenCalledWith(URL);
    expect(p.byId<HTMLInputElement>('crud-page-title')!.value).toBe('Ip adressen');
    expect(p.byId<HTMLInputElement>('crud-page-slug')!.value).toBe('ip-adressen');
    // Opening alone creates nothing — that was the finding.
    expect(post).not.toHaveBeenCalled();

    await click(p.byId('crud-page-create'));
    expect(post).toHaveBeenCalledWith(URL, {
      form: 'list',
      title: 'Ip adressen',
      slug: 'ip-adressen',
      showInMenu: true,
    });
    expect(navigate).toHaveBeenCalledWith({
      to: '/$appSlug/$pageSlug',
      params: { appSlug: 'netz', pageSlug: 'ip-adressen' },
    });
  });

  it('schickt die gewählte Bauform und springt auf Wunsch in den Seiten-Editor', async () => {
    const p = await mount();
    await click(p.byId('crud-page-form-master-detail'));
    type(p.byId<HTMLInputElement>('crud-page-title')!, 'IP-Adressen');
    await click(p.byId('crud-page-create-edit'));
    expect(post).toHaveBeenCalledWith(URL, expect.objectContaining({ form: 'master-detail' }));
    expect(post.mock.calls[0]![1]).toMatchObject({ title: 'IP-Adressen' });
    expect(navigate).toHaveBeenCalledWith({
      to: '/$appSlug/page-builder/$pageId',
      params: { appSlug: 'netz', pageId: '500' },
    });
  });

  it('sperrt eine ungültige Adresse, bevor sie den Server erreicht', async () => {
    const p = await mount();
    type(p.byId<HTMLInputElement>('crud-page-slug')!, 'Mit Leerzeichen');
    expect(p.el.textContent).toContain('crudPage.slugInvalid');
    expect(p.byId<HTMLButtonElement>('crud-page-create')!.disabled).toBe(true);
  });

  it('nennt Seiten, die die Tabelle schon als Liste zeigen', async () => {
    get.mockResolvedValue({
      data: {
        title: 'Ip adressen',
        slug: 'ip-adressen-2',
        existing: [{ id: 3, slug: 'ip_adressen-crud-1791899656447', title: 'Ip_adressen' }],
      },
    });
    const p = await mount();
    const hint = p.byId('crud-page-existing');
    expect(hint?.textContent).toContain('crudPage.existing:1');
    expect(hint?.textContent).toContain('ip_adressen-crud-1791899656447');
    expect(p.byId<HTMLInputElement>('crud-page-slug')!.value).toBe('ip-adressen-2');
  });

  it('ohne App-Adresse meldet er das Ergebnis, statt zu springen', async () => {
    const onCreated = vi.fn();
    const p = await mount({ appSlug: undefined, onCreated });
    expect(p.byId('crud-page-create-edit')).toBeNull();
    await click(p.byId('crud-page-create'));
    expect(onCreated).toHaveBeenCalledWith('ip-adressen');
    expect(p.onClose).toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });
});
