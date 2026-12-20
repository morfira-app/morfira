import { describe, it, expect, afterEach, beforeAll } from 'vitest';
import { createElement, act, useState, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
// i18n runs in the test on the default language (en) — the behavior is checked, not the translation.
import '../lib/i18n.js';
import SchemaFieldTable from '../features/admin/schema-editor/SchemaFieldTable.js';
import {
  draftToPayload,
  entscheideVorschlag,
  patchField,
  type DraftField,
} from '../features/admin/schema-editor/schema-draft.js';

/**
 * ADR 0247 — open AI suggestions in the data model editor. The logic is checked by `schema-draft.test.ts`;
 * here it is about what nobody sees there: the row with an open suggestion is **expanded**
 * (a decision you cannot see never gets made), “geraten” (guessed) is visibly next to it, the buttons
 * are wired up, and an adopted meaning also appears in the free-text list.
 */

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLElement;
let root: Root;
let stand: DraftField[] = [];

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
    onEntscheide: (rowId, ziel, annehmen) =>
      setFields((c) => entscheideVorschlag(c, rowId, ziel, annehmen)),
  });
}

function knopf(zeile: Element, text: string): HTMLButtonElement {
  const b = [...zeile.querySelectorAll('button')].find((x) => x.textContent?.includes(text));
  if (!b) throw new Error(`Knopf „${text}" fehlt`);
  return b as HTMLButtonElement;
}

function eintrag(text: string): Element {
  const li = [...container.querySelectorAll('li')].find((x) => x.textContent?.includes(text));
  if (!li) throw new Error(`Eintrag „${text}" fehlt`);
  return li;
}

describe('Offene Bedeutungsvorschläge bestätigen (ADR 0247)', () => {
  it(
    'zeigt sie aufgeklappt mit Beleg-Marke und übernimmt erst auf Knopfdruck',
    { timeout: 20_000 },
    () => {
      mount(
        createElement(Huelle, {
          start: [
            {
              rowId: 'f1',
              name: 'status',
              type: 'select',
              options: ['L', 'X'],
              origin: 'existing',
              vorschlag: {
                valueMeanings: {
                  L: { bedeutung: 'Lieferung', belegt: false },
                  X: { bedeutung: 'storniert', belegt: true },
                },
              },
            },
            {
              rowId: 'f2',
              name: 'name',
              type: 'text',
              origin: 'existing',
              vorschlag: { sensitivity: 'personal' },
            },
          ],
        })
      );
      // Visible without a click on the book symbol — and not yet in the field.
      expect(eintrag('Lieferung').textContent).toContain('guessed');
      expect(eintrag('storniert').textContent).toContain('supported');
      expect(stand[0]?.valueMeanings).toBeUndefined();

      act(() => knopf(eintrag('Lieferung'), 'Reject').click());
      act(() => knopf(eintrag('storniert'), 'Accept').click());
      act(() => knopf(eintrag('Sensitivity'), 'Reject').click());

      expect(stand[0]).toMatchObject({ valueMeanings: { X: 'storniert' }, origin: 'manual' });
      expect(stand[0]?.vorschlag).toBeUndefined();
      expect(stand[1]?.sensitivity).toBeUndefined();
      expect(container.textContent).not.toContain('Lieferung');
      expect(
        draftToPayload({
          collection: 't',
          fields: stand,
          keyField: '',
          loadedFrom: null,
          description: '',
          synonyms: [],
          uniqueGroups: [],
          lock: null,
          retentionYears: null,
          appendOnly: false,
          rules: [],
          transitions: {},
          groupRules: [],
          rowAccess: { ownRowId: null, roles: [] },
        }).fields[0]?.valueMeanings
      ).toEqual({ X: 'storniert' });
    }
  );

  it('trägt eine übernommene Bedeutung auch in die Freitext-Liste eines Textfeldes ein', () => {
    mount(
      createElement(Huelle, {
        start: [
          {
            rowId: 'f1',
            name: 'kz',
            type: 'text',
            origin: 'existing',
            vorschlag: { valueMeanings: { K: { bedeutung: 'Kälte', belegt: true } } },
          },
        ],
      })
    );
    // Expanded on its own: the row stays open after the decision, the free-text list is
    // the same instance — without updating it would not show the adopted entry.
    const buch = container.querySelector('button[aria-expanded]') as HTMLButtonElement;
    act(() => buch.click());
    act(() => knopf(eintrag('Kälte'), 'Accept').click());
    expect(stand[0]?.valueMeanings).toEqual({ K: 'Kälte' });
    expect((container.querySelector('textarea.font-mono') as HTMLTextAreaElement).value).toBe(
      'K = Kälte'
    );
  });
});
