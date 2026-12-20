import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { AdminPageResponse } from '@morfira/types';

/**
 * The slot editor instead of JSON (ADR 0362), at the click: whoever fills a tab sees its elements as
 * tiles, reorders, moves into another tab, puts elements in and back onto the
 * page — without knowing an identifier. Before, this was `[{"label":"…","children":[19964]}]`.
 */

vi.mock('../lib/api-client.js', () => ({ api: { put: vi.fn(), get: vi.fn() } }));

const i18n = (await import('../lib/i18n.js')).default;
await i18n.changeLanguage('de');
const { useEditorStore } = await import('../features/page-editor/editor-store.js');
const ContainerFaecherEditor = (await import('../features/page-editor/ContainerFaecherEditor.js'))
  .default;
const { ElternHinweis } = await import('../features/page-editor/ElternHinweis.js');

const el = (id: number, element_type: string, config: Record<string, unknown> = {}) => ({
  id,
  app_id: 7,
  page_id: 42,
  element_type,
  ref_name: `${element_type}_${id}`,
  config,
  data_source: null,
  sort_order: id,
  is_active: true,
});

const seite = {
  page: { id: 42, app_id: 7, slug: 'buecher', meta: { title: 'Bücher' }, updated_at: 'a' },
  elements: [
    el(1, 'tabs', {
      tabs: [
        { label: 'Bücherliste', children: [2] },
        { label: 'Neues Buch', children: [3, 4] },
      ],
    }),
    el(2, 'table'),
    el(3, 'input', { label: 'ISBN oder EAN scannen' }),
    el(4, 'button', { label: 'Daten laden' }),
    el(5, 'text', { content: 'Kopf' }),
  ],
  layout: {
    version: 3,
    gridCols: 12,
    rowHeight: 60,
    gap: 8,
    items: [
      { elementId: 1, x: 0, y: 0, w: 12, h: 8 },
      { elementId: 5, x: 0, y: 8, w: 12, h: 1 },
    ],
  },
} as unknown as AdminPageResponse;

let host: HTMLDivElement;
let root: Root;
const store = () => useEditorStore.getState();
const kinder = () =>
  (store().elements.find((e) => e.id === 1)!.config['tabs'] as Array<{ children: number[] }>).map(
    (t) => t.children
  );
const fach = (i: number) => host.querySelector(`[data-testid="container-fach-${i}"]`)!;
const knopf = (scope: Element, label: string) =>
  scope.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement;
const waehle = (select: HTMLSelectElement, value: string) =>
  act(() => {
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });

beforeEach(async () => {
  store().load(7, seite);
  store().selectElement(1);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root.render(createElement(ContainerFaecherEditor)));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('Fach-Editor für Reiter', () => {
  it('zeigt je Reiter eine Karte mit den Elementen als Kacheln — ohne Kennungen', () => {
    expect((fach(0).querySelector('input') as HTMLInputElement).value).toBe('Bücherliste');
    expect(fach(1).textContent).toContain('ISBN oder EAN scannen');
    expect(fach(1).textContent).toContain('Daten laden');
    expect(host.textContent).not.toMatch(/\[\s*\d/);
  });

  it('ordnet um und verschiebt in einen anderen Reiter', async () => {
    const isbn = host.querySelector('[data-testid="container-kind-input_3"]')!;
    await act(async () => knopf(isbn, 'Nach unten').click());
    expect(kinder()).toEqual([[2], [4, 3]]);

    const laden = host.querySelector('[data-testid="container-kind-button_4"]')!;
    await waehle(laden.querySelector('select')!, '0');
    expect(kinder()).toEqual([[2, 4], [3]]);
  });

  it('legt ein Element von der Seite hinein und wieder heraus', async () => {
    const auswahl = fach(1).querySelector('select[aria-label="Element hinzufügen"]')!;
    await waehle(auswahl as HTMLSelectElement, 'da:5');
    expect(kinder()).toEqual([[2], [3, 4, 5]]);
    expect(store().layouts.default.items.some((i) => i.elementId === 5)).toBe(false);

    const text = host.querySelector('[data-testid="container-kind-text_5"]')!;
    await act(async () => knopf(text, 'Auf die Seite legen').click());
    expect(kinder()).toEqual([[2], [3, 4]]);
    expect(store().layouts.default.items.some((i) => i.elementId === 5)).toBe(true);
  });

  it('legt einen neuen Baustein direkt im Reiter an', async () => {
    const auswahl = fach(0).querySelector('select[aria-label="Element hinzufügen"]')!;
    await waehle(auswahl as HTMLSelectElement, 'neu:text');
    const neu = kinder()[0]![1]!;
    expect(neu).toBeLessThan(0);
    expect(store().selectedElementId).toBe(neu);
  });

  it('fragt beim Entfernen eines gefüllten Reiters, wohin die Elemente gehen', async () => {
    await act(async () => knopf(fach(1), 'Entfernen').click());
    expect(host.textContent).toContain('Darin liegen 2 Elemente');
    const aufSeite = Array.from(host.querySelectorAll('button')).find(
      (b) => b.textContent === 'Auf die Seite legen'
    )!;
    await act(async () => aufSeite.click());
    expect(kinder()).toEqual([[2]]);
    expect(store().elements.map((e) => e.id)).toEqual([1, 2, 3, 4, 5]);
  });

  it('legt einen Reiter an und benennt ihn um', async () => {
    const neu = Array.from(host.querySelectorAll('button')).find(
      (b) => b.textContent === 'Reiter hinzufügen'
    )!;
    await act(async () => neu.click());
    const name = fach(2).querySelector('input') as HTMLInputElement;
    expect(name.value).toBe('Reiter 3');
  });
});

describe('Eltern-Hinweis', () => {
  it('nennt Reiter und Container und führt zurück', async () => {
    const h = document.createElement('div');
    const r = createRoot(h);
    await act(async () => r.render(createElement(ElternHinweis, { elementId: 3 })));
    expect(h.textContent).toBe('In „Neues Buch“ von tabs_1');
    store().selectElement(3);
    await act(async () => (h.querySelector('button') as HTMLButtonElement).click());
    expect(store().selectedElementId).toBe(1);
    expect(store().aktivesFach[1]).toBe(1);
    act(() => r.unmount());
  });
});

describe('Kennung und Zähler je Reiter (ADR 0483)', () => {
  const reiter = () =>
    store().elements.find((e) => e.id === 1)!.config['tabs'] as Array<Record<string, unknown>>;
  const angaben = (i: number) =>
    fach(i).querySelector('[data-testid="reiter-angaben"]') as HTMLElement;
  const tippe = (input: HTMLInputElement, wert: string) =>
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, wert);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });

  it('Kennung setzen und leeren; Label und Kinder bleiben', async () => {
    const kennung = angaben(1).querySelector('input') as HTMLInputElement;
    expect(kennung.placeholder).toBe('2');
    await tippe(kennung, 'neu');
    expect(reiter()[1]).toEqual({ label: 'Neues Buch', children: [3, 4], key: 'neu' });
    await tippe(angaben(1).querySelector('input') as HTMLInputElement, '');
    expect(reiter()[1]).toEqual({ label: 'Neues Buch', children: [3, 4] });
  });

  it('Zähler: Zeilen des Inhalts, Wert aus der Seite, keiner', async () => {
    const art = () => angaben(0).querySelector('select') as HTMLSelectElement;
    await waehle(art(), 'rows');
    expect(reiter()[0]!['count']).toBe(true);
    await waehle(art(), 'value');
    const vorlage = angaben(0).querySelectorAll('input')[1] as HTMLInputElement;
    await tippe(vorlage, '${page.elements.kennzahlen.value.offen}');
    expect(reiter()[0]!['count']).toBe('${page.elements.kennzahlen.value.offen}');
    await waehle(art(), 'none');
    expect('count' in reiter()[0]!).toBe(false);
  });

  it('nur am Reiter, nicht am Assistenten', () => {
    store().load(7, {
      ...seite,
      elements: [el(9, 'wizard', { steps: [{ label: 'Eins', children: [] }] })],
    } as unknown as AdminPageResponse);
    store().selectElement(9);
    act(() => root.render(createElement(ContainerFaecherEditor)));
    expect(host.querySelector('[data-testid="reiter-angaben"]')).toBeNull();
  });
});
