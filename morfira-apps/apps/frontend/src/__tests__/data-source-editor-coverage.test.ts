import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * **What the renderer reads, the editor must offer — for data sources too.**
 *
 * Rule 30c and its guard `config-schema-coverage.test.ts` apply to the element config: they
 * compare the interfaces of the element components against the `config_schema`. The `data_source`
 * falls through this grid — it has no `config_schema` but a hand-written form.
 * And that is exactly where the gap was: `headers`, `body` and `apiPaging` had always been evaluated by the backend
 * and never offered in the editor. Whoever needed them had to write the data source by hand into the
 * database (ADR 0115).
 *
 * The guard therefore compares the **Zod schema** (the truth about the fields) against the
 * editor's source text. It is deliberately coarse: it only asks whether the field name appears at all.
 * It cannot recognize that a field is offered that nobody maintains — but it can recognize that one is **missing**.
 */
const HIER = dirname(fileURLToPath(import.meta.url));
const SCHEMA = join(HIER, '../../../../packages/zod-schemas/src/data-source.ts');
const EDITOR = join(HIER, '../features/page-editor/DataSourceEditor.tsx');
/** Field groups of one source kind that the editor renders from their own file. */
const FELDGRUPPEN = [join(HIER, '../features/page-editor/AgentSourceFields.tsx')];

/** Fields that are deliberately missing in the editor — each with a reason, otherwise a silent list grows here. */
const AUSNAHMEN: Record<string, string> = {
  type: 'die Art wählt der Auswahlkasten oben, nicht ein Feld',
  connectionQuery: 'Altbestand: `query` ist der gepflegte Weg',
  staticData: 'die `static`-Quelle entsteht beim Import, nicht im Panel',
  body: 'POST-Rumpf: erst mit dem Rumpf-Editor sinnvoll (offen)',
  where: 'Operator-Filter haben ihren eigenen Editor im Tabellen-Fach',
  lookups: 'Relationen werden über `resolveReferences` gepflegt, nicht einzeln',
  assistant: 'die Assistenten-Freigabe hat ihr eigenes Formular (AssistantReleaseFields)',
  offset: 'nur programmatisch (Server-Paging setzt ihn)',
  refreshInterval:
    'ohne Wirkung; die wirksame Einstellung ist `refreshIntervalSec` in der Element-Config',
};

/** The first-level field names of the `dataSourceSchema`. */
function schemaFelder(): string[] {
  const quelle = readFileSync(SCHEMA, 'utf-8');
  const beginn = quelle.indexOf('export const dataSourceSchema');
  expect(beginn).toBeGreaterThan(-1);
  const block = quelle.slice(beginn, quelle.indexOf('\n});', beginn));
  const ohneKommentare = block.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  // Field rows are `  name: z.…` or `  name: recordFilterSchema…` at exactly one level.
  return [...ohneKommentare.matchAll(/^ {2}(\w+):\s/gm)].map((m) => m[1] as string);
}

describe('Der Datenquellen-Editor bietet an, was das Schema kennt (ADR 0115)', () => {
  const felder = schemaFelder();
  const hauptdatei = readFileSync(EDITOR, 'utf-8');
  const editor = [hauptdatei, ...FELDGRUPPEN.map((f) => readFileSync(f, 'utf-8'))].join('\n');

  it('the editor renders every field group it is checked with', () => {
    for (const datei of FELDGRUPPEN) {
      const name = datei.slice(datei.lastIndexOf('/') + 1).replace(/\.tsx$/, '');
      expect(hauptdatei).toContain(`<${name}`);
    }
  });

  it('findet die Felder des Schemas (Annahme des Wächters intakt)', () => {
    expect(felder.length).toBeGreaterThan(15);
    expect(felder).toContain('endpoint');
    expect(felder).toContain('queryParams');
  });

  it('jedes Feld ist im Editor pflegbar oder steht mit Grund in der Ausnahmeliste', () => {
    const fehlend = felder.filter((f) => !(f in AUSNAHMEN) && !editor.includes(f));
    expect(fehlend).toEqual([]);
  });

  it('die Ausnahmeliste nennt keine Felder, die es nicht mehr gibt', () => {
    expect(Object.keys(AUSNAHMEN).filter((f) => !felder.includes(f))).toEqual([]);
  });
});
