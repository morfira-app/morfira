import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import type { AuthUser } from '../../../stores/auth-store.js';

/**
 * “Passwort ändern” (Change password) under “Mein Konto” (My account) (ADR 0280) appears **only**
 * for local accounts. Dev login, SSO and LDAP have their password elsewhere — a button there led
 * to a 400 from the server.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: 'de', changeLanguage: vi.fn() },
  }),
  initReactI18next: { type: '3rdParty', init: () => undefined },
}));

// The dialog asks for accesses for the user's own agent (ADR 0423) — irrelevant here.
vi.mock('../../../lib/api-client.js', () => ({
  api: { get: vi.fn(() => Promise.reject(new Error('nicht gebraucht'))) },
}));

const { default: UserInfoModal } = await import('../UserInfoModal.js');
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLElement | undefined;
let root: Root | undefined;

function zeige(domain: string) {
  const user: AuthUser = {
    userId: 7,
    username: 'meister',
    displayName: 'Meister',
    domain,
    roles: [],
    isAdmin: false,
    isSuperAdmin: false,
  };
  container = document.createElement('div');
  document.body.appendChild(container);
  const r = createRoot(container);
  root = r;
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  act(() =>
    r.render(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(UserInfoModal, { user, onClose: vi.fn(), onLogout: vi.fn() })
      )
    )
  );
  return container;
}

afterEach(() => {
  const r = root;
  if (r) act(() => r.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
});

describe('Mein Konto — Passwort ändern', () => {
  it('erscheint für ein lokales Konto und öffnet das Formular', () => {
    const el = zeige('konten');
    const knopf = el.querySelector('[data-testid="user-password-change"]') as HTMLButtonElement;
    expect(knopf).not.toBeNull();
    act(() => knopf.click());
    expect(el.querySelector('[data-testid="password-change-form"]')).not.toBeNull();
    // Voluntary change: here the current password is asked for.
    expect(el.querySelector('[data-testid="password-current"]')).not.toBeNull();
  });

  it.each(['local', 'oidc', 'ldap'])('fehlt für Anmeldungen über „%s"', (domain) => {
    const el = zeige(domain);
    expect(el.querySelector('[data-testid="user-password-section"]')).toBeNull();
  });
});
