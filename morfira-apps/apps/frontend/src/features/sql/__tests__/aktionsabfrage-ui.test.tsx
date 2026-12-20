import { describe, it, expect, afterEach, vi } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * GUARD of the confirmation “alle Zeilen” (all rows) in the SQL pop-up (ADR 0220): in the `write`
 * step the preview stands instead of the datasheet; a statement without a condition is accepted
 * only after the checkbox, and the confirmation travels along as `allRows`.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../lib/api-client.js', () => ({
  ApiClientError: class extends Error {},
  api: { get: vi.fn(async () => ({ data: [] })), put: vi.fn(), post: vi.fn() },
}));
vi.mock('../use-schema.js', () => ({ useSchema: () => ({ data: { tables: [] } }) }));
vi.mock('../SqlField.js', () => ({ default: () => createElement('div') }));
vi.mock('../ActionPreview.js', () => ({
  default: () => createElement('div', { 'data-testid': 'preview' }),
}));

const { default: SqlEditorModal } = await import('../SqlEditorModal.js');

let root: Root | null = null;
let host: HTMLDivElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
});

function mount(initialValue: string) {
  const onApply = vi.fn();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  const client = new QueryClient();
  act(() =>
    root!.render(
      createElement(
        QueryClientProvider,
        { client },
        createElement(SqlEditorModal, {
          appId: 7,
          initialValue,
          actions: true,
          allowSaveQuery: false,
          onApply,
          onClose: vi.fn(),
        })
      )
    )
  );
  const el = host;
  const button = (label: string) =>
    [...el.querySelectorAll('button')].find((b) => b.textContent === label) as HTMLButtonElement;
  return { el, onApply, button };
}

describe('SqlEditorModal — Aktionsabfragen', () => {
  it('zeigt Vorschau statt Datenblatt', () => {
    const p = mount('DELETE FROM filme WHERE nr = 1');
    expect(p.button('sql.tabs.preview')).toBeDefined();
    expect(p.button('sql.tabs.sheet')).toBeUndefined();
    act(() => p.button('sql.tabs.preview').click());
    expect(p.el.querySelector('[data-testid="preview"]')).not.toBeNull();
  });

  it('übernimmt eine Anweisung mit Bedingung direkt', () => {
    const p = mount('DELETE FROM filme WHERE nr = 1');
    act(() => p.button('sql.apply').click());
    expect(p.onApply).toHaveBeenCalledWith('DELETE FROM filme WHERE nr = 1', undefined, undefined, {
      allRows: false,
    });
  });

  it('DELETE ohne WHERE erst nach ausdrücklicher Bestätigung', () => {
    const p = mount('DELETE FROM filme');
    act(() => p.button('sql.apply').click());
    expect(p.onApply).not.toHaveBeenCalled();
    const box = p.el.querySelector(
      '[data-testid="sql-confirm-all-rows"] input'
    ) as HTMLInputElement;
    expect(box).not.toBeNull();
    act(() => box.click());
    act(() => p.button('sql.apply').click());
    expect(p.onApply).toHaveBeenCalledWith('DELETE FROM filme', undefined, undefined, {
      allRows: true,
    });
  });
});
