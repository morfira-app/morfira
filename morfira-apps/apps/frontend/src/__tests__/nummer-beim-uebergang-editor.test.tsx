import { describe, it, expect, vi, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { RecordAutoValue, RecordField } from '@morfira/zod-schemas';

/**
 * “Erst vergeben, wenn …” (assign only when …) in the data model editor (demo finding A11, ADR 0394): The invoice number
 * is created on issuing, not on creating the draft. A field with a state is chosen, and for
 * a selection then its values to tick.
 */

const i18n = (await import('../lib/i18n.js')).default;
await i18n.changeLanguage('de');
const SchemaFieldAuto = (await import('../features/admin/schema-editor/SchemaFieldAuto.js'))
  .default;

let root: Root | null = null;
let host: HTMLDivElement | null = null;

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

function render(auto: RecordAutoValue, onPatch: (p: Partial<RecordField>) => void) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() =>
    root!.render(
      createElement(SchemaFieldAuto, {
        field: { name: 'nummer', type: 'text', auto } as RecordField & { auto: RecordAutoValue },
        otherFields: [
          { name: 'status', type: 'select', options: ['entwurf', 'gestellt', 'bezahlt'] },
          { name: 'betrag', type: 'number' },
        ] as RecordField[],
        hasRecords: false,
        onPatch,
      })
    )
  );
  return host.querySelector('[data-testid="schema-field-auto-assign-on"]')!;
}

describe('Nummer erst beim Übergang — Editor', () => {
  it('bietet nur Felder mit Zustand an, Vorgabe ist „beim Anlegen“', () => {
    const bereich = render({ kind: 'sequence' }, vi.fn());
    const optionen = [...bereich.querySelectorAll('option')].map((o) => o.textContent);
    expect(optionen).toEqual(['beim Anlegen', 'status']);
  });

  it('Feld wählen, dann Werte ankreuzen — setzt auto.assignOn', () => {
    const onPatch = vi.fn();
    const bereich = render(
      { kind: 'sequence', assignOn: { field: 'status', values: [] } },
      onPatch
    );
    const kreuze = [...bereich.querySelectorAll('input[type="checkbox"]')] as HTMLInputElement[];
    expect(kreuze.map((k) => k.parentElement?.textContent)).toEqual([
      'entwurf',
      'gestellt',
      'bezahlt',
    ]);
    act(() => kreuze[1]!.click());
    expect(onPatch).toHaveBeenLastCalledWith({
      auto: { kind: 'sequence', assignOn: { field: 'status', values: ['gestellt'] } },
    });
  });

  it('„beim Anlegen“ entfernt den Übergang', () => {
    const onPatch = vi.fn();
    const bereich = render(
      { kind: 'sequence', assignOn: { field: 'status', values: ['gestellt'] } },
      onPatch
    );
    const auswahl = bereich.querySelector('select') as HTMLSelectElement;
    act(() => {
      auswahl.value = '';
      auswahl.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(onPatch).toHaveBeenLastCalledWith({ auto: { kind: 'sequence' } });
  });
});
