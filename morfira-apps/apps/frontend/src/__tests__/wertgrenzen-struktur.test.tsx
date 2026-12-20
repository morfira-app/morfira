import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * Value limits in the “Struktur” (structure) tab (ADR 0300): The rule column names them, the field offers
 * minimum/maximum value or maximum length, a tighter limit against existing data blocks saving in
 * the impact check, and a type change takes an unsuitable limit along instead of blocking.
 */

const SCHEMA = {
  collection: 'berichte',
  fields: [
    { name: 'fortschritt', type: 'number', label: 'Fortschritt', min: 0, max: 100 },
    { name: 'kuerzel', type: 'text', label: 'Kürzel', maxLength: 3 },
  ],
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
          ? { collection: 'berichte', totalRecords: 3, changes: [], usages: [], ...impactAntwort }
          : {},
      });
    }),
    put: vi.fn((url: string, body: Record<string, unknown>) => {
      calls.push({ method: 'PUT', url, body });
      return Promise.resolve({ data: { collection: 'berichte', ...body } });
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
            collection: 'berichte',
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

/** The last button with this text — a dialog lies above the page and sits at the back of the DOM. */
const buttonByText = (text: string) =>
  [...document.body.querySelectorAll('button')]
    .filter((b) => b.textContent?.trim() === text)
    .at(-1);

describe('Wertgrenzen im Reiter „Struktur"', () => {
  it('die Regel-Spalte nennt die Grenzen, das Feld bietet sie zum Bearbeiten an', async () => {
    await render();
    expect(rowOf('fortschritt').textContent).toContain('0–100');
    expect(rowOf('kuerzel').textContent).toContain(t('database.ruleMaxLength', { count: 3 }));
    click(rowOf('fortschritt'));
    expect(q<HTMLInputElement>('[data-testid="structure-limit-min"]')!.value).toBe('0');
    expect(q<HTMLInputElement>('[data-testid="structure-limit-max"]')!.value).toBe('100');
  });

  it('eine engere Grenze gegen Bestand sperrt das Speichern', async () => {
    impactAntwort.impacts = [
      {
        change: { kind: 'limits_changed', field: 'fortschritt', touchesData: true },
        affected: 2,
        examples: ['a', 'b'],
        backfillable: false,
      },
    ];
    await render();
    click(rowOf('fortschritt'));
    type(q<HTMLInputElement>('[data-testid="structure-limit-max"]')!, '50');
    click(q('[data-testid="structure-save"]'));
    await flush();
    expect(document.body.textContent).toContain(t('schemaImpact.blocked'));
    expect(buttonByText(t('schemaImpact.confirm'))?.disabled).toBe(true);
    expect(calls.some((c) => c.method === 'PUT')).toBe(false);
  });

  it('ohne Verstöße reist die neue Grenze im gespeicherten Schema', async () => {
    await render();
    click(rowOf('fortschritt'));
    type(q<HTMLInputElement>('[data-testid="structure-limit-max"]')!, '50');
    click(q('[data-testid="structure-save"]'));
    await flush();
    click(buttonByText(t('schemaImpact.confirm')));
    await flush();
    const put = calls.find((c) => c.method === 'PUT');
    const fields = (put?.body as { fields: Array<Record<string, unknown>> }).fields;
    expect(fields.find((f) => f['name'] === 'fortschritt')).toMatchObject({ min: 0, max: 50 });
    expect(fields.find((f) => f['name'] === 'kuerzel')).toMatchObject({ maxLength: 3 });
  });

  it('ein Typwechsel nimmt eine unpassende Grenze mit, statt das Speichern zu sperren', async () => {
    await render();
    click(rowOf('fortschritt'));
    const typ = [...q('[data-testid="structure-field-form"]')!.querySelectorAll('select')][0]!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(typ, 'text');
      typ.dispatchEvent(new Event('change', { bubbles: true }));
    });
    click(q('[data-testid="structure-save"]'));
    await flush();
    click(buttonByText(t('schemaImpact.confirm')));
    await flush();
    const put = calls.find((c) => c.method === 'PUT');
    const feld = (put?.body as { fields: Array<Record<string, unknown>> }).fields.find(
      (f) => f['name'] === 'fortschritt'
    );
    expect(feld).toMatchObject({ type: 'text' });
    expect(feld).not.toHaveProperty('min');
    expect(feld).not.toHaveProperty('max');
  });
});
