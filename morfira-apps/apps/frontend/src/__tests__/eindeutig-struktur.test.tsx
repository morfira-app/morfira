import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * Unique combinations in the tab “Struktur” (structure; ADR 0302): displayed, created via checkmark, removed,
 * saved via the impact check — and a combination follows the renaming of a field,
 * because in the draft it hangs on the row, not on the name.
 */

const SCHEMA = {
  collection: 'zeiten',
  fields: [
    { name: 'mitarbeiter', type: 'text', label: 'Mitarbeiter' },
    { name: 'datum', type: 'date', label: 'Datum' },
    { name: 'auftrag', type: 'text', label: 'Auftrag' },
  ],
  uniqueGroups: [{ fields: ['mitarbeiter', 'datum', 'auftrag'] }],
};
/** What the impact check reports — set per case. */
const impactAntwort: { impacts: unknown[] } = { impacts: [] };

const calls: Array<{ method: string; url: string; body?: unknown }> = [];
vi.mock('../lib/api-client.js', () => ({
  api: {
    get: vi.fn((url: string) => {
      calls.push({ method: 'GET', url });
      return Promise.resolve({ data: url.includes('/records/schemas') ? [SCHEMA] : [] });
    }),
    post: vi.fn((url: string, body: unknown) => {
      calls.push({ method: 'POST', url, body });
      return Promise.resolve({
        data: url.endsWith('/impact')
          ? { collection: 'zeiten', totalRecords: 3, changes: [], usages: [], ...impactAntwort }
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
const onSaved = vi.fn();
const onDirtyChange = vi.fn();

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  calls.length = 0;
  impactAntwort.impacts = [];
  onSaved.mockClear();
  onDirtyChange.mockClear();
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
            onSaved,
            onDirtyChange,
          }),
        })
      )
    );
  });
  await flush();
}

const q = <T extends Element = HTMLElement>(sel: string) => host!.querySelector<T>(sel);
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

function type(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto =
    el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  act(() => {
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

/** The last button with this text — a dialog lies above the page and stands last in the DOM. */
const buttonByText = (text: string) =>
  [...document.body.querySelectorAll('button')]
    .filter((b) => b.textContent?.trim() === text)
    .at(-1);

async function speichern() {
  click(q('[data-testid="structure-save"]'));
  await flush();
  click(buttonByText(t('schemaImpact.confirm')));
  await flush();
  const put = calls.find((c) => c.method === 'PUT');
  return put?.body as { uniqueGroups?: Array<{ fields: string[] }>; fields: unknown[] };
}

describe('Eindeutige Kombinationen im Reiter „Struktur"', () => {
  it('zeigt die gespeicherte Kombination', async () => {
    await render();
    const gruppen = [...host!.querySelectorAll('[data-testid="structure-unique-group"]')];
    expect(gruppen.map((g) => g.textContent)).toEqual(['mitarbeiter + datum + auftrag']);
  });

  it('eine Kombination per Häkchen anlegen und speichern', async () => {
    await render();
    const anlegen = q<HTMLButtonElement>('[data-testid="structure-unique-add"]')!;
    expect(anlegen.disabled).toBe(true);
    click(q('[data-testid="structure-unique-pick-mitarbeiter"]'));
    expect(anlegen.disabled).toBe(true);
    click(q('[data-testid="structure-unique-pick-datum"]'));
    expect(anlegen.disabled).toBe(false);
    click(anlegen);
    expect(q('[data-testid="structure-pending"]')?.textContent).toContain(
      t('database.structure.pendingTable')
    );
    const body = await speichern();
    expect(body.uniqueGroups).toEqual([
      { fields: ['mitarbeiter', 'datum', 'auftrag'] },
      { fields: ['mitarbeiter', 'datum'] },
    ]);
  });

  it('entfernen schickt die Kombination nicht mehr mit', async () => {
    await render();
    click(q('[data-testid="structure-unique-group"] button'));
    const body = await speichern();
    expect(body.uniqueGroups).toBeUndefined();
  });

  it('ein umbenanntes Feld nimmt die Kombination mit', async () => {
    await render();
    click(rowOf('auftrag'));
    type(q<HTMLInputElement>('[data-testid="structure-field-form"] input')!, 'job');
    expect(
      [...host!.querySelectorAll('[data-testid="structure-unique-group"]')].map(
        (g) => g.textContent
      )
    ).toEqual(['mitarbeiter + datum + job']);
    const body = await speichern();
    expect(body.uniqueGroups).toEqual([{ fields: ['mitarbeiter', 'datum', 'job'] }]);
  });
});
