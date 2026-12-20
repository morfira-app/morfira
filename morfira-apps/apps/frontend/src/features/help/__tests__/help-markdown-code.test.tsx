import { describe, it, expect, afterEach, beforeAll } from 'vitest';
import { createElement, act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import HelpMarkdown from '../help-markdown.js';

/**
 * Readability of code in the help.
 *
 * `code` covers two cases: inline code in a sentence and the body of a ```-block (Markdown
 * renders the latter as `<pre><code>`). The inline background (`bg-gray-100`) used to apply in
 * the block too — and there `pre` sets light type (`text-gray-100`). Result in light mode:
 * **white on white**; in dark mode `dark:bg-gray-700` saved the readability by chance, which is
 * why it went unnoticed there.
 *
 * The guard checks the rule at the only place where it can be checked mechanically: the classes
 * of the rendered tree.
 */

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

const BLOCK = ['```json', '{ "type": "table" }', '```'].join('\n');
const INLINE = 'Setze `options.pageSize` auf 25.';

describe('Code-Block (```)', () => {
  it('renders as pre > code', () => {
    const el = mount(createElement(HelpMarkdown, { content: BLOCK }));
    expect(el.querySelector('pre > code')).not.toBeNull();
  });

  it('neutralises the inline background inside the block (the weiß-auf-weiß bug)', () => {
    const el = mount(createElement(HelpMarkdown, { content: BLOCK }));
    const pre = el.querySelector('pre')!;
    // The reset sits on the `pre` and applies to its child `code` — in both color schemes.
    expect(pre.className).toContain('[&>code]:bg-transparent');
    expect(pre.className).toContain('dark:[&>code]:bg-transparent');
  });

  it('lets the block text colour win over the inline one', () => {
    const el = mount(createElement(HelpMarkdown, { content: BLOCK }));
    const pre = el.querySelector('pre')!;
    expect(pre.className).toContain('[&>code]:text-inherit');
    // The block itself stays the dark box with light type.
    expect(pre.className).toContain('bg-gray-900');
    expect(pre.className).toContain('text-gray-100');
  });

  it('keeps the block content intact', () => {
    const el = mount(createElement(HelpMarkdown, { content: BLOCK }));
    expect(el.querySelector('pre')?.textContent).toContain('"type": "table"');
  });
});

describe('Inline-Code', () => {
  it('keeps its own background — it sits on the page, not in a dark box', () => {
    const el = mount(createElement(HelpMarkdown, { content: INLINE }));
    const code = el.querySelector('code')!;
    expect(code.closest('pre')).toBeNull();
    expect(code.className).toContain('bg-gray-100');
    expect(code.className).toContain('dark:bg-gray-700');
  });
});
