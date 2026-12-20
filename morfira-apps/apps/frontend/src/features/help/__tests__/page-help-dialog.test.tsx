import { describe, it, expect, afterEach, beforeAll, vi } from 'vitest';
import { createElement, act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import PageHelpDialog from '../PageHelpDialog.js';

/**
 * End-user page help (`page.meta.help`) — the dialog that the help menu of the header opens
 * (ADR 0364). Whether it is offered at all is decided by `pageHelpOf` (see
 * `seitenhilfe-im-hilfe-menue.test.tsx`).
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLElement | undefined;
let root: Root | undefined;

function mount(node: ReactElement) {
  container = document.createElement('div');
  document.body.appendChild(container);
  const r = createRoot(container);
  root = r;
  act(() => r.render(node));
  return container;
}

afterEach(() => {
  const r = root;
  if (r) act(() => r.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
});

describe('PageHelpDialog', () => {
  it('shows the rendered markdown with the page title', () => {
    mount(
      createElement(PageHelpDialog, {
        content: '## Zweck\n\nHier erfassen Sie Bestellungen.',
        pageTitle: 'Bestellungen',
        onClose: () => undefined,
      })
    );
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).toContain('Zweck');
    expect(dialog?.textContent).toContain('Hier erfassen Sie Bestellungen.');
    expect(dialog?.textContent).toContain('Bestellungen');
  });

  it('closes on Escape and on the backdrop, not on a click inside', () => {
    const onClose = vi.fn();
    mount(createElement(PageHelpDialog, { content: 'Text', pageTitle: 'S', onClose }));
    const dialog = document.querySelector('[role="dialog"]') as HTMLElement;

    act(() => (dialog.firstElementChild as HTMLElement).click());
    expect(onClose).not.toHaveBeenCalled();

    act(() => dialog.click());
    expect(onClose).toHaveBeenCalledTimes(1);

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
