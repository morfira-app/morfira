import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * The “Konten” (accounts) tab (ADR 0280): list, create dialog, row actions.
 *
 * It pins down what the server enforces anyway, but the interface should not show only after a
 * 403: only a superadmin sees the superadmin checkbox; one's own account offers neither
 * locking nor deleting; locking asks via the one security prompt (rule 19d) and sends
 * only after the yes. And if `konten` is no active sign-in method at all, the page says so.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) =>
      opts && 'login' in opts ? `${key}:${String(opts['login'])}` : key,
    i18n: { language: 'de' },
  }),
}));
vi.mock('@tanstack/react-router', () => ({ useParams: () => ({}) }));

const getMock = vi.fn();
const patchMock = vi.fn();
const postMock = vi.fn();
const deleteMock = vi.fn();
vi.mock('../../../../lib/api-client.js', () => ({
  api: { get: getMock, post: postMock, put: vi.fn(), patch: patchMock, delete: deleteMock },
  ApiClientError: class extends Error {},
}));

const { useAuthStore } = await import('../../../../stores/auth-store.js');
const { default: AdminAccounts } = await import('../AdminAccounts.js');
const { ConfirmProvider } = await import('../../../shared/ConfirmProvider.js');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const KONTO = {
  isAdmin: false,
  isSuperAdmin: false,
  locked: false,
  mustChangePassword: false,
  lastLoginAt: null,
  passwordChangedAt: null,
  createdBy: 'chef',
  createdAt: '2026-10-01T08:00:00Z',
};
const KONTEN = [
  { ...KONTO, id: 1, login: 'chef', displayName: 'Die Chefin', isAdmin: true, isSuperAdmin: true },
  {
    ...KONTO,
    id: 2,
    login: 'geselle',
    displayName: 'Geselle',
    mustChangePassword: true,
    lastLoginAt: '2026-10-14T07:30:00Z',
  },
];

const fetchMock = vi.fn();
let container: HTMLElement;
let root: Root;

async function warte() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

async function zeige(
  ich: { username: string; isSuperAdmin: boolean },
  providers: string[] = ['local', 'konten']
) {
  useAuthStore.setState({
    token: 'x.y.z',
    user: {
      userId: 1,
      username: ich.username,
      displayName: ich.username,
      domain: 'konten',
      roles: [],
      isAdmin: true,
      isSuperAdmin: ich.isSuperAdmin,
    },
  });
  fetchMock.mockReset().mockResolvedValue({
    ok: true,
    json: () =>
      Promise.resolve({
        data: {
          providers: providers.map((type) => ({
            type,
            label: type,
            passwordLogin: true,
            redirectLogin: false,
          })),
        },
      }),
  });
  vi.stubGlobal('fetch', fetchMock);
  getMock.mockReset().mockResolvedValue({ data: KONTEN });
  patchMock.mockReset().mockResolvedValue({ data: KONTEN[1] });

  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(ConfirmProvider, null, createElement(AdminAccounts))
      )
    );
  });
  await warte();
}

async function klick(el: Element | null | undefined) {
  if (!el) throw new Error('Element fehlt');
  await act(async () => {
    (el as HTMLElement).click();
    await new Promise((r) => setTimeout(r, 0));
  });
}

const q = (sel: string) => document.querySelector(sel);

beforeEach(() => {
  postMock.mockReset();
  deleteMock.mockReset();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe('Reiter „Konten"', () => {
  it('listet die Konten mit Stufe und Status', async () => {
    await zeige({ username: 'chef', isSuperAdmin: true });
    expect(getMock).toHaveBeenCalledWith('/api/admin/konten');
    const text = container.textContent ?? '';
    expect(text).toContain('chef');
    expect(text).toContain('geselle');
    expect(text).toContain('accounts.levelSuperAdmin');
    expect(text).toContain('accounts.statusMustChange');
  });

  it('zeigt das Superadmin-Häkchen beim Anlegen nur einem Superadmin', async () => {
    await zeige({ username: 'buero', isSuperAdmin: false });
    await klick(q('[data-testid="account-create"]'));
    expect(q('[data-testid="account-is-admin"]')).not.toBeNull();
    expect(q('[data-testid="account-is-superadmin"]')).toBeNull();
    act(() => root.unmount());
    container.remove();

    await zeige({ username: 'chef', isSuperAdmin: true });
    await klick(q('[data-testid="account-create"]'));
    expect(q('[data-testid="account-is-superadmin"]')).not.toBeNull();
  });

  it('Sperren fragt erst nach und sendet erst nach dem Ja', async () => {
    await zeige({ username: 'chef', isSuperAdmin: true });
    await klick(q('[data-testid="account-lock-geselle"]'));

    const dialog = q('[role="dialog"]');
    expect(dialog?.textContent).toContain('accounts.lockConfirm:geselle');
    expect(patchMock).not.toHaveBeenCalled();

    const ja = [...(dialog?.querySelectorAll('button') ?? [])].find(
      (b) => b.textContent === 'accounts.lock'
    );
    await klick(ja);
    expect(patchMock).toHaveBeenCalledWith('/api/admin/konten/2', { locked: true });
  });

  it('bietet am eigenen Konto weder Sperren noch Löschen an', async () => {
    await zeige({ username: 'chef', isSuperAdmin: true });
    expect(q('[data-testid="account-lock-chef"]')).toBeNull();
    expect(q('[data-testid="account-delete-chef"]')).toBeNull();
    expect(q('[data-testid="account-lock-geselle"]')).not.toBeNull();
  });

  it('graut für Nicht-Superadmins die Taten an einem Superadmin-Konto aus', async () => {
    await zeige({ username: 'buero', isSuperAdmin: false });
    expect((q('[data-testid="account-lock-chef"]') as HTMLButtonElement).disabled).toBe(true);
    expect((q('[data-testid="account-delete-chef"]') as HTMLButtonElement).disabled).toBe(true);
    expect((q('[data-testid="account-lock-geselle"]') as HTMLButtonElement).disabled).toBe(false);
  });

  it('weist darauf hin, wenn die Konten-Anmeldung nicht eingeschaltet ist', async () => {
    await zeige({ username: 'chef', isSuperAdmin: true }, ['local']);
    expect(q('[data-testid="accounts-provider-off"]')).not.toBeNull();
    act(() => root.unmount());
    container.remove();

    await zeige({ username: 'chef', isSuperAdmin: true }, ['local', 'konten']);
    expect(q('[data-testid="accounts-provider-off"]')).toBeNull();
  });

  it('Prüfliste: was an der Person hängt — und die Rückfrage beim Sperren warnt (ADR 0573)', async () => {
    await zeige({ username: 'chef', isSuperAdmin: true });
    const liste = {
      login: 'geselle',
      offen: 1,
      ohneCore: false,
      punkte: [
        {
          art: 'workflows',
          umhaengen: true,
          anzahl: 1,
          eintraege: [{ id: '5', name: 'Mahnlauf', zusatz: 'cron' }],
        },
        { art: 'routinen', umhaengen: false, anzahl: 2, eintraege: [] },
      ],
    };
    getMock.mockImplementation(async (pfad: string) =>
      pfad.endsWith('/pruefliste') ? { data: liste } : { data: KONTEN }
    );
    await klick(q('[data-testid="account-pruefliste-geselle"]'));
    await warte();
    const dialog = q('[role="dialog"]');
    expect(getMock).toHaveBeenCalledWith('/api/admin/konten/2/pruefliste');
    expect(dialog?.textContent).toContain('Mahnlauf');
    expect(q('[data-testid="pruefliste-routinen"]')).not.toBeNull();
    const fertig = [...(dialog?.querySelectorAll('button') ?? [])].find(
      (b) => b.textContent === 'accounts.pruefliste.fertig'
    );
    await klick(fertig);

    await klick(q('[data-testid="account-lock-geselle"]'));
    await warte();
    expect(q('[role="dialog"]')?.textContent).toContain('accounts.pruefliste.warnung');
  });
});
