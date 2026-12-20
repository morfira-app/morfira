import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { seitengrundWeich, type Appearance } from '@morfira/builder-shared';

/**
 * The preview boards of the form show the style (ADR 0488) — light **and** dark correctly, and a
 * “sachliche” (matter-of-fact) board inherits nothing from a “weiche” (soft) shell (every style token at `initial`). In
 * generation 1 the board stays as before: no style tokens, the old classes.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));
vi.mock('../../../elements/table/DataTable.js', () => ({
  default: () => createElement('table', { 'data-testid': 'tabelle' }),
}));

const { AppearancePreview } = await import('../AppearancePreview.js');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLElement;
let root: Root;
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function zeige(appearance: Appearance) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(createElement(AppearancePreview, { appearance })));
  const tafel = (s: 'light' | 'dark') =>
    container.querySelector(`[data-testid="appearance-preview-${s}"]`) as HTMLElement;
  return { hell: tafel('light'), dunkel: tafel('dark') };
}

const STEIN: Appearance = { preset: 'warm-amber', neutral: 'stone', accent: '#b45309' };

describe('Vorschau-Tafel und Stil', () => {
  it('„weich“: Rundung und getönter Grund je Schema an der Tafel selbst', () => {
    const { hell, dunkel } = zeige({ ...STEIN, generation: 2, stil: 'weich' });
    expect(hell.style.getPropertyValue('--abschnitt-rundung')).toBe('14px');
    expect(hell.style.getPropertyValue('--seitengrund')).toBe(seitengrundWeich('stone', 'light'));
    expect(dunkel.style.getPropertyValue('--seitengrund')).toBe(seitengrundWeich('stone', 'dark'));
    expect(hell.getAttribute('data-stil')).toBe('weich');
    // The board's card reads the tokens.
    expect(hell.innerHTML).toContain('rounded-[var(--abschnitt-rundung,6px)]');
  });

  it('„sachlich“ in Generation 2: jedes Stil-Token auf `initial` — kein Erbe aus der Hülle', () => {
    const { hell } = zeige({ ...STEIN, generation: 2 });
    expect(hell.style.getPropertyValue('--abschnitt-rundung')).toBe('initial');
    expect(hell.style.getPropertyValue('--seitengrund')).toBe('initial');
    expect(hell.getAttribute('data-stil')).toBe('sachlich');
  });

  it('Generation 1: keine Stil-Tokens, auch nicht mit „weich“, und die alten Klassen', () => {
    const { hell } = zeige({ ...STEIN, stil: 'weich' });
    expect(hell.style.getPropertyValue('--abschnitt-rundung')).toBe('');
    expect(hell.hasAttribute('data-stil')).toBe(false);
    expect(hell.innerHTML).not.toContain('--abschnitt-rundung');
    expect(hell.innerHTML).toContain('rounded-lg border border-edge bg-surface');
  });
});
