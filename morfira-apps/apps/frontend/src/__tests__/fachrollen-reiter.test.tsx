import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * Roles in the browser (ADR 0329):
 *
 * - `role_is` in UI rules knows the app's roles, which the page load brings along in the context —
 *   next to the sign-in's groups.
 * - The people dialog saves the **whole** list of a person's roles.
 * - The roles dialog creates custom roles with a level; for a base role the level is fixed
 *   and is not even sent along.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
  initReactI18next: { type: '3rdParty', init: () => undefined },
}));
vi.mock('@tanstack/react-query', () => ({
  useMutation: (o: { mutationFn: () => Promise<unknown>; onSuccess?: () => void }) => ({
    mutate: () => void o.mutationFn().then(() => o.onSuccess?.()),
    isPending: false,
  }),
  // The page list for the start page (ADR 0330) — irrelevant here.
  useQuery: () => ({ data: undefined }),
}));
const put = vi.fn((_path: string, _body: unknown) => Promise.resolve({}));
const post = vi.fn((_path: string, _body: unknown) => Promise.resolve({}));
const patch = vi.fn((_path: string, _body: unknown) => Promise.resolve({}));
vi.mock('../lib/api-client.js', () => ({ api: { put, post, patch } }));

const { evaluateCondition, rollenFuerRegeln } =
  await import('../features/page-viewer/ui-rule-eval.js');
const { default: PersonRolesDialog } = await import('../features/admin/roles/PersonRolesDialog.js');
const { default: RoleDialog } = await import('../features/admin/roles/RoleDialog.js');

const rolle = (
  id: number,
  name: string,
  level: 'viewer' | 'editor' | 'admin',
  builtin = false
) => ({
  id,
  name,
  label: null,
  level,
  builtin,
  startPage: null,
  members: [],
});
const ROLLEN = [rolle(1, 'viewer', 'viewer', true), rolle(4, 'geselle', 'editor')];

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  put.mockClear();
  post.mockClear();
  patch.mockClear();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const q = <T extends Element>(sel: string) => host.querySelector<T>(sel)!;
const absenden = async () => {
  await act(async () => {
    q<HTMLButtonElement>('[data-testid="account-dialog-submit"]').click();
  });
};
const tippen = (el: HTMLInputElement, wert: string) => {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    setter.call(el, wert);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
};

describe('role_is kennt die Fachrollen der App', () => {
  const env = (roles: string[]) => ({ elements: {}, roles, isAdmin: false, rowCounts: {} });
  const regel = { sourceRef: '', operator: 'role_is' as const, value: 'geselle' };

  it('Gruppen und Fachrollen zusammen, ohne Dopplung', () => {
    expect(rollenFuerRegeln(['user'], ['geselle', 'user'])).toEqual(['user', 'geselle']);
    expect(rollenFuerRegeln(undefined, undefined)).toEqual([]);
  });

  it('eine Fachrolle aus dem Kontext erfüllt role_is, ohne sie nicht', () => {
    expect(evaluateCondition(regel, env(rollenFuerRegeln(['user'], ['geselle'])))).toBe(true);
    expect(evaluateCondition(regel, env(rollenFuerRegeln(['user'], [])))).toBe(false);
  });
});

describe('Personen-Dialog', () => {
  it('speichert die ganze Liste der Fachrollen einer Person', async () => {
    const onDone = vi.fn();
    act(() =>
      root.render(
        createElement(PersonRolesDialog, {
          appId: 447,
          username: 'jan',
          current: ['viewer'],
          roles: ROLLEN,
          accounts: [],
          onDone,
          onClose: () => undefined,
        })
      )
    );
    act(() => q<HTMLInputElement>('[data-testid="person-role-geselle"]').click());
    await absenden();
    expect(put).toHaveBeenCalledWith('/api/apps/447/rollen/personen/jan', {
      rollen: ['viewer', 'geselle'],
    });
    expect(onDone).toHaveBeenCalled();
  });

  it('eine neue Person: Name eintippen; kein Gerät in den Vorschlägen', async () => {
    act(() =>
      root.render(
        createElement(PersonRolesDialog, {
          appId: 447,
          current: [],
          roles: ROLLEN,
          accounts: [
            { id: 1, login: 'eva', kind: 'person', displayName: 'Eva' },
            { id: 2, login: 'tablet', kind: 'geraet', displayName: 'Tablet' },
          ] as never,
          onDone: () => undefined,
          onClose: () => undefined,
        })
      )
    );
    const vorschlaege = [...host.querySelectorAll('datalist option')].map(
      (o) => (o as HTMLOptionElement).value
    );
    expect(vorschlaege).toEqual(['eva']);
    tippen(q('[data-testid="person-roles-username"]'), 'eva');
    act(() => q<HTMLInputElement>('[data-testid="person-role-geselle"]').click());
    await absenden();
    expect(put).toHaveBeenCalledWith('/api/apps/447/rollen/personen/eva', { rollen: ['geselle'] });
  });
});

describe('Rollen-Dialog', () => {
  it('legt eine eigene Fachrolle mit Stufe an', async () => {
    act(() =>
      root.render(
        createElement(RoleDialog, {
          appId: 447,
          seiten: [],
          onDone: () => undefined,
          onClose: () => undefined,
        })
      )
    );
    tippen(q('[data-testid="role-name"]'), 'Geselle');
    tippen(q('[data-testid="role-label"]'), 'Geselle');
    await absenden();
    expect(post).toHaveBeenCalledWith('/api/apps/447/rollen', {
      name: 'geselle',
      label: 'Geselle',
      level: 'editor',
    });
  });

  it('bei einer Grundrolle geht nur die Beschriftung mit', async () => {
    act(() =>
      root.render(
        createElement(RoleDialog, {
          appId: 447,
          seiten: [],
          role: ROLLEN[0]!,
          onDone: () => undefined,
          onClose: () => undefined,
        })
      )
    );
    expect(q<HTMLSelectElement>('[data-testid="role-level"]').disabled).toBe(true);
    expect(q<HTMLInputElement>('[data-testid="role-name"]').disabled).toBe(true);
    tippen(q('[data-testid="role-label"]'), 'Nur lesen');
    await absenden();
    expect(patch).toHaveBeenCalledWith('/api/apps/447/rollen/1', {
      label: 'Nur lesen',
      startPage: null,
    });
  });
});
