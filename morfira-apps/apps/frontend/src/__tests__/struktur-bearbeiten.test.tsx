import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * The “Struktur” (structure) tab edits the data model itself (ADR 0264). Checked by clicking, against the
 * endpoints the dialog also uses: expand a field, add a selection value, see what is open,
 * save via the impact check — and afterwards nothing is open.
 */

const SCHEMA = {
  collection: 'ip_adressen',
  fields: [
    { name: 'ip_adresse', type: 'text', label: 'IP-Adresse' },
    { name: 'bereich', type: 'select', label: 'Bereich', options: ['Server', 'Telefone'] },
    { name: 'bemerkung', type: 'text', label: 'Bemerkung' },
  ],
};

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
          ? { collection: 'ip_adressen', totalRecords: 3, changes: [], impacts: [], usages: [] }
          : {},
      });
    }),
    put: vi.fn((url: string, body: Record<string, unknown>) => {
      calls.push({ method: 'PUT', url, body });
      return Promise.resolve({ data: { collection: 'ip_adressen', ...body } });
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
            collection: 'ip_adressen',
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

function enter(el: Element) {
  act(() => {
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
}

/** The last button with this text — a dialog lies above the page and sits at the back of the DOM. */
const buttonByText = (text: string) =>
  [...document.body.querySelectorAll('button')]
    .filter((b) => b.textContent?.trim() === text)
    .at(-1);

describe('Reiter „Struktur" bearbeitet das Datenmodell', () => {
  it('zeigt die Felder und klappt ein Feld mit seinen Auswahlwerten als Liste auf', async () => {
    await render();
    expect(rowOf('bereich').textContent).toContain(t('database.ruleOptions', { count: 2 }));
    expect(q('[data-testid="structure-pending"]')).toBeNull();
    click(rowOf('bereich'));
    const list = q('[data-testid="schema-option-list"]');
    expect(list).toBeTruthy();
    const werte = [...list!.querySelectorAll<HTMLInputElement>('li input')].map((i) => i.value);
    expect(werte).toEqual(['Server', 'Telefone']);
  });

  it('ein neuer Auswahlwert markiert das Feld und gilt erst nach der Auswirkungs-Prüfung', async () => {
    await render();
    click(rowOf('bereich'));
    const neu = q<HTMLTextAreaElement>('[data-testid="schema-option-list"] textarea')!;
    type(neu, 'Kameras');
    enter(neu);

    expect(q('[data-testid="structure-status-changed"]')).toBeTruthy();
    expect(q('[data-testid="structure-pending"]')?.textContent).toContain(
      t('database.structure.pendingChanged', { count: 1 })
    );
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);

    click(q('[data-testid="structure-save"]'));
    await flush();
    expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/impact'))).toBe(true);
    expect(calls.some((c) => c.method === 'PUT')).toBe(false);

    click(buttonByText(t('schemaImpact.confirm')));
    await flush();
    const put = calls.find((c) => c.method === 'PUT');
    expect(put?.url).toBe('/api/admin/apps/7/records/schemas/ip_adressen');
    const fields = (put?.body as { fields: Array<{ name: string; options?: string[] }> }).fields;
    expect(fields.find((f) => f.name === 'bereich')?.options).toEqual([
      'Server',
      'Telefone',
      'Kameras',
    ]);
    expect(onSaved).toHaveBeenCalledWith('ip_adressen');
    // The saved state is the new comparison point: nothing open anymore.
    expect(q('[data-testid="structure-pending"]')).toBeNull();
    expect(q('[data-testid="structure-status-changed"]')).toBeNull();
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);
  });

  it('Umbenennen reist als Umbenennung, nicht als Entfernen und Neuanlegen', async () => {
    await render();
    click(rowOf('bemerkung'));
    const name = q<HTMLInputElement>('[data-testid="structure-field-form"] input')!;
    type(name, 'notiz');
    expect(q('[data-testid="structure-field-form"]')?.textContent).toContain(
      t('database.structure.renamedFrom', { from: 'bemerkung' })
    );
    click(q('[data-testid="structure-save"]'));
    await flush();
    const impact = calls.find((c) => c.url.endsWith('/impact'));
    expect((impact?.body as { renames: unknown }).renames).toEqual([
      { from: 'bemerkung', to: 'notiz' },
    ]);
  });

  it('nennt entfernte Felder und verwirft nach Rückfrage', async () => {
    await render();
    click(rowOf('bemerkung'));
    click(q('[data-testid="structure-field-remove"]'));
    expect(q('[data-testid="structure-pending"]')?.textContent).toContain(
      t('database.structure.pendingRemoved', { count: 1, names: 'bemerkung' })
    );
    click(buttonByText(t('database.structure.discard')));
    await flush();
    // The follow-up question has the same button text — the second one is the one in the dialog.
    const dialog = document.body.querySelector('[role="dialog"]');
    click([...dialog!.querySelectorAll('button')].at(-1));
    await flush();
    expect(q('[data-testid="structure-pending"]')).toBeNull();
    expect(rowOf('bemerkung')).toBeTruthy();
  });

  it('ein neues Feld öffnet sein Formular und zählt erst mit Namen', async () => {
    await render();
    click(q('[data-testid="structure-add-field"]'));
    const form = q('[data-testid="structure-field-form"]');
    expect(form).toBeTruthy();
    // An empty row drops out on saving — it is not yet a change.
    expect(q('[data-testid="structure-pending"]')).toBeNull();
    type(form!.querySelector<HTMLInputElement>('input')!, 'standort');
    expect(q('[data-testid="structure-pending"]')?.textContent).toContain(
      t('database.structure.pendingAdded', { count: 1 })
    );
    expect(q('[data-testid="structure-status-new"]')).toBeTruthy();
  });
});

describe('draftChanges', async () => {
  const { draftChanges } = await import('../features/admin/schema-editor/schema-changes.js');
  const { draftFromSchema, moveField, patchField } =
    await import('../features/admin/schema-editor/schema-draft.js');
  const loaded = draftFromSchema(SCHEMA as Parameters<typeof draftFromSchema>[0]);

  it('ohne Änderung ist nichts offen', () => {
    const c = draftChanges(loaded, loaded);
    expect([c.added, c.changed, c.removed, c.table, c.reordered]).toEqual([
      [],
      [],
      [],
      false,
      false,
    ]);
  });

  it('Umbenennen ist eine Änderung des Feldes, kein Entfernen', () => {
    const rowId = loaded.fields[2]!.rowId;
    const draft = { ...loaded, fields: patchField(loaded.fields, rowId, { name: 'notiz' }) };
    const c = draftChanges(draft, loaded);
    expect(c.changed).toEqual(['notiz']);
    expect(c.removed).toEqual([]);
    expect(c.status.get(rowId)).toBe('changed');
  });

  it('erkennt Reihenfolge und Angaben der Tabelle getrennt', () => {
    const verschoben = { ...loaded, fields: moveField(loaded.fields, loaded.fields[0]!.rowId, 1) };
    const c = draftChanges(verschoben, loaded);
    expect(c.reordered).toBe(true);
    expect(c.changed).toEqual([]);
    expect(draftChanges({ ...loaded, keyField: 'ip_adresse' }, loaded).table).toBe(true);
    expect(draftChanges({ ...loaded, description: 'Geräte im Netz' }, loaded).table).toBe(true);
  });
});
