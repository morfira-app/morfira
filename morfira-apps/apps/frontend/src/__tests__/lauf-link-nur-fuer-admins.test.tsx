import { describe, it, expect, vi, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';

vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn(), useParams: () => ({}) }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (k: string) => k }),
  initReactI18next: { type: '3rdParty', init: () => {} },
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { useAuthStore } = await import('../stores/auth-store.js');
const { useNotificationsStore } = await import('../features/notifications/notifications-store.js');
const { RunProgressToasts } = await import('../features/notifications/RunProgressToasts.js');

/**
 * Existing-data finding B3 (2026-11): A run's error toast linked everyone with “Lauf #… ansehen”
 * (view run #…) to the instance's monitoring (`/admin-global/operations`). A non-admin saw endless
 * “Laden…” (loading…) there, with 403s on `/api/admin/*` in the background. Only whoever may see the run gets the button.
 */
function nutzer(isAdmin: boolean) {
  return {
    userId: 1,
    username: isAdmin ? 'admin' : 'nutzer',
    displayName: '',
    domain: '',
    roles: [],
    isAdmin,
    isSuperAdmin: false,
  };
}

function knoepfe(isAdmin: boolean): string[] {
  useAuthStore.setState({ user: nutzer(isAdmin) });
  useNotificationsStore.setState({
    runs: { 5: { runId: 5, stepIndex: 1, status: 'error', error: 'kaputt' } },
  });
  const host = document.createElement('div');
  const root = createRoot(host);
  act(() => root.render(<RunProgressToasts />));
  const texte = [...host.querySelectorAll('button')].map((b) => b.textContent ?? '');
  act(() => root.unmount());
  return texte;
}

describe('„Lauf ansehen“ nur für Admins', () => {
  afterEach(() => {
    useNotificationsStore.setState({ runs: {} });
    useAuthStore.setState({ user: null });
  });

  it('ein Admin bekommt den Weg ins Monitoring', () => {
    expect(knoepfe(true)).toEqual(['notifications.runOpen', 'common.close']);
  });

  it('ein Nicht-Admin bekommt die Meldung und „Schließen“, aber keinen Weg ins Monitoring', () => {
    expect(knoepfe(false)).toEqual(['common.close']);
  });
});
