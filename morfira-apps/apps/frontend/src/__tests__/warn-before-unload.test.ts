// Leaving the page with unsaved work asks first (page builder, agent workspace) — jsdom.
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { useWarnBeforeUnload } from '../lib/use-warn-before-unload.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
function Probe({ active }: { active: boolean }) {
  useWarnBeforeUnload(active);
  return null;
}
const render = (active: boolean) =>
  act(() => {
    root ??= createRoot(document.createElement('div'));
    root.render(createElement(Probe, { active }));
  });
const leave = () => {
  const e = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(e);
  return e.defaultPrevented;
};

afterEach(() => {
  act(() => root?.unmount());
  root = null;
});

describe('useWarnBeforeUnload', () => {
  it('asks only while there is something unsaved', () => {
    render(false);
    expect(leave()).toBe(false);
    render(true);
    expect(leave()).toBe(true);
    render(false);
    expect(leave()).toBe(false);
  });

  it('stops asking when the component is gone', () => {
    render(true);
    act(() => root?.unmount());
    root = null;
    expect(leave()).toBe(false);
  });
});
