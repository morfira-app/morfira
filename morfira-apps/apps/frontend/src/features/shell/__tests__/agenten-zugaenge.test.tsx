import { describe, it, expect, vi, beforeAll, afterEach, beforeEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import type { AuthUser } from '../../../stores/auth-store.js';

/**
 * “Mein Konto” (My account) → Agents (ADR 0423): the tab appears only
 * if the operator allows personal accesses (or the person still has some); the token stands there
 * exactly once; without a grant the tab says why nothing works, instead of offering a form.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: 'de', changeLanguage: vi.fn() },
  }),
  initReactI18next: { type: '3rdParty', init: () => undefined },
}));

let stand: { erlaubt: boolean; bauen?: boolean; zugaenge: unknown[] } = {
  erlaubt: true,
  zugaenge: [],
};
const post = vi.fn();
vi.mock('../../../lib/api-client.js', () => ({
  api: {
    get: vi.fn(async () => ({ data: stand })),
    post: (...a: unknown[]) => post(...a),
    delete: vi.fn(async () => ({ data: { revoked: true } })),
  },
}));
vi.mock('../../shared/ConfirmProvider.js', () => ({ useConfirm: () => async () => true }));

const { default: UserInfoModal } = await import('../UserInfoModal.js');
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLElement | undefined;
let root: Root | undefined;

const user: AuthUser = {
  userId: 7,
  username: 'erika',
  displayName: 'Erika',
  domain: 'konten',
  roles: [],
  isAdmin: false,
  isSuperAdmin: false,
};

async function zeige() {
  container = document.createElement('div');
  document.body.appendChild(container);
  const r = createRoot(container);
  root = r;
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    r.render(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(UserInfoModal, { user, onClose: vi.fn(), onLogout: vi.fn() })
      )
    );
  });
  // The query resolves.
  await act(async () => {
    await new Promise((res) => setTimeout(res, 0));
  });
  return container;
}

function reiter(el: HTMLElement): HTMLButtonElement | undefined {
  return [...el.querySelectorAll('button')].find((b) => b.textContent === 'userMenu.tabs.agents');
}

beforeEach(() => {
  stand = { erlaubt: true, zugaenge: [] };
  post.mockReset();
});

afterEach(() => {
  const r = root;
  if (r) act(() => r.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
});

describe('Mein Konto — Zugang für den eigenen Agenten', () => {
  it('fehlt, solange der Betreiber es nicht erlaubt und keiner besteht', async () => {
    stand = { erlaubt: false, zugaenge: [] };
    const el = await zeige();
    expect(reiter(el)).toBeUndefined();
  });

  it('legt einen Zugang an und zeigt das Token genau einmal', async () => {
    post.mockResolvedValue({ data: { id: 3, name: 'Copilot', token: 'tok-123' } });
    const el = await zeige();
    const r = reiter(el);
    expect(r).toBeDefined();
    await act(async () => r!.click());
    const name = el.querySelector('[data-testid="agenten-name"]') as HTMLInputElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(name, 'Copilot');
      name.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      (el.querySelector('[data-testid="agenten-anlegen"]') as HTMLButtonElement).click();
    });
    expect(post).toHaveBeenCalledWith('/api/auth/agent-access', { name: 'Copilot', tage: 30 });
    expect(el.querySelector('[data-testid="agenten-token"]')?.textContent).toContain('tok-123');
  });

  it('sagt ohne Freigabe, warum nichts geht — bestehende Zugänge bleiben entziehbar', async () => {
    stand = {
      erlaubt: false,
      zugaenge: [
        {
          id: 4,
          name: 'Alt',
          expiresAt: new Date().toISOString(),
          lastUsedAt: null,
          revokedAt: null,
        },
      ],
    };
    const el = await zeige();
    await act(async () => reiter(el)!.click());
    expect(el.textContent).toContain('userMenu.agents.nichtErlaubt');
    expect(el.querySelector('[data-testid="agenten-anlegen"]')).toBeNull();
    expect(el.textContent).toContain('userMenu.agents.revoke');
  });

  it('„darf bauen“ nur, wenn der Server es anbietet (ADR 0427) — und dann mitgeschickt', async () => {
    const ohne = await zeige();
    await act(async () => reiter(ohne)!.click());
    expect(ohne.querySelector('[data-testid="agenten-bauen"]')).toBeNull();
    act(() => root!.unmount());
    container!.remove();

    stand = {
      erlaubt: true,
      bauen: true,
      zugaenge: [
        {
          id: 5,
          name: 'Claude Code',
          expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
          bauenBis: new Date(Date.now() + 7 * 86_400_000).toISOString(),
          lastUsedAt: null,
          revokedAt: null,
        },
      ],
    };
    post.mockResolvedValue({ data: { id: 6, name: 'Bauer', token: 'tok-9' } });
    const el = await zeige();
    await act(async () => reiter(el)!.click());
    expect(el.querySelector('[data-testid="agenten-baut"]')).not.toBeNull();
    const name = el.querySelector('[data-testid="agenten-name"]') as HTMLInputElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(name, 'Bauer');
      name.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () =>
      (el.querySelector('[data-testid="agenten-bauen"]') as HTMLInputElement).click()
    );
    await act(async () => {
      (el.querySelector('[data-testid="agenten-anlegen"]') as HTMLButtonElement).click();
    });
    expect(post).toHaveBeenCalledWith('/api/auth/agent-access', {
      name: 'Bauer',
      tage: 30,
      bauen: true,
    });
  });
});
