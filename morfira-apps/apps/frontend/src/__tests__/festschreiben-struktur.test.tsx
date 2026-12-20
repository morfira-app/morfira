import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * Locking (“Festschreiben”) and retention in the tab “Struktur” (ADR 0320): show saved rules, set via
 * checkmark, saved via the impact check — and the lock field follows renaming,
 * because in the draft it hangs on the row, not on the name. Without a chosen value no rule travels along.
 */

const SCHEMA: Record<string, unknown> = {
  collection: 'zeiten',
  fields: [
    { name: 'nummer', type: 'text', label: 'Nummer' },
    { name: 'status', type: 'select', options: ['entwurf', 'fest', 'versendet'] },
    { name: 'betrag', type: 'number' },
    { name: 'versendet_am', type: 'datetime' },
  ],
};
const MIT_SCHUTZ = {
  lock: { field: 'status', values: ['fest', 'versendet'], editable: ['versendet_am'] },
  retention: { years: 8 },
};
/** The saved protection — set per case. */
let geladen: Record<string, unknown> = {};
/** What the impact check reports — set per case. */
const impactAntwort: { impacts: unknown[] } = { impacts: [] };

const calls: Array<{ method: string; url: string; body?: unknown }> = [];
vi.mock('../lib/api-client.js', () => ({
  api: {
    get: vi.fn((url: string) => {
      calls.push({ method: 'GET', url });
      return Promise.resolve({
        data: url.includes('/records/schemas') ? [{ ...SCHEMA, ...geladen }] : [],
      });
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
  return put?.body as {
    lock?: { field: string; values: string[]; editable?: string[] };
    retention?: { years: number };
    fields: unknown[];
  };
}

function select(el: HTMLSelectElement, value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

const checkbox = (id: string) => q<HTMLInputElement>(`[data-testid="${id}"]`)!;

describe('Festschreiben und Aufbewahren im Reiter „Struktur"', () => {
  it('zeigt die gespeicherten Regeln', async () => {
    geladen = MIT_SCHUTZ;
    await render();
    expect(checkbox('structure-lock-on').checked).toBe(true);
    expect(
      q<HTMLSelectElement>('[data-testid="structure-lock-field"]')!.selectedOptions[0]?.textContent
    ).toBe('status');
    expect(checkbox('structure-lock-value-fest').checked).toBe(true);
    expect(checkbox('structure-lock-value-entwurf').checked).toBe(false);
    expect(checkbox('structure-lock-editable-versendet_am').checked).toBe(true);
    expect(q<HTMLInputElement>('[data-testid="structure-retention-years"]')!.value).toBe('8');
    expect(q('[data-testid="structure-protection"]')?.textContent).toContain(
      t('database.structure.retentionHintLock', { years: 8 })
    );
  });

  it('per Häkchen setzen und speichern', async () => {
    geladen = {};
    await render();
    click(checkbox('structure-lock-on'));
    // The first matching field is preselected — without a value the rule would lock nothing.
    expect(q('[data-testid="structure-protection"]')?.textContent).toContain(
      t('database.structure.lockNoValue')
    );
    select(q<HTMLSelectElement>('[data-testid="structure-lock-field"]')!, rowIdOf('status'));
    click(checkbox('structure-lock-value-fest'));
    click(checkbox('structure-lock-editable-versendet_am'));
    click(checkbox('structure-retention-on'));
    type(q<HTMLInputElement>('[data-testid="structure-retention-years"]')!, '10');
    expect(q('[data-testid="structure-pending"]')?.textContent).toContain(
      t('database.structure.pendingTable')
    );
    const body = await speichern();
    expect(body.lock).toEqual({ field: 'status', values: ['fest'], editable: ['versendet_am'] });
    expect(body.retention).toEqual({ years: 10 });
  });

  it('ohne gewählten Wert reist keine Regel mit', async () => {
    geladen = {};
    await render();
    click(checkbox('structure-lock-on'));
    select(q<HTMLSelectElement>('[data-testid="structure-lock-field"]')!, rowIdOf('status'));
    click(checkbox('structure-retention-on'));
    const body = await speichern();
    expect(body.lock).toBeUndefined();
    expect(body.retention).toEqual({ years: 8 });
  });

  it('das umbenannte Sperrfeld nimmt die Regel mit', async () => {
    geladen = MIT_SCHUTZ;
    await render();
    click(rowOf('status'));
    type(q<HTMLInputElement>('[data-testid="structure-field-form"] input')!, 'zustand');
    expect(
      q<HTMLSelectElement>('[data-testid="structure-lock-field"]')!.selectedOptions[0]?.textContent
    ).toBe('zustand');
    const body = await speichern();
    expect(body.lock).toEqual({
      field: 'zustand',
      values: ['fest', 'versendet'],
      editable: ['versendet_am'],
    });
  });

  it('ein zweites Speichern in derselben Sitzung behält die Regeln', async () => {
    // Found in the browser: the comparison state after saving arose without rules (also without the
    // combinations from ADR 0302) — the next save would have silently removed them.
    geladen = MIT_SCHUTZ;
    await render();
    type(q<HTMLInputElement>('[data-testid="structure-retention-years"]')!, '10');
    let body = await speichern();
    expect(body.retention).toEqual({ years: 10 });
    expect(q('[data-testid="structure-pending"]')).toBeNull();
    expect(checkbox('structure-lock-on').checked).toBe(true);
    calls.length = 0;
    click(rowOf('betrag'));
    click(q('[data-testid="structure-field-form"] input[type="checkbox"]'));
    body = await speichern();
    expect(body.lock).toEqual(MIT_SCHUTZ.lock);
    expect(body.retention).toEqual({ years: 10 });
  });

  it('abwählen nimmt beide Regeln weg (ob das geht, entscheidet der Server am Bestand)', async () => {
    geladen = MIT_SCHUTZ;
    await render();
    click(checkbox('structure-lock-on'));
    click(checkbox('structure-retention-on'));
    const body = await speichern();
    expect(body.lock).toBeUndefined();
    expect(body.retention).toBeUndefined();
  });
});

/** The row identifier of a field — the options of the lock field's select carry it. */
function rowIdOf(name: string): string {
  const option = [...q<HTMLSelectElement>('[data-testid="structure-lock-field"]')!.options].find(
    (o) => o.textContent === name
  );
  expect(option, `Option ${name}`).toBeTruthy();
  return option!.value;
}
