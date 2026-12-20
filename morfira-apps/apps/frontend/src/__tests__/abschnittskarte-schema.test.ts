// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ABSCHNITTSKARTE_FELD, ABSCHNITTSKARTE_TYPEN } from '@morfira/builder-shared';

/**
 * GUARD for ADR 0479: the field “Als Karte zeigen” (show as card) appears in the editor on exactly the
 * elements that carry the section card — no more, no fewer. Rule 30c (“What the renderer reads, the
 * editor offers”) applies here over a list, not over an interface: the field is read by the shared
 * helper (`abschnittskarteAktiv`), not by every component.
 *
 * Inputs are migration 279 (the list of types in the SQL) and the tracked export
 * `db/schema-export/config-schema.json` — that is where the assistant sees it too (`get_config_help`).
 */

const ROOT = resolve(import.meta.dirname, '../../../..');
/** The migrations that attach the field to types: 279 (AP 1.3), 286 (state, progress, history; ADR 0495). */
const MIGRATIONEN = ['279_abschnittskarte.sql', '286_zustand_fortschritt_verlauf.sql'].map((f) =>
  readFileSync(join(ROOT, 'db/migrations', f), 'utf8')
);
const EXPORT = JSON.parse(
  readFileSync(join(ROOT, 'db/schema-export/config-schema.json'), 'utf8')
) as { fields: Array<{ scope: string; field_key: string; definition: Record<string, unknown> }> };

const typen = Object.keys(ABSCHNITTSKARTE_TYPEN).sort();

describe('Feld „Als Karte zeigen“ (sectionCard)', () => {
  it('die Migrationen nennen zusammen genau die Typen der Liste', () => {
    const ausSql = MIGRATIONEN.flatMap((sql) => {
      const liste = /unnest\(ARRAY\[([\s\S]*?)\]\)/.exec(sql)?.[1] ?? '';
      expect(sql).toContain(`'${ABSCHNITTSKARTE_FELD}'`);
      return [...liste.matchAll(/'([a-z-]+)'/g)].map((m) => m[1]);
    }).sort();
    expect(ausSql).toEqual(typen);
  });

  it('der Export trägt das Feld an genau diesen Elementen — als Ja/Nein, Vorgabe an', () => {
    const mit = EXPORT.fields
      .filter((f) => f.field_key === ABSCHNITTSKARTE_FELD)
      .map((f) => f.scope.replace('element.', ''))
      .sort();
    expect(mit).toEqual(typen);
    for (const f of EXPORT.fields.filter((x) => x.field_key === ABSCHNITTSKARTE_FELD)) {
      expect(f.definition['type'], f.scope).toBe('boolean');
      expect(f.definition['defaultValue'], f.scope).toBe(true);
      expect(f.definition['group'], f.scope).toBe('Darstellung');
    }
  });
});
