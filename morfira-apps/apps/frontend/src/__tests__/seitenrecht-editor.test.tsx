import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * Page permission in the browser (ADR 0330):
 *
 * - “Sichtbar für” (visible to) on the page offers the app's role definitions — without the `admin` level, which
 *   sees every page anyway — and shows a name that no longer exists instead of letting it
 *   silently lock out.
 * - The roles dialog sets a role's start page from the app's pages.
 * - The start redirect follows the start page that the server names per person.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, o?: { name?: string }) => (o?.name ? `${key}:${o.name}` : key),
    i18n: { language: 'de' },
  }),
  initReactI18next: { type: '3rdParty', init: () => undefined },
}));

const ROLLEN = [
  {
    id: 1,
    name: 'viewer',
    label: null,
    level: 'viewer',
    builtin: true,
    startPage: null,
    members: [],
  },
  {
    id: 3,
    name: 'admin',
    label: null,
    level: 'admin',
    builtin: true,
    startPage: null,
    members: [],
  },
  {
    id: 4,
    name: 'geselle',
    label: 'Geselle',
    level: 'editor',
    builtin: false,
    startPage: null,
    members: [],
  },
  {
    id: 5,
    name: 'meister',
    label: 'Meister',
    level: 'admin',
    builtin: false,
    startPage: null,
    members: [],
  },
];
const SEITEN = [
  {
    id: 10,
    slug: 'baustelle',
    parent_id: null,
    meta: { title: 'Baustelle' },
    is_active: true,
    sort_order: 0,
  },
  {
    id: 11,
    slug: 'rechnungen',
    parent_id: null,
    meta: { title: 'Rechnungen' },
    is_active: true,
    sort_order: 1,
  },
];

vi.mock('@tanstack/react-query', () => ({
  useMutation: (o: { mutationFn: () => Promise<unknown>; onSuccess?: () => void }) => ({
    mutate: () => void o.mutationFn().then(() => o.onSuccess?.()),
    isPending: false,
  }),
  useQuery: (o: { queryKey: unknown[]; select?: (r: unknown) => unknown }) => {
    const roh =
      o.queryKey[0] === 'app-roles' ? { data: { rollen: ROLLEN, personen: [] } } : { data: SEITEN };
    return { data: o.select ? o.select(roh) : roh };
  },
}));
const post = vi.fn((_path: string, _body: unknown) => Promise.resolve({}));
const patch = vi.fn((_path: string, _body: unknown) => Promise.resolve({}));
vi.mock('../lib/api-client.js', () => ({ api: { post, patch } }));

/** The pages as the roles overview delivers them (ADR 0333). */
const SEITEN_RECHT = SEITEN.map((p) => ({
  id: p.id,
  slug: p.slug,
  title: p.meta.title,
  parentId: null,
  sortOrder: p.sort_order,
  isActive: true,
  showInMenu: true,
  roles: [],
  wirksam: null,
  geerbtVon: null,
  writeRoles: [],
  schreibWirksam: null,
  schreibGeerbtVon: null,
}));

const { PageRolesField } = await import('../features/page-editor/PageRolesField.js');
const { default: RoleDialog } = await import('../features/admin/roles/RoleDialog.js');
const { pickStartPage } = await import('../features/shell/start-page.js');

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  post.mockClear();
  patch.mockClear();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const q = <T extends Element>(sel: string) => host.querySelector<T>(sel);

describe('„Sichtbar für“ an der Seite', () => {
  const zeige = (value: string[] | undefined, onChange = vi.fn()) => {
    act(() => root.render(createElement(PageRolesField, { appId: 447, value, onChange })));
    return onChange;
  };

  it('bietet die Fachrollen ohne Verwalter-Stufe an', () => {
    zeige(undefined);
    expect(q('[data-testid="page-role-geselle"]')).not.toBeNull();
    expect(q('[data-testid="page-role-viewer"]')).not.toBeNull();
    expect(q('[data-testid="page-role-meister"]')).toBeNull();
    expect(q('[data-testid="page-role-admin"]')).toBeNull();
    expect(host.textContent).toContain('editor.sidebar.pageRolesHint');
  });

  it('ein Häkchen ergänzt die Liste, ein zweites nimmt es wieder weg', () => {
    const onChange = zeige(['viewer']);
    act(() => q<HTMLInputElement>('[data-testid="page-role-geselle"]')!.click());
    expect(onChange).toHaveBeenLastCalledWith(['viewer', 'geselle']);
    act(() => q<HTMLInputElement>('[data-testid="page-role-viewer"]')!.click());
    expect(onChange).toHaveBeenLastCalledWith([]);
    expect(host.textContent).toContain('editor.sidebar.pageRolesSetHint');
  });

  it('zeigt eine gelöschte Fachrolle, statt sie still sperren zu lassen', () => {
    const onChange = zeige(['buero']);
    expect(host.textContent).toContain('editor.sidebar.pageRoleUnknown:buero');
    act(() => host.querySelector<HTMLInputElement>('input[type="checkbox"]:checked')!.click());
    expect(onChange).toHaveBeenLastCalledWith([]);
  });
});

describe('Startseite einer Fachrolle', () => {
  const absenden = async () => {
    await act(async () => {
      q<HTMLButtonElement>('[data-testid="account-dialog-submit"]')!.click();
    });
  };
  const waehle = (wert: string) => {
    const sel = q<HTMLSelectElement>('[data-testid="role-start-page"]')!;
    act(() => {
      sel.value = wert;
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    });
  };

  it('bietet die Seiten der App an und speichert die gewählte', async () => {
    act(() =>
      root.render(
        createElement(RoleDialog, {
          appId: 447,
          seiten: SEITEN_RECHT,
          role: ROLLEN[2] as never,
          onDone: () => undefined,
          onClose: () => undefined,
        })
      )
    );
    const optionen = [...host.querySelectorAll('[data-testid="role-start-page"] option')].map(
      (o) => (o as HTMLOptionElement).value
    );
    expect(optionen).toEqual(['', 'baustelle', 'rechnungen']);
    waehle('baustelle');
    await absenden();
    expect(patch).toHaveBeenCalledWith('/api/apps/447/rollen/4', {
      label: 'Geselle',
      level: 'editor',
      startPage: 'baustelle',
    });
  });

  it('auch eine Grundrolle bekommt eine Startseite — ihre Stufe geht nicht mit', async () => {
    act(() =>
      root.render(
        createElement(RoleDialog, {
          appId: 447,
          seiten: SEITEN_RECHT,
          role: ROLLEN[0] as never,
          onDone: () => undefined,
          onClose: () => undefined,
        })
      )
    );
    waehle('rechnungen');
    await absenden();
    expect(patch).toHaveBeenCalledWith('/api/apps/447/rollen/1', {
      label: null,
      startPage: 'rechnungen',
    });
  });
});

describe('Startweiterleitung', () => {
  const nav = [
    {
      id: 10,
      slug: 'wochenabschluss',
      parentId: null,
      sortOrder: 0,
      meta: { title: 'W', pageType: 'standard' as const },
    },
    {
      id: 11,
      slug: 'baustelle',
      parentId: null,
      sortOrder: 1,
      meta: { title: 'B', pageType: 'standard' as const },
    },
  ];

  it('nimmt die Startseite des Servers, sonst die erste sichtbare Menüseite', () => {
    expect(pickStartPage('baustelle', nav)).toBe('baustelle');
    expect(pickStartPage(undefined, nav.slice(1))).toBe('baustelle');
  });
});
