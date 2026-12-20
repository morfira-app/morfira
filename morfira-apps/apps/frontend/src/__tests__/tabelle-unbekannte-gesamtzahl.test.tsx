import { describe, it, expect, afterEach, beforeAll } from 'vitest';
import { createElement, act, useState, useCallback } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import '../lib/i18n.js';
import i18n from 'i18next';
import DataTable, { type DataTableColumn } from '../features/elements/table/DataTable.js';

/**
 * Server table with an **unknown** total (`-1`, follow-up acceptance ADR 0446, round 3): After the last
 * full page, “›” paged to an empty page (“3–2”, the source's empty text) and only blocked there.
 * Now an empty following page leads back to the last page with data and blocks “›” — without the
 * empty text. Played with a parent building block that delivers a slice per page like the server.
 */

interface Zeile {
  nr: string;
}
const spalten: DataTableColumn<Zeile>[] = [
  { id: 'nr', header: 'Nr', accessor: (r) => r.nr, cell: (r) => r.nr },
];
const ALLE: Zeile[] = Array.from({ length: 4 }, (_, i) => ({ nr: `Z-${i + 1}` }));

function Server() {
  const [seite, setSeite] = useState(0);
  const onServerStateChange = useCallback((s: { pageIndex: number }) => setSeite(s.pageIndex), []);
  return createElement(DataTable<Zeile>, {
    data: ALLE.slice(seite * 2, seite * 2 + 2),
    columns: spalten,
    pageSize: 2,
    manualServer: true,
    serverTotal: -1,
    serverLoading: false,
    onServerStateChange,
    emptyText: 'LEER',
  });
}

let container: HTMLDivElement;
let root: Root;
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const weiter = () =>
  container.querySelector<HTMLButtonElement>(`button[aria-label="${i18n.t('table.nextPage')}"]`)!;

describe('Server-Tabelle mit unbekannter Gesamtzahl', () => {
  it('eine leere Folgeseite führt zurück auf die letzte Seite mit Daten und sperrt „›" — ohne Leertext', async () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root.render(createElement(Server)));
    // Seite 1 → 2 (beide voll).
    await act(async () => weiter().click());
    expect(container.textContent).toContain('Z-3');
    // Page 2 is full — “›” still works; the following page is empty.
    expect(weiter().disabled).toBe(false);
    await act(async () => weiter().click());
    await act(async () => new Promise((r) => setTimeout(r, 0)));
    expect(container.textContent).toContain('Z-3');
    expect(container.textContent).not.toContain('LEER');
    expect(weiter().disabled).toBe(true);
  });
});
