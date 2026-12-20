import { describe, it, expect } from 'vitest';

/**
 * A select field says which column supplies the value — instead of guessing it.
 *
 * The element mapped fixedly via `value ?? id` and `label ?? name`. That holds as long as the source
 * happens to be named that way. Core's setups are addressed by their **slug** but also carry an
 * `id` — so the field silently sent the wrong identifier: `@env/f9418a36-…` instead of
 * `@env/wissen-fragen`. The select looked completely right while doing so.
 *
 * What is checked is the pure mapping; it is the whole decision.
 */

/** The same mapping as in `DropdownElement` — reproduced here as a pure function. */
function optionen(
  rows: Record<string, unknown>[],
  config: { valueField?: string; labelField?: string }
) {
  return rows.map((r) => {
    const wert = config.valueField ? r[config.valueField] : (r['value'] ?? r['id']);
    const text = config.labelField
      ? r[config.labelField]
      : (r['label'] ?? r['name'] ?? r['value'] ?? r['id']);
    return { value: String(wert ?? ''), label: String(text ?? wert ?? '') };
  });
}

const SETUPS = [
  { id: 'f9418a36-57e2-42d8-949f-7630809525ec', slug: 'wissen-fragen', name: 'Wissen fragen' },
  { id: '0e2c1b44-1111-2222-3333-444455556666', slug: 'rat-der-stimmen', name: 'Rat der Stimmen' },
];

describe('dropdown: welche Spalte den Wert liefert', () => {
  it('nimmt die benannte Spalte, nicht die Kennung', () => {
    expect(optionen(SETUPS, { valueField: 'slug', labelField: 'name' })).toEqual([
      { value: 'wissen-fragen', label: 'Wissen fragen' },
      { value: 'rat-der-stimmen', label: 'Rat der Stimmen' },
    ]);
  });

  it('ohne Angabe bleibt es beim bisherigen Raten', () => {
    // Legacy protection: whoever runs a dropdown without field names today gets the same as before.
    expect(optionen(SETUPS, {})[0]).toEqual({
      value: 'f9418a36-57e2-42d8-949f-7630809525ec',
      label: 'Wissen fragen',
    });
  });

  it('beschriftet mit dem Wert, wenn die Anzeige-Spalte fehlt', () => {
    expect(optionen([{ slug: 'nur-slug' }], { valueField: 'slug', labelField: 'name' })).toEqual([
      { value: 'nur-slug', label: 'nur-slug' },
    ]);
  });

  it('überspringt nichts, sondern liefert einen leeren Wert — sichtbar statt still', () => {
    expect(optionen([{ andere: 1 }], { valueField: 'slug' })).toEqual([{ value: '', label: '' }]);
  });
});
