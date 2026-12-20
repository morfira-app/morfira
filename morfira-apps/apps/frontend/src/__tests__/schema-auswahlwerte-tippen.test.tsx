import { describe, it, expect, afterEach, beforeAll } from 'vitest';
import { createElement, act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import '../lib/i18n.js';
import SchemaFieldTable from '../features/admin/schema-editor/SchemaFieldTable.js';
import { patchField, type DraftField } from '../features/admin/schema-editor/schema-draft.js';

/**
 * Typing selection values by hand: The comma field reassembled the text from the list on every
 * character, a typed “, ” vanished immediately — “offen, in Arbeit, erledigt” (open, in progress, done) became a
 * single value “offeninArbeiterledigt”. Found while recording the “Tabelle anlegen” (create a table) explainer video.
 */

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLElement;
let root: Root;
let stand: DraftField[] = [];

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function Huelle({ start }: { start: DraftField[] }) {
  const [fields, setFields] = useState(start);
  stand = fields;
  return createElement(SchemaFieldTable, {
    fields,
    keyField: '',
    onPatch: (rowId, patch) => setFields((c) => patchField(c, rowId, patch)),
    onRemove: () => {},
    onMove: () => {},
    onKeyFieldChange: () => {},
    onEntscheide: () => {},
  });
}

/** Character by character as via the keyboard: React reads the value via the native setter. */
function tippe(feld: HTMLInputElement, text: string) {
  const setzer = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  for (const zeichen of text) {
    act(() => {
      setzer.call(feld, feld.value + zeichen);
      feld.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }
}

describe('Auswahlwerte im Kommafeld tippen', () => {
  it('behält Kommas und Leerzeichen beim Tippen und liefert drei Werte', () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() =>
      root.render(
        createElement(Huelle, {
          start: [{ rowId: 'f1', name: 'status', type: 'select', options: [], origin: 'manual' }],
        })
      )
    );
    // The only field with a comma list as placeholder (i18n in the test: en).
    const feld = [...container.querySelectorAll('input')].find((i) => i.placeholder.includes(','));
    if (!feld) throw new Error('Kommafeld der Auswahlwerte fehlt');

    act(() => feld.focus());
    tippe(feld, 'offen, in Arbeit, erledigt');

    expect(feld.value).toBe('offen, in Arbeit, erledigt');
    expect(stand[0]?.options).toEqual(['offen', 'in Arbeit', 'erledigt']);

    // On leaving, the field shows the cleaned-up list.
    act(() => feld.blur());
    expect(feld.value).toBe('offen, in Arbeit, erledigt');
  });
});
