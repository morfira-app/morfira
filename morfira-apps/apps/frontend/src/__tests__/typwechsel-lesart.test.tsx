import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * Type change with reading (ADR 0267): The impact dialog shows, per reading, what becomes of the values,
 * recommends the least lossy one, preselects nothing for an ambiguous column — and the choice
 * travels with saving as `conversions`.
 */

const SCHEMA = {
  collection: 'filme',
  fields: [
    { name: 'titel', type: 'text' },
    { name: 'gekauft', type: 'text' },
  ],
};

const conversion = (ambiguous: boolean) => ({
  from: 'text',
  to: 'date',
  emptied: 0,
  recommended: 'dmy',
  ambiguous,
  readings: [
    {
      reading: 'dmy',
      converted: 840,
      lost: 0,
      samples: [{ value: '03/08/2014', result: '2014-08-03' }],
      failures: [],
    },
    {
      reading: 'mdy',
      converted: ambiguous ? 840 : 830,
      lost: ambiguous ? 0 : 10,
      samples: [{ value: '03/08/2014', result: '2014-03-08' }],
      failures: ambiguous ? [] : [{ value: '31/12/2014', count: 10 }],
    },
  ],
});

let ambiguous = false;
const calls: Array<{ method: string; url: string; body?: unknown }> = [];
vi.mock('../lib/api-client.js', () => ({
  api: {
    get: vi.fn((url: string) => {
      calls.push({ method: 'GET', url });
      return Promise.resolve({ data: url.includes('/records/schemas') ? [SCHEMA] : [] });
    }),
    post: vi.fn((url: string, body: unknown) => {
      calls.push({ method: 'POST', url, body });
      const change = {
        kind: 'type_changed',
        field: 'gekauft',
        from: 'text',
        to: 'date',
        touchesData: true,
      };
      return Promise.resolve({
        data: url.endsWith('/impact')
          ? {
              collection: 'filme',
              totalRecords: 840,
              changes: [change],
              impacts: [
                {
                  change,
                  affected: 0,
                  examples: [],
                  backfillable: false,
                  conversion: conversion(ambiguous),
                },
              ],
              usages: [],
            }
          : {},
      });
    }),
    put: vi.fn((url: string, body: Record<string, unknown>) => {
      calls.push({ method: 'PUT', url, body });
      return Promise.resolve({ data: { collection: 'filme', ...body } });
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
  ambiguous = false;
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

/** Opens the impact dialog: any change, then save. */
async function openImpact() {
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
            collection: 'filme',
            recordCount: 840,
            onSaved: vi.fn(),
            onDirtyChange: vi.fn(),
          }),
        })
      )
    );
  });
  await flush();
  const row = [...host.querySelectorAll<HTMLTableRowElement>('tr[data-row-id]')].find(
    (tr) => tr.cells[1]?.textContent === 'titel'
  )!;
  click(row);
  const name = host.querySelector<HTMLInputElement>('[data-testid="structure-field-form"] input')!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(name, 'name');
    name.dispatchEvent(new Event('input', { bubbles: true }));
  });
  click(host.querySelector('[data-testid="structure-save"]'));
  await flush();
}

function click(el: Element | null | undefined) {
  expect(el, 'Klickziel').toBeTruthy();
  act(() => {
    el!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

const choice = () => document.body.querySelector('[data-conversion="gekauft"]')!;
const radios = () => [...choice().querySelectorAll<HTMLInputElement>('input[type="radio"]')];
/** The button in the dialog — it lies above the page and sits at the back of the DOM (the page has one too). */
const confirmButton = () =>
  [...document.body.querySelectorAll('button')]
    .filter(
      (b) =>
        b.textContent?.trim() === t('schemaImpact.confirm') || /verwerfen/.test(b.textContent ?? '')
    )
    .at(-1)!;

describe('Typwechsel: Lesart im Auswirkungs-Dialog', () => {
  it('nennt die Typen beim Namen, empfiehlt die verlustärmste Lesart und zeigt das Ergebnis lesbar', async () => {
    await openImpact();
    expect(document.body.textContent).toContain('Typ Text → Datum');
    expect(radios().map((r) => r.checked)).toEqual([true, false]);
    expect(choice().textContent).toContain(t('schemaImpact.readingRecommended'));
    expect(choice().textContent).toContain('3. August 2014');
    expect(choice().textContent).toContain(t('schemaImpact.conversionAll', { count: 840 }));
    expect(confirmButton().textContent?.trim()).toBe(t('schemaImpact.confirm'));
  });

  it('eine verlustreichere Lesart macht den Verlust sichtbar und reist mit dem Speichern', async () => {
    await openImpact();
    click(radios()[1]);
    expect(choice().textContent).toContain('31/12/2014');
    expect(confirmButton().textContent?.trim()).toBe(t('schemaImpact.confirmLoss', { count: 10 }));
    click(confirmButton());
    await flush();
    const put = calls.find((c) => c.method === 'PUT');
    expect(put?.body).toMatchObject({ confirmLoss: true, conversions: { gekauft: 'mdy' } });
  });

  it('mehrdeutig: nichts vorgewählt, Speichern erst nach der Wahl', async () => {
    ambiguous = true;
    await openImpact();
    expect(radios().map((r) => r.checked)).toEqual([false, false]);
    expect(choice().textContent).toContain(t('schemaImpact.readingAmbiguous'));
    expect(confirmButton().disabled).toBe(true);
    click(radios()[0]);
    expect(confirmButton().disabled).toBe(false);
    click(confirmButton());
    await flush();
    const put = calls.find((c) => c.method === 'PUT');
    expect(put?.body).toMatchObject({ conversions: { gekauft: 'dmy' } });
    expect(put?.body).not.toHaveProperty('confirmLoss');
  });
});
