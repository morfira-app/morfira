import { describe, it, expect, afterEach, beforeAll } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { a11yFindings } from './a11y-pruefung.js';

/**
 * The row rules in the overview of rights (ADR 0629): one line per protected table — own, inherited,
 * roles that see, and who changes — readable without opening the table.
 */

const i18n = (await import('../lib/i18n.js')).default;
await i18n.changeLanguage('de');
const t = i18n.t.bind(i18n);
const { RowRightsList } = await import('../features/admin/roles/RowRightsList.js');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root | null = null;
let host: HTMLDivElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
});

const ROLLEN = [
  { id: 3, name: 'buero', label: 'Büro', level: 'viewer', builtin: false, members: [] },
] as never;

function zeige(zeilen: unknown[]) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() =>
    root!.render(createElement(RowRightsList, { zeilen: zeilen as never, rollen: ROLLEN }))
  );
}

describe('Row rules in the overview of rights (ADR 0629)', () => {
  it('names own, inherited, the roles that see — and who changes', () => {
    zeige([
      {
        collection: 'zeiten',
        rowAccess: { see: { own: { field: 'mitarbeiter' }, roles: ['buero'] } },
      },
      { collection: 'aufgaben', rowAccess: { see: { inherit: { field: 'projekt' } } } },
      {
        collection: 'plan',
        rowAccess: { see: {}, change: { own: { field: 'wer' }, roles: ['buero'] } },
      },
    ]);
    const zeile = (c: string) =>
      host!.querySelector(`[data-testid="row-rights-${c}"]`)?.textContent;
    expect(zeile('zeiten')).toBe(
      `zeiten: ${t('roles.rows.own', { field: 'mitarbeiter' })}; ${t('roles.rows.rolesSee', { roles: 'Büro' })}`
    );
    expect(zeile('aufgaben')).toContain(t('roles.rows.inherit', { field: 'projekt' }));
    expect(zeile('plan')).toContain(t('roles.rows.everyone'));
    expect(zeile('plan')).toContain(t('roles.rows.rolesChange', { roles: 'Büro' }));
  });

  it('shows nothing without a rule', () => {
    zeige([]);
    expect(host!.querySelector('[data-testid="row-rights"]')).toBeNull();
  });

  it('has no findings of the automatic accessibility check', async () => {
    zeige([{ collection: 'zeiten', rowAccess: { see: { own: { field: 'mitarbeiter' } } } }]);
    expect(await a11yFindings(host!.querySelector('[data-testid="row-rights"]')!)).toEqual([]);
  });
});
