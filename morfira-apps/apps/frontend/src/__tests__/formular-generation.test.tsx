import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ContextTree, PageElement } from '@morfira/types';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * GUARD for ADR 0485 (“Formular” = form) — the rendered form.
 *
 * 1. **Generation 1 without new settings stays the old DOM:** one column, button row with the old
 *    button, no bar, no marking of missing fields (E2: without a choice not a pixel).
 * 2. **Generation 2:** field area with container query (two columns), long fields across the full
 *    width, unit at the right in the field instead of in the label, save in the bar with message,
 *    missing required field framed in red and focused, groups as a named group. Below the stuck bar no
 *    field shows through (ADR 0639).
 * 3. **Explicit new settings take effect in every generation:** `layout: 'auto'`, `groups`,
 *    `fields[].suffix`.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));
const postMock = vi.fn(() => Promise.resolve({ data: { recordKey: 'R-1' } }));
const SCHEMA = [
  { name: 'name', label: 'Name / Firma', type: 'text', required: true },
  { name: 'plz', label: 'PLZ', type: 'text' },
  { name: 'strasse', label: 'Straße und Hausnummer', type: 'text' },
  { name: 'netto', label: 'Netto (EUR)', type: 'number' },
  { name: 'art', label: 'Art', type: 'select', options: ['Privat', 'Gewerbe'] },
  { name: 'notiz', label: 'Notiz', type: 'textarea' },
];
const getMock = vi.fn(() => Promise.resolve({ data: { fields: SCHEMA } }));
vi.mock('../lib/api-client.js', () => ({ api: { post: postMock, get: getMock } }));

const { default: RecordFormElement } =
  await import('../features/elements/record-form/RecordFormElement.js');
const { PageContextProvider } = await import('../features/page-context/PageContextProvider.js');
const { ReloadContext } = await import('../features/page-viewer/reload-context.js');
const { OptikGenerationBereich } = await import('../features/shell/optik-generation.js');

const kontext = {
  params: {},
  page: { PAGE_ID: 1, PAGE_NAME: 'Test', PAGE_SLUG: 'test', elements: {} },
  user: { USERNAME: 'tester', DISPLAY_NAME: 'Tester', USER_ID: '1' },
  app: { APP_ID: 1, APP_NAME: 'Test' },
  sys: {},
  flow: {},
} as unknown as ContextTree;

let container: HTMLDivElement;
let root: Root;
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  postMock.mockClear();
});

async function rendere(
  config: Record<string, unknown>,
  generation: number | null
): Promise<HTMLDivElement> {
  const element = {
    id: 5,
    app_id: 1,
    page_id: 1,
    element_type: 'record-form',
    ref_name: 'form',
    config: { collection: 'kunden', ...config },
    data_source: null,
    sort_order: 1,
    is_active: true,
  } as unknown as PageElement;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const formular = createElement(ReloadContext.Provider, {
    value: {
      liveData: {},
      reloadingIds: new Set<number>(),
      elementErrors: {},
      triggerReload: vi.fn(),
      triggerReloadMany: vi.fn(),
      reloadAll: vi.fn(),
    },
    children: createElement(RecordFormElement, { element, initialData: [], appId: 1, pageId: 1 }),
  });
  const seite = createElement(PageContextProvider, { initialContext: kontext, children: formular });
  await act(async () => {
    root.render(
      createElement(QueryClientProvider, {
        client,
        children:
          generation === null
            ? seite
            : createElement(OptikGenerationBereich, { generation, children: seite }),
      })
    );
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
  return container;
}

const formular = (el: HTMLElement) => el.querySelector<HTMLElement>('[data-testid="record-form"]')!;
const beschriftungen = (el: HTMLElement) =>
  [...el.querySelectorAll('label')].map((l) => l.textContent);
const wrapperVon = (el: HTMLElement, name: string) =>
  el.querySelector(`[data-testid="field-${name}"]`)!.closest('div.flex.flex-col')!;

async function absenden(el: HTMLElement) {
  await act(async () => {
    el.querySelector<HTMLButtonElement>('[data-testid="record-submit"]')!.click();
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

describe('Generation 1 ohne neue Angaben — das alte Formular', () => {
  for (const generation of [null, 1]) {
    it(`eine Spalte, alte Knopfzeile, keine Leiste (Generation ${generation ?? 'ohne'})`, async () => {
      const el = await rendere({ title: 'Details' }, generation);
      const f = formular(el);
      expect(f.className).toBe(
        'flex max-h-full flex-col gap-3 overflow-y-auto p-4 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800'
      );
      expect(f.querySelector('[data-formular-leiste]')).toBeNull();
      expect(f.querySelector('[data-feld]')).toBeNull();
      expect(f.querySelector('h4')).toBeNull();
      // Fields in a flex column, label with parenthesis, no addition.
      expect(wrapperVon(f, 'name').parentElement!.className).toBe('flex flex-col gap-3');
      expect(beschriftungen(f)).toContain('Netto (EUR)');
      expect(f.textContent).not.toContain('€');
      const knopf = f.querySelector<HTMLButtonElement>('[data-testid="record-submit"]')!;
      expect(knopf.className).toContain('min-h-11 px-4 py-2 bg-blue-600');
      // Missing required fields: only the message, no field framed in red.
      await absenden(el);
      expect(f.querySelector('[aria-invalid]')).toBeNull();
      expect(f.textContent).toContain('recordForm.requiredMissing');
      expect(postMock).not.toHaveBeenCalled();
    });
  }
});

describe('Generation 2 — Aufbau, Einheit, Leiste', () => {
  it('Feldbereich mit Container-Abfrage, lange Felder über die volle Breite', async () => {
    const el = await rendere({ title: 'Details' }, 2);
    const f = formular(el);
    expect(f.getAttribute('data-formular-aufbau')).toBe('auto');
    const raster = f.querySelector('[data-feld="plz"]')!.parentElement!;
    expect(raster.className).toContain('@xs/formular:grid-cols-2');
    expect(raster.closest('.\\@container\\/formular')).not.toBeNull();
    expect(f.querySelector('[data-feld="plz"]')!.className).not.toContain('col-span-full');
    expect(f.querySelector('[data-feld="strasse"]')!.className).toContain('col-span-full');
    expect(f.querySelector('[data-feld="notiz"]')!.className).toContain('col-span-full');
    // Keyboard = reading order: fields in field order, the grid flows without `dense`.
    expect([...f.querySelectorAll('[data-feld]')].map((x) => x.getAttribute('data-feld'))).toEqual(
      SCHEMA.map((x) => x.name)
    );
    expect(raster.className).not.toMatch(/dense/);
  });

  it('Einheit rechts im Feld, Beschriftung ohne Klammer; Auswahl mit eigenem Pfeil', async () => {
    const f = formular(await rendere({}, 2));
    const netto = f.querySelector('[data-feld="netto"]')!;
    expect(netto.querySelector('label')!.textContent).toBe('Netto');
    const input = netto.querySelector('input')!;
    expect(input.className).toContain('text-right');
    const zusatz = document.getElementById(input.getAttribute('aria-describedby')!)!;
    expect(zusatz.textContent).toBe('€');
    const auswahl = f.querySelector<HTMLSelectElement>('[data-testid="field-art"]')!;
    expect(auswahl.className).toContain('appearance-none');
    expect(auswahl.parentElement!.querySelector('svg')).not.toBeNull();
  });

  it('Speichern steht in der Leiste; fehlendes Pflichtfeld rot gerahmt, fokussiert, gemeldet', async () => {
    const el = await rendere({ title: 'Details' }, 2);
    const f = formular(el);
    const leiste = f.querySelector('[data-formular-leiste]')!;
    expect(leiste.className).toContain('sticky');
    expect(leiste.querySelector('[data-testid="record-submit"]')).not.toBeNull();
    await absenden(el);
    const name = f.querySelector<HTMLInputElement>('[data-testid="field-name"]')!;
    expect(name.getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(name);
    expect(leiste.querySelector('[role="alert"]')!.textContent).toBe('recordForm.requiredMissing');
    expect(postMock).not.toHaveBeenCalled();
    // Typing takes the marking back.
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(name, 'Familie Test');
      name.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(name.hasAttribute('aria-invalid')).toBe(false);
  });

  it('unter der haftenden Leiste scheint kein Feld durch (ADR 0639)', async () => {
    const form = formular(await rendere({}, 2));
    // `clip` only: `hidden` or `auto` would make the form a scroller, and the bar would no longer
    // stick to the page.
    expect(form.className).toContain('overflow-y-clip');
    expect(form.className).not.toMatch(/\boverflow(-y)?-(hidden|auto|scroll)\b/);
    const bar = form.querySelector('[data-formular-leiste]')!.className;
    expect(bar).toContain('after:top-full');
    expect(bar).toContain('after:bg-inherit');
    // A scroller keeps its padding free below the bar: the extension covers the largest of them.
    const height = Number(/after:h-(\d+)/.exec(bar)?.[1]);
    for (const [file, pattern] of [
      ['../features/shell/AppShell.tsx', /className="flex-1 overflow-auto p-(\d+)"/],
      ['../features/public/PublicAppView.tsx', /<main className="flex-1 p-(\d+) overflow-auto"/],
      ['../features/elements/dialog/DialogElement.tsx', /overflow-y-auto p-(\d+)`/],
    ] as const) {
      const source = readFileSync(fileURLToPath(new URL(file, import.meta.url)), 'utf8');
      const padding = Number(pattern.exec(source)?.[1]);
      expect(padding, `${file}: padding of the scroller not found`).toBeGreaterThan(0);
      expect(height, file).toBeGreaterThanOrEqual(padding);
    }
  });

  it('ausdrückliche eine Spalte bleibt eine Spalte', async () => {
    const f = formular(await rendere({ layout: 'column' }, 2));
    expect(f.getAttribute('data-formular-aufbau')).toBe('spalte');
    expect(f.querySelector('[data-feld="plz"]')!.parentElement!.className).toContain('flex-col');
  });
});

describe('ausdrückliche neue Angaben wirken in jeder Generation', () => {
  it('Gruppen: Überschrift vor dem Feld — in Generation 2 als benannte Gruppe', async () => {
    const gruppen = [{ field: 'strasse', title: 'Anschrift' }];
    const f1 = formular(await rendere({ groups: gruppen }, 1));
    expect([...f1.querySelectorAll('h4')].map((h) => h.textContent)).toEqual(['Anschrift']);
    act(() => root.unmount());
    container.remove();
    const f2 = formular(await rendere({ groups: gruppen }, 2));
    const gruppe = f2.querySelector('[role="group"]')!;
    expect(document.getElementById(gruppe.getAttribute('aria-labelledby')!)!.textContent).toBe(
      'Anschrift'
    );
    expect(gruppe.querySelector('[data-feld="strasse"]')).not.toBeNull();
    expect(gruppe.querySelector('[data-feld="name"]')).toBeNull();
  });

  it('layout auto und fields[].suffix in Generation 1', async () => {
    const f = formular(
      await rendere(
        {
          layout: 'auto',
          fields: [
            { name: 'menge', label: 'Menge', type: 'number', suffix: 'Stk.' },
            { name: 'notiz', label: 'Notiz', type: 'textarea' },
          ],
        },
        1
      )
    );
    expect(f.className).toContain('@container/formular');
    expect(wrapperVon(f, 'menge').parentElement!.className).toContain('@xs/formular:grid-cols-2');
    expect(wrapperVon(f, 'notiz').className).toContain('col-span-full');
    expect(f.textContent).toContain('Stk.');
    // Otherwise generation 1 stays: old button row, no bar.
    expect(f.querySelector('[data-formular-leiste]')).toBeNull();
  });
});
