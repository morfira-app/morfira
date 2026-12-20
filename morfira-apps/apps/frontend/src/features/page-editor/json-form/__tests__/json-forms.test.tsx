import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * `json` fields of the properties panel as forms (ADR 0621). Three things are held here:
 *
 * - the list of forms against the exported schema — a new `json` field forces the decision;
 * - what a form writes: the same shape the JSON text had, nothing empty, nothing lost;
 * - the text field never stores unparsable text.
 */

vi.mock('react-i18next', () => ({
  initReactI18next: { type: '3rdParty', init: () => {} },
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) =>
      opts && 'n' in opts ? `${key}:${String(opts['n'])}` : key,
    i18n: { language: 'de' },
  }),
}));

// The prefill of `record-form.fields` reads the chosen element and the stored data models.
let schemas: { collection: string; fields: Record<string, unknown>[] }[] = [];
vi.mock('../../table-config/use-table-config.js', () => ({
  useRecordSchemas: () => schemas,
}));
vi.mock('../../editor-store.js', () => ({
  useEditorStore: () => ({
    selectedElementId: 1,
    elements: [{ id: 1, config: { collection: 'kunden' } }],
  }),
}));

const { default: JsonFormField } = await import('../JsonFormField.js');
const { JSON_FORMS, JSON_STAYS_TEXT, fieldsFromModel, fitsForm, jsonFormFor } =
  await import('../json-forms.js');
const de = (await import('../../../../locales/de.json')).default as unknown as {
  jsonForm: { col: Record<string, string> };
};
const en = (await import('../../../../locales/en.json')).default as unknown as {
  jsonForm: { col: Record<string, string> };
};

let root: Root | undefined;
let container: HTMLElement;
let stored: unknown;

function Shell({
  scope,
  fieldKey,
  initial,
}: {
  scope: string;
  fieldKey: string;
  initial: unknown;
}) {
  const [value, setValue] = useState<unknown>(initial);
  stored = value;
  return createElement(JsonFormField, {
    form: jsonFormFor(scope, fieldKey),
    value,
    onChange: (next: unknown) => setValue(next),
    fieldKey,
  });
}

async function show(scope: string, fieldKey: string, initial: unknown) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root!.render(createElement(Shell, { scope, fieldKey, initial })));
}

/** Type into a controlled input the way a browser does. */
async function type(el: Element, text: string) {
  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : el instanceof HTMLSelectElement
        ? HTMLSelectElement.prototype
        : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')!.set!;
  await act(async () => {
    setter.call(el, text);
    el.dispatchEvent(
      new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true })
    );
  });
}
const click = (el: Element) => act(async () => (el as HTMLElement).click());
const rows = () => [...container.querySelectorAll('[data-testid="json-form-row"]')];
const field = (row: Element, key: string) => row.querySelector(`[data-field="${key}"]`)!;
const add = () => click(container.querySelector('[data-testid="json-form-add"]')!);

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  container?.remove();
});

describe('die Liste der Formulare gegen das ausgelieferte Schema', () => {
  const schema = JSON.parse(
    readFileSync(
      join(import.meta.dirname, '../../../../../../../db/schema-export/config-schema.json'),
      'utf8'
    )
  ) as { fields: { scope: string; field_key: string; definition: { type: string } }[] };
  const jsonFields = schema.fields
    .filter((f) => f.definition.type === 'json')
    .map((f) => `${f.scope}/${f.field_key}`);

  it('jedes json-Feld hat ein Formular oder steht ausdrücklich unter „bleibt Text“', () => {
    const known = new Set([...Object.keys(JSON_FORMS), ...JSON_STAYS_TEXT]);
    expect(jsonFields.filter((f) => !known.has(f))).toEqual([]);
  });

  it('nichts in den Listen zeigt auf ein Feld, das es nicht (mehr) als json gibt', () => {
    const real = new Set(jsonFields);
    expect([...Object.keys(JSON_FORMS), ...JSON_STAYS_TEXT].filter((f) => !real.has(f))).toEqual(
      []
    );
    expect(Object.keys(JSON_FORMS).filter((f) => JSON_STAYS_TEXT.includes(f))).toEqual([]);
  });

  it('jede Spalte eines Formulars hat eine Beschriftung in beiden Sprachen', () => {
    const keys = new Set<string>();
    for (const form of Object.values(JSON_FORMS)) {
      if (form.kind === 'objects') for (const f of form.fields) keys.add(f.key);
    }
    for (const key of keys) {
      expect(de.jsonForm.col[key], `de: ${key}`).toBeTruthy();
      expect(en.jsonForm.col[key], `en: ${key}`).toBeTruthy();
    }
  });
});

describe('fitsForm — das Formular zeigt nur, was es verlustfrei schreiben kann', () => {
  const options = JSON_FORMS['element.dropdown/staticData']!;
  const pairs = JSON_FORMS['element.button/action.params']!;
  const texts = JSON_FORMS['element.kanban/columns']!;

  it('Leeres passt immer', () => {
    for (const leer of [undefined, null, '']) expect(fitsForm(options, leer)).toBe(true);
  });

  it('ein Platzhalter-Text, eine falsche Form oder gemischte Werte passen nicht', () => {
    expect(fitsForm(options, '${page.elements.x.value}')).toBe(false);
    expect(fitsForm(options, { value: 'a' })).toBe(false);
    expect(fitsForm(options, ['a', 'b'])).toBe(false);
    expect(fitsForm(texts, [{ a: 1 }])).toBe(false);
    expect(fitsForm(pairs, ['a'])).toBe(false);
    // A number as a value would come back as text — so the text field keeps it.
    expect(fitsForm(pairs, { menge: 3 })).toBe(false);
    expect(fitsForm(pairs, { kunde: '${page.elements.auswahl.value}' })).toBe(true);
  });
});

describe('Liste von Einträgen (Optionen eines Dropdowns)', () => {
  it('zeigt die Einträge als Zeilen und schreibt dieselbe Form zurück', async () => {
    await show('element.dropdown', 'staticData', [{ value: 'a', label: 'A' }]);
    expect(rows()).toHaveLength(1);
    await type(field(rows()[0]!, 'label'), 'Anton');
    expect(stored).toEqual([{ value: 'a', label: 'Anton' }]);
  });

  it('eine neue, noch leere Zeile wird nicht gespeichert — erst mit Inhalt', async () => {
    await show('element.dropdown', 'staticData', [{ value: 'a', label: 'A' }]);
    await add();
    expect(rows()).toHaveLength(2);
    expect(stored).toEqual([{ value: 'a', label: 'A' }]);
    await type(field(rows()[1]!, 'value'), 'b');
    expect(stored).toEqual([{ value: 'a', label: 'A' }, { value: 'b' }]);
  });

  it('behält Schlüssel, die das Formular nicht kennt', async () => {
    await show('element.spreadsheet', 'columns', [{ key: 'art', type: 'select', options: ['x'] }]);
    await type(field(rows()[0]!, 'title'), 'Art');
    expect(stored).toEqual([{ key: 'art', type: 'select', options: ['x'], title: 'Art' }]);
  });

  it('ein geleertes Feld verschwindet aus dem Eintrag, statt leer dazustehen', async () => {
    await show('element.status', 'mappings', [{ value: 'ok', label: 'Läuft', color: '#00ff00' }]);
    await type(field(rows()[0]!, 'color'), '');
    expect(stored).toEqual([{ value: 'ok', label: 'Läuft' }]);
  });

  it('eine Zahl wird Zahl, sobald sie eine ist; eine Auswahl setzt ihren Wert', async () => {
    await show('element.kpi', 'thresholds', '');
    await add();
    await type(field(rows()[0]!, 'value'), '80');
    await type(field(rows()[0]!, 'tone'), 'warnung');
    expect(stored).toEqual([{ value: 80, tone: 'warnung' }]);
    // Halfway typed it is not a number yet — and not lost.
    await type(field(rows()[0]!, 'value'), '80.');
    expect(stored).toEqual([{ value: '80.', tone: 'warnung' }]);
    await type(field(rows()[0]!, 'value'), '80.5');
    expect(stored).toEqual([{ value: 80.5, tone: 'warnung' }]);
  });

  it('entfernen und verschieben; die letzte entfernte Zeile leert das Feld', async () => {
    await show('element.dropdown', 'staticData', [{ value: 'a' }, { value: 'b' }]);
    await click(container.querySelector('[aria-label="jsonForm.down:1"]')!);
    expect(stored).toEqual([{ value: 'b' }, { value: 'a' }]);
    await click(container.querySelector('[aria-label="jsonForm.remove:1"]')!);
    expect(stored).toEqual([{ value: 'a' }]);
    await click(container.querySelector('[aria-label="jsonForm.remove:1"]')!);
    // Empty is written the way an emptied text field always wrote it.
    expect(stored).toBe('');
  });

  it('die Höchstzahl der Einträge sperrt „hinzufügen“', async () => {
    const zehn = Array.from({ length: 10 }, (_, i) => ({ type: 'sql', query: `SELECT ${i}` }));
    await show('element.ai-chat', 'contextSources', zehn);
    expect(
      (container.querySelector('[data-testid="json-form-add"]') as HTMLButtonElement).disabled
    ).toBe(true);
  });
});

describe('Liste einfacher Werte und Schlüssel/Wert', () => {
  it('Werte: leere Zeilen fallen weg, Kennungen werden Zahlen', async () => {
    await show('element.kanban', 'columns', ['Offen']);
    await add();
    expect(stored).toEqual(['Offen']);
    await type(rows()[1]!.querySelector('input')!, 'Fertig');
    expect(stored).toEqual(['Offen', 'Fertig']);

    act(() => root?.unmount());
    container.remove();
    await show('element.task-list', 'workflowIds', [12]);
    await add();
    await type(rows()[1]!.querySelector('input')!, '15');
    expect(stored).toEqual([12, 15]);
  });

  it('Paare: Name und Wert als Text, eine Zeile ohne Namen wird nicht geschrieben', async () => {
    await show('element.button', 'action.params', { kunde: '${page.elements.auswahl.value}' });
    await add();
    await type(field(rows()[1]!, 'value'), 'fest');
    expect(stored).toEqual({ kunde: '${page.elements.auswahl.value}' });
    await type(field(rows()[1]!, 'name'), 'art');
    expect(stored).toEqual({ kunde: '${page.elements.auswahl.value}', art: 'fest' });
  });
});

describe('der Ausweg: als JSON bearbeiten', () => {
  it('wechselt zum Text und zurück; der Wert bleibt derselbe', async () => {
    await show('element.dropdown', 'staticData', [{ value: 'a', label: 'A' }]);
    await click(container.querySelector('[data-testid="cfg-staticData-as-json"]')!);
    const ta = container.querySelector('textarea')!;
    expect(JSON.parse(ta.value)).toEqual([{ value: 'a', label: 'A' }]);
    await click(container.querySelector('[data-testid="cfg-staticData-as-form"]')!);
    expect(rows()).toHaveLength(1);
    expect(stored).toEqual([{ value: 'a', label: 'A' }]);
  });

  it('ein Wert, den das Formular nicht verlustfrei zeigen kann, öffnet gleich als Text', async () => {
    await show('element.dropdown', 'staticData', '${page.elements.liste.rows}');
    expect(container.querySelector('textarea')!.value).toBe('${page.elements.liste.rows}');
    expect(container.querySelector('[data-testid="cfg-staticData-as-form"]')).toBeNull();
  });
});

describe('das Textfeld speichert nichts Ungültiges', () => {
  it('meldet ungültiges JSON am Feld und behält den letzten gültigen Stand', async () => {
    // A field without a form: only the text.
    await show('element.metric-group', 'metrics', [{ label: 'Umsatz', column: 'umsatz' }]);
    const ta = container.querySelector('textarea')!;
    await type(ta, '[{"label": "Umsatz", ');
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('jsonForm.invalid');
    expect(ta.getAttribute('aria-invalid')).toBe('true');
    // Before: the half-typed text was stored as a string, and the element got a text for a list.
    expect(stored).toEqual([{ label: 'Umsatz', column: 'umsatz' }]);
    expect(ta.value).toBe('[{"label": "Umsatz", ');

    await type(ta, '[{"label": "Gewinn", "column": "gewinn"}]');
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(stored).toEqual([{ label: 'Gewinn', column: 'gewinn' }]);
  });

  it('ein Platzhalter ist ein gültiger Wert, und Leeren leert', async () => {
    await show('element.json-field', 'defaultValue', { a: 1 });
    const ta = container.querySelector('textarea')!;
    await type(ta, '${page.elements.quelle.value}');
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(stored).toBe('${page.elements.quelle.value}');
    await type(ta, '');
    expect(stored).toBe('');
  });
});

describe('„Felder festlegen“ des Formulars (record-form.fields)', () => {
  const more = (row: Element) => click(row.querySelector('[data-testid="json-form-more"]')!);

  it('Pflicht ist ein Haken; abgewählt verschwindet der Schlüssel', async () => {
    schemas = [];
    await show('element.record-form', 'fields', [{ name: 'email', required: true }]);
    const haken = field(rows()[0]!, 'required') as HTMLInputElement;
    expect(haken.checked).toBe(true);
    await click(haken);
    expect(stored).toEqual([{ name: 'email' }]);
  });

  it('Auswahlwerte tippt man mit Komma — das eben getippte Komma bleibt stehen', async () => {
    schemas = [];
    await show('element.record-form', 'fields', [{ name: 'art', type: 'select' }]);
    await more(rows()[0]!);
    const werte = field(rows()[0]!, 'options') as HTMLInputElement;
    await type(werte, 'neu, ');
    expect(werte.value).toBe('neu, ');
    expect(stored).toEqual([{ name: 'art', type: 'select', options: ['neu'] }]);
    await type(werte, 'neu, alt');
    expect(stored).toEqual([{ name: 'art', type: 'select', options: ['neu', 'alt'] }]);
  });

  it('„ganze Zeile“ kennt ja, nein und nicht gesagt — nein ist nicht dasselbe wie nichts', async () => {
    schemas = [];
    await show('element.record-form', 'fields', [{ name: 'notiz' }]);
    await more(rows()[0]!);
    await type(field(rows()[0]!, 'fullWidth'), 'false');
    expect(stored).toEqual([{ name: 'notiz', fullWidth: false }]);
    await type(field(rows()[0]!, 'fullWidth'), '');
    expect(stored).toEqual([{ name: 'notiz' }]);
  });

  it('`optionsSource` bleibt im Eintrag, auch wenn daneben etwas geändert wird', async () => {
    schemas = [];
    const quelle = { ref: 'kunden_liste', valueField: 'id', labelField: 'name' };
    await show('element.record-form', 'fields', [{ name: 'kunde', optionsSource: quelle }]);
    await type(field(rows()[0]!, 'label'), 'Kunde');
    expect(stored).toEqual([{ name: 'kunde', optionsSource: quelle, label: 'Kunde' }]);
  });

  it('Auswahlwerte, die keine einfache Liste sind, öffnen als Text statt etwas zu verlieren', async () => {
    schemas = [];
    await show('element.record-form', 'fields', [
      { name: 'art', options: [{ value: 'a', label: 'A' }] },
    ]);
    expect(container.querySelector('textarea')).not.toBeNull();
    expect(rows()).toHaveLength(0);
  });

  it('eine leere Liste lässt sich aus dem Datenmodell der Tabelle füllen', async () => {
    schemas = [
      {
        collection: 'kunden',
        fields: [
          { name: 'name', label: 'Name', type: 'text', required: true },
          { name: 'art', type: 'select', options: ['neu', 'alt'] },
          { name: 'betreuer', type: 'reference' },
        ],
      },
    ];
    await show('element.record-form', 'fields', '');
    await click(container.querySelector('[data-testid="json-form-prefill"]')!);
    expect(stored).toEqual([
      { name: 'name', label: 'Name', type: 'text', required: true },
      { name: 'art', type: 'select', options: ['neu', 'alt'] },
      // A type the form does not know is left to the data model.
      { name: 'betreuer' },
    ]);
    expect(rows()).toHaveLength(3);
    // Filled, the offer is gone.
    expect(container.querySelector('[data-testid="json-form-prefill"]')).toBeNull();
  });

  it('ohne gespeichertes Datenmodell gibt es das Angebot nicht', async () => {
    schemas = [{ collection: 'andere', fields: [{ name: 'x' }] }];
    await show('element.record-form', 'fields', '');
    expect(container.querySelector('[data-testid="json-form-prefill"]')).toBeNull();
    expect(fieldsFromModel([])).toEqual([]);
  });
});

describe('automatische Prüfung der Barrierefreiheit (ADR 0622)', () => {
  it('Formular und Textfeld mit Meldung haben keine automatisch erkennbaren Barrieren', async () => {
    const { a11yFindings } = await import('../../../../__tests__/a11y-pruefung.js');
    schemas = [];
    await show('element.record-form', 'fields', [{ name: 'art', type: 'select', required: true }]);
    await click(rows()[0]!.querySelector('[data-testid="json-form-more"]')!);
    expect(await a11yFindings(container)).toEqual([]);

    act(() => root?.unmount());
    container.remove();
    await show('element.metric-group', 'metrics', []);
    await type(container.querySelector('textarea')!, '[{');
    expect(await a11yFindings(container)).toEqual([]);
  });
});
