import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { a11yFindings } from './a11y-pruefung.js';

/**
 * “Wer sieht welche Zeilen” in the tab “Struktur” (ADR 0625): show the saved rule, set it, remove it
 * explicitly, and the field follows renaming because the draft keeps it on the row. A reference
 * only counts when it points at the people table of the app.
 */

const SCHEMA: Record<string, unknown> = {
  collection: 'zeiten',
  fields: [
    { name: 'mitarbeiter', type: 'reference', reference: { collection: 'mitarbeitende' } },
    { name: 'projekt', type: 'reference', reference: { collection: 'projekte' } },
    { name: 'erfasst_von', type: 'text' },
    { name: 'stunden', type: 'number' },
  ],
};
const MIT_REGEL = { rowAccess: { see: { own: { field: 'mitarbeiter' }, roles: ['buero'] } } };
let geladen: Record<string, unknown> = {};
let personen: { collection: string; loginField: string } | undefined = {
  collection: 'mitarbeitende',
  loginField: 'benutzer',
};

const calls: Array<{ method: string; url: string; body?: unknown }> = [];
vi.mock('../lib/api-client.js', () => ({
  api: {
    get: vi.fn((url: string) => {
      calls.push({ method: 'GET', url });
      if (url.includes('/records/schemas'))
        return Promise.resolve({ data: [{ ...SCHEMA, ...geladen }] });
      if (url === '/api/admin/apps')
        return Promise.resolve({
          data: [{ id: 7, slug: 'z', name: 'Z', meta: personen ? { persons: personen } : {} }],
        });
      if (url.endsWith('/rollen'))
        return Promise.resolve({
          data: {
            rollen: [
              { id: 1, name: 'viewer', label: null, level: 'viewer', builtin: true, members: [] },
              { id: 2, name: 'admin', label: null, level: 'admin', builtin: true, members: [] },
              { id: 3, name: 'buero', label: 'Büro', level: 'viewer', builtin: false, members: [] },
              { id: 4, name: 'meister', label: null, level: 'editor', builtin: false, members: [] },
            ],
            personen: [],
            seiten: [],
            hinweise: [],
          },
        });
      return Promise.resolve({ data: [] });
    }),
    post: vi.fn((url: string, body: unknown) => {
      calls.push({ method: 'POST', url, body });
      return Promise.resolve({
        data: url.endsWith('/impact')
          ? { collection: 'zeiten', totalRecords: 3, changes: [], usages: [], impacts: [] }
          : {},
      });
    }),
    put: vi.fn((url: string, body: Record<string, unknown>) => {
      calls.push({ method: 'PUT', url, body });
      return Promise.resolve({ data: { collection: 'zeiten', ...body } });
    }),
  },
}));

const i18n = (await import('../lib/i18n.js')).default;
await i18n.changeLanguage('de');
const t = i18n.t.bind(i18n);
const StructureEditor = (await import('../features/admin/database/StructureEditor.js')).default;
const { ConfirmProvider } = await import('../features/shared/ConfirmProvider.js');

let root: Root | null = null;
let host: HTMLDivElement | null = null;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  calls.length = 0;
  personen = { collection: 'mitarbeitende', loginField: 'benutzer' };
});

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

async function flush() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

async function render() {
  host = document.createElement('div');
  document.body.appendChild(host);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  root = createRoot(host);
  await act(async () => {
    root!.render(
      createElement(
        QueryClientProvider,
        { client },
        createElement(ConfirmProvider, {
          children: createElement(StructureEditor, {
            appId: 7,
            collection: 'zeiten',
            recordCount: 3,
            onSaved: vi.fn(),
          }),
        })
      )
    );
  });
  await flush();
  await flush();
}

const q = <T extends Element = HTMLElement>(sel: string) => host!.querySelector<T>(sel);
const checkbox = (id: string) => q<HTMLInputElement>(`[data-testid="${id}"]`)!;
const feldwahl = () => q<HTMLSelectElement>('[data-testid="structure-row-access-field"]')!;
const rowOf = (name: string) =>
  [...host!.querySelectorAll<HTMLTableRowElement>('tr[data-row-id]')].find(
    (tr) => tr.cells[1]?.textContent === name
  )!;

function click(el: Element | null | undefined) {
  expect(el, 'Klickziel').toBeTruthy();
  act(() => {
    el!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

function type(el: HTMLInputElement, value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

function select(el: HTMLSelectElement, text: string) {
  const option = [...el.options].find((o) => o.textContent?.startsWith(text));
  expect(option, `Option ${text}`).toBeTruthy();
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(
      el,
      option!.value
    );
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

const buttonByText = (text: string) =>
  [...document.body.querySelectorAll('button')]
    .filter((b) => b.textContent?.trim() === text)
    .at(-1);

async function speichern() {
  click(q('[data-testid="structure-save"]'));
  await flush();
  click(buttonByText(t('schemaImpact.confirm')));
  await flush();
  return calls.find((c) => c.method === 'PUT')?.body as { rowAccess?: unknown };
}

describe('Wer sieht welche Zeilen — im Reiter „Struktur"', () => {
  it('zeigt die gespeicherte Regel und ihre Grenzen', async () => {
    geladen = MIT_REGEL;
    await render();
    expect(checkbox('structure-row-access-own').checked).toBe(true);
    expect(feldwahl().selectedOptions[0]?.textContent).toBe('mitarbeiter → mitarbeitende');
    expect(checkbox('structure-row-access-role-buero').checked).toBe(true);
    expect(checkbox('structure-row-access-role-meister').checked).toBe(false);
    // The manager sees everything anyway — no box for it.
    expect(q('[data-testid="structure-row-access-role-admin"]')).toBeNull();
    expect(q('[data-testid="structure-row-access-limits"]')?.textContent).toBe(
      t('database.structure.rowAccessLimits')
    );
  });

  it('bietet nur den Verweis auf die Personen-Tabelle und Textfelder an', async () => {
    geladen = {};
    await render();
    click(checkbox('structure-row-access-own'));
    const optionen = [...feldwahl().options].map((o) => o.textContent);
    expect(optionen).toEqual(['mitarbeiter → mitarbeitende', 'erfasst_von (Login)']);
  });

  it('ohne Personen-Tabelle bleibt das Textfeld mit dem Login, und der Hinweis sagt warum', async () => {
    geladen = {};
    personen = undefined;
    await render();
    expect(q('[data-testid="structure-row-access"]')?.textContent).toContain(
      t('database.structure.rowAccessNoPersons')
    );
    click(checkbox('structure-row-access-own'));
    expect([...feldwahl().options].map((o) => o.textContent)).toEqual(['erfasst_von (Login)']);
  });

  it('per Häkchen setzen und speichern', async () => {
    geladen = {};
    await render();
    click(checkbox('structure-row-access-own'));
    select(feldwahl(), 'erfasst_von');
    click(checkbox('structure-row-access-role-meister'));
    click(checkbox('structure-row-access-role-buero'));
    expect(q('[data-testid="structure-pending"]')?.textContent).toContain(
      t('database.structure.pendingTable')
    );
    const body = await speichern();
    expect(body.rowAccess).toEqual({
      see: { own: { field: 'erfasst_von' }, roles: ['buero', 'meister'] },
    });
  });

  it('das umbenannte Feld nimmt die Regel mit', async () => {
    geladen = MIT_REGEL;
    await render();
    click(rowOf('mitarbeiter'));
    type(q<HTMLInputElement>('[data-testid="structure-field-form"] input')!, 'person');
    const body = await speichern();
    expect(body.rowAccess).toEqual({ see: { own: { field: 'person' }, roles: ['buero'] } });
  });

  it('abwählen schickt die ausdrückliche Entfernung — sonst behielte der Server die Regel', async () => {
    geladen = MIT_REGEL;
    await render();
    click(checkbox('structure-row-access-own'));
    click(checkbox('structure-row-access-role-buero'));
    expect(q('[data-testid="structure-row-access-limits"]')).toBeNull();
    const body = await speichern();
    expect(body.rowAccess).toEqual({ see: {} });
  });

  it('hat keine Befunde der automatischen Barrierefreiheits-Prüfung', async () => {
    geladen = MIT_REGEL;
    await render();
    expect(await a11yFindings(q('[data-testid="structure-row-access"]')!)).toEqual([]);
  });
});

describe('Inheriting and changing apart from seeing (ADR 0628)', () => {
  it('offers references to other tables to inherit through, and saves the choice', async () => {
    geladen = {};
    await render();
    click(checkbox('structure-row-access-inherit'));
    const wahl = q<HTMLSelectElement>('[data-testid="structure-row-access-inherit-field"]')!;
    // Not the people table — “own rows” is the place for it.
    expect([...wahl.options].map((o) => o.textContent)).toEqual(['projekt → projekte']);
    const body = await speichern();
    expect(body.rowAccess).toEqual({ see: { inherit: { field: 'projekt' } } });
  });

  it('rules changing apart: everyone sees, only the own rows and the office change', async () => {
    geladen = {};
    await render();
    click(checkbox('structure-row-access-change'));
    click(checkbox('structure-row-access-change-own'));
    click(checkbox('structure-row-access-change-role-buero'));
    expect(q('[data-testid="structure-row-access-limits"]')).not.toBeNull();
    const body = await speichern();
    expect(body.rowAccess).toEqual({
      see: {},
      change: { own: { field: 'mitarbeiter' }, roles: ['buero'] },
    });
  });

  it('shows a saved rule with both places, and has no accessibility findings', async () => {
    geladen = {
      rowAccess: {
        see: { inherit: { field: 'projekt' } },
        change: { own: { field: 'erfasst_von' } },
      },
    };
    await render();
    expect(checkbox('structure-row-access-inherit').checked).toBe(true);
    expect(checkbox('structure-row-access-change').checked).toBe(true);
    expect(
      q<HTMLSelectElement>('[data-testid="structure-row-access-change-field"]')!.selectedOptions[0]
        ?.textContent
    ).toBe('erfasst_von (Login)');
    expect(await a11yFindings(q('[data-testid="structure-row-access"]')!)).toEqual([]);
  });
});
