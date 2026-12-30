import { describe, it, expect, afterEach, beforeAll, vi } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import EditInput from '../features/elements/table/EditInput.js';
import type { EditConfigDef } from '../features/elements/table/table-edit.js';

/**
 * When an input field of the table “concludes” (ADR 0261).
 *
 * The cell saves on leaving — there the field is the whole change. The draft row
 * (“Neue Zeile” inline (new row), ADR 0071) shared the same field and thus already committed on Tab
 * into the second field: the record was created with the IP address, the hostname was lost. Found
 * only in the browser, on the generated page “Nur Liste” (list only).
 */

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root | null = null;
let host: HTMLDivElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
});

function mount(edit: EditConfigDef, commitOnLeave?: boolean) {
  const onCommit = vi.fn();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() =>
    root!.render(
      createElement(EditInput, {
        appId: 1,
        edit,
        value: 'x',
        onChange: vi.fn(),
        onCommit,
        ...(commitOnLeave !== undefined ? { commitOnLeave } : {}),
      })
    )
  );
  return { el: host, onCommit };
}

const text: EditConfigDef = { editable: true, inputType: 'text' };

function blur(input: HTMLElement) {
  act(() => {
    input.focus();
    input.blur();
  });
}

describe('EditInput — Abschluss', () => {
  it('Zelle (Vorgabe): Verlassen schließt ab', () => {
    const { el, onCommit } = mount(text);
    blur(el.querySelector('input')!);
    expect(onCommit).toHaveBeenCalledWith('x');
  });

  it('Entwurfszeile: Verlassen schließt NICHT ab, Enter schon', () => {
    const { el, onCommit } = mount(text, false);
    const input = el.querySelector('input')!;
    blur(input);
    expect(onCommit).not.toHaveBeenCalled();
    act(() => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(onCommit).toHaveBeenCalledTimes(1);
  });

  it('Entwurfszeile: ein Häkchen übernimmt die Zeile nicht', () => {
    const { el, onCommit } = mount({ editable: true, inputType: 'checkbox' }, false);
    act(() => el.querySelector('input')!.click());
    expect(onCommit).not.toHaveBeenCalled();
  });

  it('Zelle (Vorgabe): ein Häkchen ist der Abschluss', () => {
    const { el, onCommit } = mount({ editable: true, inputType: 'checkbox' });
    act(() => el.querySelector('input')!.click());
    expect(onCommit).toHaveBeenCalledTimes(1);
  });
});
