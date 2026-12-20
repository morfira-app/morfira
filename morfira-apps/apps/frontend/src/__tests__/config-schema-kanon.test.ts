// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  FACET_ORDER,
  FIELD_DUDEN,
  RANKS,
  facetRange,
} from '../features/page-editor/config-facets.js';
import type { ConfigFacet, ConfigFieldRank, SchemaFieldDefinition } from '@morfira/types';

/**
 * Guard for the properties canon (ADR 0082).
 *
 * Before it there were 27 group names, 37 different group orders across 61 elements and 141
 * fields that a second ordering attribute (`advanced`) tore out of their group. None of it was
 * intended — it was the sum of many migrations, none of which checked against the existing data.
 * That is exactly what this test does: it pins down the canon that `config-facets.ts` describes.
 *
 * Input is the tracked export `db/schema-export/config-schema.json` (`pnpm db:schema-export`)
 * — CI has no database, and a guard that only runs where an instance happens to stand
 * does not catch the migration with the wrong facet.
 */

const ROOT = resolve(import.meta.dirname, '../../../..');
const EXPORT_FILE = join(ROOT, 'db/schema-export/config-schema.json');
const MIGRATIONS_DIR = join(ROOT, 'db/migrations');

interface ExportedField {
  scope: string;
  field_key: string;
  sort_order: number;
  definition: SchemaFieldDefinition;
}

const exported = JSON.parse(readFileSync(EXPORT_FILE, 'utf8')) as {
  migrationLevel: number;
  fields: ExportedField[];
};
const fields = exported.fields;
const label = (f: ExportedField) => `${f.scope}.${f.field_key}`;

describe('Eigenschaften-Kanon (ADR 0082)', () => {
  it('der Export ist nicht gegen die Migrationen gedriftet', () => {
    // The highest migration that touches `config_schema` must be in the export — otherwise
    // all following assertions check a stale state and falsely report “green”.
    const level = readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .filter((f) => readFileSync(join(MIGRATIONS_DIR, f), 'utf8').includes('config_schema'))
      .map((f) => Number.parseInt(f.slice(0, 3), 10))
      .reduce((a, b) => Math.max(a, b), 0);
    expect(
      exported.migrationLevel,
      `Migration ${level} berührt config_schema, der Export steht auf ${exported.migrationLevel}. ` +
        `Bitte "pnpm db:schema-export" laufen lassen und das Ergebnis mitcommitten.`
    ).toBe(level);
  });

  it('jedes Feld steht in einem der sechs Fächer', () => {
    const fremd = fields.filter((f) => !FACET_ORDER.includes(f.definition.group as ConfigFacet));
    expect(fremd.map((f) => `${label(f)} → ${f.definition.group}`)).toEqual([]);
  });

  it('die Nummer liegt im Kreis ihres Fachs', () => {
    const daneben = fields.filter((f) => {
      const [min, max] = facetRange(f.definition.group as ConfigFacet);
      return f.sort_order < min || f.sort_order > max;
    });
    expect(daneben.map((f) => `${label(f)} → ${f.sort_order}`)).toEqual([]);
  });

  it('keine zwei Felder eines Elements teilen sich eine Nummer', () => {
    const gesehen = new Map<string, string>();
    const doppelt: string[] = [];
    for (const f of fields) {
      const key = `${f.scope}#${f.sort_order}`;
      const vorher = gesehen.get(key);
      if (vorher) doppelt.push(`${label(f)} und ${f.scope}.${vorher} → ${f.sort_order}`);
      else gesehen.set(key, f.field_key);
    }
    // Until ADR 0081 the order of the query decided which field comes first when
    // the number was the same — that is, nobody.
    expect(doppelt).toEqual([]);
  });

  it('Spalte und Definition nennen dieselbe Nummer', () => {
    // The editor reads `sort_order`, the help generator `definition.sortOrder`; they had drifted apart
    // once before (ADR 0081).
    const uneins = fields.filter((f) => f.definition.sortOrder !== f.sort_order);
    expect(uneins.map((f) => `${label(f)}: ${f.sort_order} vs. ${f.definition.sortOrder}`)).toEqual(
      []
    );
  });

  it('kein Feld trägt noch `advanced`', () => {
    // The second ordering attribute has become the rank; if it came back, there would again be two
    // competing orders and 23 invisible groups.
    const alt = fields.filter((f) => 'advanced' in f.definition);
    expect(alt.map(label)).toEqual([]);
  });

  it('jedes Feld hat einen Rang', () => {
    const ohne = fields.filter((f) => !RANKS.includes(f.definition.rank as ConfigFieldRank));
    expect(ohne.map((f) => `${label(f)} → ${f.definition.rank ?? '—'}`)).toEqual([]);
  });

  it('Duden-Feldschlüssel tragen überall dieselbe Beschriftung', () => {
    const abweichend = fields
      .filter((f) => FIELD_DUDEN[f.field_key] !== undefined)
      .filter((f) => f.definition.label !== FIELD_DUDEN[f.field_key])
      .map((f) => `${label(f)}: „${f.definition.label}" statt „${FIELD_DUDEN[f.field_key]}"`);
    expect(abweichend).toEqual([]);
  });

  it('jedes Kernfeld erklärt sich', () => {
    // The core view shows only `primary` — without help text it would be a list of unexplained
    // switches, and a beginner sees exactly it first.
    const stumm = fields
      .filter((f) => f.definition.rank === 'primary')
      .filter((f) => !f.definition.helpText?.trim())
      .map(label);
    expect(stumm).toEqual([]);
  });

  it('jede Sichtbarkeitsbedingung zeigt auf ein Feld desselben Elements', () => {
    const keys = new Map<string, Set<string>>();
    for (const f of fields) {
      if (!keys.has(f.scope)) keys.set(f.scope, new Set());
      keys.get(f.scope)!.add(f.field_key);
    }
    const kaputt = fields
      .filter((f) => f.definition.dependsOn)
      .filter((f) => !keys.get(f.scope)?.has(f.definition.dependsOn!.field))
      .map((f) => `${label(f)} → ${f.definition.dependsOn!.field}`);
    // A typo in the target field hides the field permanently — silently, because nobody looks for a
    // field they do not know is missing.
    expect(kaputt).toEqual([]);
  });

  it('Schubladen gibt es nur, wo ein Fach sonst zu voll wäre', () => {
    const proFach = new Map<string, ExportedField[]>();
    for (const f of fields) {
      const key = `${f.scope}#${f.definition.group}`;
      proFach.set(key, [...(proFach.get(key) ?? []), f]);
    }
    const zuFrueh = [...proFach.entries()]
      .filter(([, fs]) => fs.some((f) => f.definition.drawer) && fs.length <= 6)
      .map(([key, fs]) => `${key} (${fs.length} Felder)`);
    // The second level is meant for the table, not as a way out of the first.
    expect(zuFrueh).toEqual([]);
  });

  it('die Fächer stehen für jedes Element in derselben Reihenfolge', () => {
    const proScope = new Map<string, ExportedField[]>();
    for (const f of fields) proScope.set(f.scope, [...(proScope.get(f.scope) ?? []), f]);
    const verdreht: string[] = [];
    for (const [scope, fs] of proScope) {
      const folge = [...fs]
        .sort((a, b) => a.sort_order - b.sort_order)
        .map((f) => f.definition.group as ConfigFacet);
      const ohneWiederholung = folge.filter((g, i) => g !== folge[i - 1]);
      const einmalig = new Set(ohneWiederholung);
      if (einmalig.size !== ohneWiederholung.length)
        verdreht.push(`${scope}: ${folge.join(' → ')}`);
    }
    // A facet may stand in only one place in the panel — otherwise you look for the same thing twice.
    expect(verdreht).toEqual([]);
  });
});

/**
 * The drift anchor above only protects if it also **runs**.
 *
 * Its Turbo inputs named only `db/migrations/*app_templates*.sql`. Every other migration
 * let the cache hit: the test did not run, the gate reported green, and the export kept drifting
 * unnoticed — exactly the state the anchor is meant to prevent. It was noticed only
 * when migration 146 ran against an export at state 145 and the full gate passed anyway.
 *
 * The same trap as with the bundle guard, which needed `bundles/**` in its inputs.
 */
describe('der Wächter läuft, wenn er gebraucht wird', () => {
  it('führt Migrationen und Export als Turbo-Eingaben', () => {
    const turbo = JSON.parse(readFileSync(join(ROOT, 'turbo.json'), 'utf8')) as {
      tasks?: Record<string, { inputs?: string[] }>;
    };
    const inputs = turbo.tasks?.['@morfira/frontend#test']?.inputs ?? [];
    expect(inputs, 'jede Migration löst den Anker aus').toContain('../../db/migrations/**');
    expect(inputs, 'und eine Änderung am Export ebenso').toContain('../../db/schema-export/**');
  });
});
