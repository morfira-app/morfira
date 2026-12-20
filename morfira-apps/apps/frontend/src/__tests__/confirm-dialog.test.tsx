import { describe, it, expect, afterEach, beforeAll } from 'vitest';
import { createElement, act, useState, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
// Side-effect: initialize the global i18n instance so `useTranslation()` works in jsdom.
// i18n runs in the test on the default language (en) — the behavior is checked, not the
// translation.
import '../lib/i18n.js';
import { ConfirmProvider, useConfirm } from '../features/shared/ConfirmProvider.js';

/**
 * The replacement for `window.confirm` (rule 19d). Two properties carry the whole migration:
 * the promise resolves on **both** paths (otherwise the caller would hang, and with it everything behind
 * the `await`), and the default is “not confirmed” — a prompt that in doubt
 * returns `true` is none.
 */

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLElement;
let root: Root;

function mount(node: ReactElement) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(node));
}

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

/** Test shell: a button asks, the result lands visibly in the DOM. */
function Probe({ text = 'Wirklich löschen?' }: { text?: string }) {
  const confirm = useConfirm();
  const [answer, setAnswer] = useState<string>('offen');
  return createElement(
    'div',
    null,
    createElement(
      'button',
      {
        id: 'ask',
        onClick: () => void confirm({ text }).then((ok) => setAnswer(ok ? 'ja' : 'nein')),
      },
      'fragen'
    ),
    createElement('span', { id: 'answer' }, answer)
  );
}

function mountProbe(text?: string) {
  mount(
    createElement(ConfirmProvider, null, createElement(Probe, text !== undefined ? { text } : null))
  );
}

const click = (el: Element | null | undefined) =>
  act(() => {
    el?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });

const buttonByText = (label: string) =>
  [...container.querySelectorAll('button')].find((b) => b.textContent?.trim() === label);

const answer = () => container.querySelector('#answer')?.textContent;

describe('useConfirm — die eine Sicherheitsabfrage', () => {
  it('zeigt den Text erst nach der Anfrage', () => {
    mountProbe();
    expect(container.textContent).not.toContain('Wirklich löschen?');
    click(container.querySelector('#ask'));
    expect(container.textContent).toContain('Wirklich löschen?');
  });

  it('löst mit true auf, wenn bestätigt wird', async () => {
    mountProbe();
    click(container.querySelector('#ask'));
    click(buttonByText('Confirm'));
    await act(async () => {});
    expect(answer()).toBe('ja');
    expect(container.textContent).not.toContain('Wirklich löschen?');
  });

  it('löst mit false auf, wenn abgebrochen wird', async () => {
    mountProbe();
    click(container.querySelector('#ask'));
    click(buttonByText('Cancel'));
    await act(async () => {});
    expect(answer()).toBe('nein');
  });

  it('bricht bei Escape ab — Tastatur-Parität zum nativen Dialog', async () => {
    mountProbe();
    click(container.querySelector('#ask'));
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    await act(async () => {});
    expect(answer()).toBe('nein');
  });

  it('wirft ohne Provider, statt still „bestätigt" zu liefern', () => {
    mountProbe(); // holds container/root for the suite's afterEach
    const eigener = document.createElement('div');
    document.body.appendChild(eigener);
    const eigenerRoot = createRoot(eigener, { onUncaughtError: () => {} });
    let fehler: unknown;
    try {
      act(() => eigenerRoot.render(createElement(Probe)));
    } catch (e) {
      fehler = e;
    }
    expect(String(fehler)).toContain('ConfirmProvider');
    act(() => eigenerRoot.unmount());
    eigener.remove();
  });
});
