import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import { ELEMENT_TYPES_WITH_INITIAL_VALUE } from '@morfira/builder-shared';

/**
 * Every element with a default field has an initial-value calculation (ADR 0161).
 *
 * Without it the server pre-fills nothing on first load, and a source on the element's value
 * waits until someone touches it — exactly F10. The list of default fields comes from the
 * `config_schema` (export), not from memory: a new input element with `defaultValue`
 * is caught here before it starts empty for the user.
 */

const VORGABE_FELDER = new Set([
  'defaultValue',
  'defaultOn',
  'defaultFrom',
  'defaultTo',
  'defaultSelected',
]);

/** Fields that are called “default” but do not preset an element value — with the reason. */
const KEIN_WERT: Record<string, string> = {
  'element.status': 'defaultLabel/defaultColor sind Darstellung eines fremden Werts',
  'element.tree': 'defaultExpanded ist der Aufklapp-Zustand, kein Wert',
};

const schema = JSON.parse(
  readFileSync(
    fileURLToPath(new URL('../../../../db/schema-export/config-schema.json', import.meta.url)),
    'utf8'
  )
) as { fields: { scope: string; field_key: string }[] };

describe('Vorgabe-Felder im config_schema', () => {
  it('haben je Element-Typ eine Anfangswert-Rechnung', () => {
    const mitVorgabe = new Set(
      schema.fields
        .filter((f) => f.scope.startsWith('element.') && VORGABE_FELDER.has(f.field_key))
        .filter((f) => !(f.scope in KEIN_WERT))
        .map((f) => f.scope.slice('element.'.length))
    );
    const fehlt = [...mitVorgabe].filter((t) => !ELEMENT_TYPES_WITH_INITIAL_VALUE.includes(t));
    expect(mitVorgabe.size).toBeGreaterThan(0);
    expect(fehlt).toEqual([]);
  });
});
