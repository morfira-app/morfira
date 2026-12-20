import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '../lib/i18n.js';
import ColumnDetail from '../features/page-editor/table-config/ColumnDetail.js';
import type { ColumnDraft } from '../features/page-editor/table-config/column-draft.js';

/**
 * Labels and colors of a badge can be maintained in the column editor — until 2026-10 they stood
 * only in the JSON. One line per value; it is adopted when the field is left, not on each
 * keystroke (otherwise the parser would take apart a half-typed line).
 */
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
let container: HTMLElement;
let root: Root;
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function rendere(column: ColumnDraft, onPatch: (p: Partial<ColumnDraft>) => void) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  act(() =>
    root.render(
      createElement(QueryClientProvider, {
        client,
        children: createElement(ColumnDetail, {
          column,
          fields: [],
          fieldsLoading: false,
          onPatch,
        } as never),
      })
    )
  );
}

const spalte: ColumnDraft = {
  field: 'kind',
  title: 'Befund',
  formatter: { type: 'badge', params: { labels: { stale: 'Überfällig' } } },
};

describe('Spalten-Editor: Plakette', () => {
  it('zeigt Bezeichnungen und Farben als Paare, eine Zeile je Wert', () => {
    rendere(spalte, vi.fn());
    const felder = [...container.querySelectorAll('textarea')];
    expect(felder).toHaveLength(2);
    expect(felder[0]?.value).toBe('stale = Überfällig');
    expect(felder[1]?.value).toBe('');
  });

  it('übernimmt beim Verlassen, nicht je Tastendruck', () => {
    const onPatch = vi.fn();
    rendere(spalte, onPatch);
    const farben = container.querySelectorAll('textarea')[1] as HTMLTextAreaElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
    act(() => {
      setter?.call(farben, 'stale = yellow\ngap = red');
      farben.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(onPatch).not.toHaveBeenCalled();
    act(() => {
      farben.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    });
    expect(onPatch).toHaveBeenCalledWith({
      formatter: {
        type: 'badge',
        params: { labels: { stale: 'Überfällig' }, colors: { stale: 'yellow', gap: 'red' } },
      },
    });
  });
});

describe('Spalten-Editor: Titel folgt dem Feld, solange niemand ihn gesetzt hat (Abnahme, zweite Runde)', () => {
  const tippe = (wert: string, onPatch: (p: Partial<ColumnDraft>) => void, column: ColumnDraft) => {
    rendere(column, onPatch);
    // Without known fields the field is a text field (like “Anderes Feld …” = another field …).
    const feld = container.querySelectorAll('input')[0] as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    act(() => {
      setter?.call(feld, wert);
      feld.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };

  it('leerer Titel: das Feld wird zum Titel', () => {
    const onPatch = vi.fn();
    tippe('fields.summary', onPatch, { field: '', title: '' });
    expect(onPatch).toHaveBeenCalledWith({ field: 'fields.summary', title: 'fields.summary' });
  });

  it('ein selbst gesetzter Titel bleibt', () => {
    const onPatch = vi.fn();
    tippe('fields.summary', onPatch, { field: 'x', title: 'Zusammenfassung' });
    expect(onPatch).toHaveBeenCalledWith({ field: 'fields.summary' });
  });
});

describe('Spalten-Editor: Punkt-Pfad, den die Quelle nicht kennt (Schlussrunde K4)', () => {
  it('nennt den Grund statt still leer zu bleiben', () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    act(() =>
      root.render(
        createElement(QueryClientProvider, {
          client,
          children: createElement(ColumnDetail, {
            column: { field: 'fields.status.name', title: 'Status' },
            fields: [{ name: 'key' }, { name: 'fields.summary' }],
            fieldsLoading: false,
            onPatch: vi.fn(),
          } as never),
        })
      )
    );
    expect(container.querySelector('[data-testid="feld-punkt-hinweis"]')).not.toBeNull();
  });
});
