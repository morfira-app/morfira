import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/** ADR 0225 — links in the preview lead to the note; a title without a note is marked. */

const { default: MarkdownPreview } = await import('../MarkdownPreview.js');

let container: HTMLDivElement;
let root: Root;
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function rendere(text: string, onOpenLink = vi.fn()) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() =>
    root.render(
      createElement(MarkdownPreview, {
        text,
        resolveLink: (t: string) => (t === 'Ziel' ? '?note_id=z1' : null),
        onOpenLink,
      })
    )
  );
  return { c: container, onOpenLink };
}

describe('MarkdownPreview: Verweise', () => {
  it('öffnet einen bekannten Verweis innerhalb der App', async () => {
    const { c, onOpenLink } = rendere('Siehe [[Ziel]].');
    const link = [...c.querySelectorAll('a')].find((a) => a.textContent === 'Ziel')!;
    expect(link).toBeDefined();
    await act(async () => link.click());
    expect(onOpenLink).toHaveBeenCalledWith('?note_id=z1');
  });

  it('zeigt einen Verweis ohne Notiz als Hinweis statt als Link', () => {
    const { c } = rendere('Siehe [[Fehlt]].');
    expect([...c.querySelectorAll('a')].some((a) => a.textContent === 'Fehlt')).toBe(false);
    expect(c.textContent).toContain('Fehlt');
  });

  it('öffnet fremde Adressen in einem neuen Fenster, nicht über die App', async () => {
    const { c, onOpenLink } = rendere('[extern](https://example.org)');
    const link = c.querySelector('a')!;
    expect(link.getAttribute('target')).toBe('_blank');
    expect(onOpenLink).not.toHaveBeenCalled();
  });
});
