import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
// i18n runs in the test on the default language (en) — what is checked is the behavior, not the translation.
import '../lib/i18n.js';

/**
 * “Löschen” (delete) on a template asks first — checked on the **click**, not on the source text.
 *
 * While walking through the gallery on a fresh VM the
 * button deleted a template immediately. A shipped template comes from a migration and does not come back by
 * itself afterwards; a misclick next to “App anlegen” (create app) therefore cost it for good. The same applied to the
 * “✕” on the administration page “Vorlagen” (templates).
 */

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), delete: vi.fn() }));
vi.mock('../lib/api-client.js', () => ({ api }));
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn(), useParams: () => ({}) }));
vi.mock('../stores/auth-store.js', () => ({
  useAuthStore: (sel: (s: { user: { isAdmin: boolean } }) => unknown) =>
    sel({ user: { isAdmin: true } }),
}));
const { default: TemplateGallery } =
  await import('../features/admin/template-gallery/TemplateGallery.js');
const { AdminTemplates } = await import('../features/admin/AdminTemplates.js');
const { ConfirmProvider } = await import('../features/shared/ConfirmProvider.js');

const vorlage = {
  id: 7,
  name: 'Urlaubsantrag',
  description: null,
  category: 'HR',
  created_by: null,
  preview: null,
};

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLElement;
let root: Root;

beforeEach(() => {
  api.get.mockImplementation((url: string) =>
    Promise.resolve({ data: url === '/api/admin/app-templates' ? [vorlage] : [] })
  );
  api.delete.mockResolvedValue(undefined);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.clearAllMocks();
});

async function mount(seite: 'galerie' | 'verwaltung') {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root.render(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(
          ConfirmProvider,
          null,
          createElement(seite === 'galerie' ? TemplateGallery : AdminTemplates)
        )
      )
    );
  });
  // The list arrives asynchronously; wait until the template is in the DOM.
  for (let i = 0; i < 20 && !container.textContent?.includes(vorlage.name); i++) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  expect(container.textContent).toContain(vorlage.name);
}

const dialog = () => container.querySelector('[role="dialog"]');
const knopf = (wurzel: Element | null, text: string) =>
  [...(wurzel?.querySelectorAll('button') ?? [])].find(
    (b) => b.textContent?.trim() === text || b.getAttribute('aria-label') === text
  );
const klick = async (el: Element | undefined) => {
  expect(el).toBeTruthy();
  await act(async () => {
    el!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
};

describe.each(['galerie', 'verwaltung'] as const)('Vorlage löschen (%s)', (seite) => {
  it('fragt erst nach und löscht beim Abbrechen nichts', async () => {
    await mount(seite);
    await klick(knopf(container, 'Delete'));
    expect(dialog()?.textContent).toContain(vorlage.name);
    expect(api.delete).not.toHaveBeenCalled();

    await klick(knopf(dialog(), 'Cancel'));
    expect(dialog()).toBeNull();
    expect(api.delete).not.toHaveBeenCalled();
  });

  it('löscht erst nach der Bestätigung', async () => {
    await mount(seite);
    await klick(knopf(container, 'Delete'));
    await klick(knopf(dialog(), 'Delete'));
    expect(api.delete).toHaveBeenCalledExactlyOnceWith(`/api/admin/app-templates/${vorlage.id}`);
  });
});
