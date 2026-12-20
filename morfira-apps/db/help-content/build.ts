import { readFile } from 'fs/promises';
import { join } from 'path';
import { renderHelpDoc, type HelpLang, type HelpSpec, type ParamRow } from './render.js';
import {
  applyHelpOverlay,
  type HelpModule,
  type HelpOverlay,
  type HelpOverlayRefusal,
} from './i18n.js';
import { ELEMENT_SPECS } from './elements.js';
import { ACTION_STEP_SPECS } from './actions.js';
import { REPORT_BLOCK_SPECS } from './reports.js';
import { WORKFLOW_STEP_SPECS } from './workflows.js';
import { DESIGN_SPECS } from './design.js';
import { BRANCHE_SPECS } from './branche.js';
import { ANLEITUNG_SPECS } from './anleitung.js';

/**
 * What the help generator writes, as a pure function of its inputs (Mehrsprachigkeit AP6) — the
 * specs, the overlays, the `config_schema` rows of the elements and, for English, the schema texts of
 * the frontend. `db/generate-help-docs.ts` reads those inputs (the rows LIVE from the database) and
 * writes the result; the guard `help-zweisprachig.test.ts` builds the English tree from the schema
 * export and compares it with the committed files.
 */

const LOCALES_DIR = join(import.meta.dirname, '..', '..', 'apps', 'frontend', 'src', 'locales');

/** The categories in the order of the skill index, with their spec module and specs. */
export const HELP_SPEC_CATEGORIES: Array<[string, HelpModule, Record<string, HelpSpec>]> = [
  ['element', 'elements', ELEMENT_SPECS],
  ['action_step', 'actions', ACTION_STEP_SPECS],
  ['report_block', 'reports', REPORT_BLOCK_SPECS],
  ['workflow_step', 'workflows', WORKFLOW_STEP_SPECS],
  ['design', 'design', DESIGN_SPECS],
  ['branche', 'branche', BRANCHE_SPECS],
  ['anleitung', 'anleitung', ANLEITUNG_SPECS],
];

/** A `config_schema` row of an element as the generator reads it. */
export interface SchemaRow {
  scope: string;
  field_key: string;
  definition: SchemaDef;
}

export interface SchemaDef {
  type?: string;
  label?: string;
  group?: string;
  defaultValue?: unknown;
  placeholder?: string;
  helpText?: string;
  advanced?: boolean;
  options?: Array<{ value: string; label?: string }>;
  rank?: string;
  dependsOn?: { field: string; value: unknown; operator?: string };
  /** Interactions with other fields of the same element (ADR 0072). */
  conflictsWith?: string[];
  requires?: string[];
}

/** The fixed phrases of an element parameter row, per language. */
export interface ParamPhrases {
  typeLabels: Record<string, string>;
  options: string;
  example: string;
  dependsIn: (field: string, values: string) => string;
  dependsExists: (field: string) => string;
  dependsNot: (field: string, value: string) => string;
  dependsEq: (field: string, value: string) => string;
  conflicts: string;
  requires: string;
  expert: string;
  primary: string;
  group: string;
}

const TYPE_LABELS: Record<string, string> = {
  token: 'Text/Token',
  text: 'Text',
  select: 'Auswahl',
  multiselect: 'Mehrfachauswahl',
  boolean: 'Ja/Nein',
  number: 'Zahl',
  json: 'JSON',
  color: 'Farbe',
  icon: 'Icon',
  'source-column': 'Spalte',
  'link-target': 'Adresse',
  'container-slots': 'JSON',
  'container-children': 'JSON',
};

export const PARAM_PHRASES: Record<HelpLang, ParamPhrases> = {
  de: {
    typeLabels: TYPE_LABELS,
    options: 'Optionen: ',
    example: 'z. B. ',
    dependsIn: (f, v) => `nur wenn ${f} einen dieser Werte hat: ${v}`,
    dependsExists: (f) => `nur wenn ${f} gesetzt ist`,
    dependsNot: (f, v) => `nur wenn ${f} ≠ ${v}`,
    dependsEq: (f, v) => `nur wenn ${f} = ${v}`,
    conflicts: 'schließt sich aus mit ',
    requires: 'wirkungslos ohne ',
    expert: 'fortgeschritten',
    primary: 'Kernfeld',
    group: 'Fach',
  },
  en: {
    typeLabels: {
      token: 'Text/token',
      text: 'Text',
      select: 'Selection',
      multiselect: 'Multiple selection',
      boolean: 'Yes/No',
      number: 'Number',
      json: 'JSON',
      color: 'Color',
      icon: 'Icon',
      'source-column': 'Column',
      'link-target': 'Address',
      'container-slots': 'JSON',
      'container-children': 'JSON',
    },
    options: 'Options: ',
    example: 'e.g. ',
    dependsIn: (f, v) => `only if ${f} has one of these values: ${v}`,
    dependsExists: (f) => `only if ${f} is set`,
    dependsNot: (f, v) => `only if ${f} ≠ ${v}`,
    dependsEq: (f, v) => `only if ${f} = ${v}`,
    conflicts: 'excludes ',
    requires: 'no effect without ',
    expert: 'advanced',
    primary: 'core field',
    group: 'Group',
  },
};

/**
 * Where the visible texts of a schema row come from. German: the definition itself (the database is
 * the German source). Other languages: the schema texts of the frontend (`<scope>.<field>.<part>`)
 * and the group names of the properties panel; a missing text is recorded, not filled with German.
 */
export interface SchemaTextSource {
  text: (
    scope: string,
    fieldKey: string,
    part: 'label' | 'help' | 'placeholder',
    de: string
  ) => string;
  group: (group: string) => string;
  missing: string[];
}

export const GERMAN_TEXTS: SchemaTextSource = {
  text: (_scope, _fieldKey, _part, de) => de,
  group: (group) => group,
  missing: [],
};

/** The schema texts of `lang` from the frontend locale files (`apps/frontend/src/locales`). */
export async function schemaTextSource(
  lang: HelpLang,
  localesDir: string = LOCALES_DIR
): Promise<SchemaTextSource> {
  const read = async (file: string) =>
    JSON.parse(await readFile(join(localesDir, file), 'utf8')) as Record<string, unknown>;
  const [schema, ui] = await Promise.all([read(`schema/${lang}.json`), read(`${lang}.json`)]);
  const facets = ((ui['configForm'] as Record<string, unknown> | undefined)?.['facet'] ??
    {}) as Record<string, string>;
  const source: SchemaTextSource = {
    missing: [],
    text: (scope, fieldKey, part, de) => {
      const key = `${scope}.${fieldKey}.${part}`;
      const value = schema[key];
      if (typeof value === 'string' && value !== '') return value;
      source.missing.push(`schema/${lang}.json: ${key}`);
      return de;
    },
    group: (group) => {
      const value = facets[group];
      if (typeof value === 'string' && value !== '') return value;
      source.missing.push(`${lang}.json: configForm.facet.${group}`);
      return group;
    },
  };
  return source;
}

function stringifyDefault(v: unknown): string {
  if (v === undefined || v === null || v === '') return '';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

/** A config_schema definition → parameter row of the help table. */
export function defToParamRow(
  scope: string,
  fieldKey: string,
  def: SchemaDef,
  phrases: ParamPhrases = PARAM_PHRASES.de,
  texts: SchemaTextSource = GERMAN_TEXTS
): ParamRow {
  const descParts: string[] = [];
  if (def.helpText) descParts.push(texts.text(scope, fieldKey, 'help', def.helpText));
  if (def.options && def.options.length > 0) {
    descParts.push(phrases.options + def.options.map((o) => `\`${o.value}\``).join(', '));
  }
  if (def.placeholder && !def.helpText)
    descParts.push(phrases.example + texts.text(scope, fieldKey, 'placeholder', def.placeholder));
  if (def.dependsOn) {
    const field = `\`${def.dependsOn.field}\``;
    descParts.push(
      def.dependsOn.operator === 'in'
        ? phrases.dependsIn(
            field,
            (Array.isArray(def.dependsOn.value) ? def.dependsOn.value : [def.dependsOn.value])
              .map((v) => `\`${stringifyDefault(v)}\``)
              .join(', ')
          )
        : def.dependsOn.operator === 'exists'
          ? phrases.dependsExists(field)
          : def.dependsOn.operator === '!='
            ? phrases.dependsNot(field, `\`${stringifyDefault(def.dependsOn.value)}\``)
            : phrases.dependsEq(field, `\`${stringifyDefault(def.dependsOn.value)}\``)
    );
  }
  // Interactions now stand in the schema instead of in hand-written prose (ADR 0072) — so
  // the generator writes them itself and they can no longer deviate from the implementation.
  if (def.conflictsWith && def.conflictsWith.length > 0) {
    descParts.push(phrases.conflicts + def.conflictsWith.map((k) => `\`${k}\``).join(', '));
  }
  // A `requires` on the same field that `dependsOn` already names says nothing new: the editor
  // hides the field then anyway. Printing both gave “only if X = true ineffective
  // without X” — correct, but unreadable.
  const requires = (def.requires ?? []).filter((k) => k !== def.dependsOn?.field);
  if (requires.length > 0) {
    descParts.push(phrases.requires + requires.map((k) => `\`${k}\``).join(', '));
  }
  // Slot and rank instead of group and `advanced` (ADR 0082): the rank says where in the slot the field
  // stands — `expert` sits behind “+ n weitere” (+ n more), `primary` forms the core view.
  const rankNote =
    def.rank === 'expert'
      ? `, ${phrases.expert}`
      : def.rank === 'primary'
        ? `, ${phrases.primary}`
        : '';
  if (def.group) descParts.push(`(${phrases.group}: ${texts.group(def.group)}${rankNote})`);
  else if (rankNote) descParts.push(`(${rankNote.slice(2)})`);

  return {
    label:
      def.label == null ? fieldKey : def.label && texts.text(scope, fieldKey, 'label', def.label),
    key: `config.${fieldKey}`,
    type: phrases.typeLabels[def.type ?? 'text'] ?? def.type ?? 'Text',
    required: false,
    default: stringifyDefault(def.defaultValue),
    desc: descParts.join(' ') || '—',
  };
}

/** The parameter rows per element type in one language; missing texts land in `texts.missing` per type. */
export function elementParams(
  rows: SchemaRow[],
  lang: HelpLang,
  texts: SchemaTextSource
): { params: Map<string, ParamRow[]>; missing: Map<string, string[]> } {
  const params = new Map<string, ParamRow[]>();
  const missing = new Map<string, string[]>();
  for (const r of rows) {
    const typeKey = r.scope.replace(/^element\./, '');
    const before = texts.missing.length;
    const list = params.get(typeKey) ?? [];
    list.push(defToParamRow(r.scope, r.field_key, r.definition, PARAM_PHRASES[lang], texts));
    params.set(typeKey, list);
    if (texts.missing.length > before) {
      missing.set(typeKey, [...(missing.get(typeKey) ?? []), ...texts.missing.slice(before)]);
    }
  }
  return { params, missing };
}

/** The fixed text of the skill index, per language. */
export const SKILL_PHRASES: Record<
  HelpLang,
  { head: string[]; categories: Record<string, string> }
> = {
  de: {
    head: [
      '---',
      'name: morfira-apps-bausteine',
      'description: >-',
      '  Nachschlagewerk aller konfigurierbaren Morfira-Bausteine (Page-Elemente, Action-Steps,',
      '  Report-Bloecke, Workflow-Steps): Konfigurations-Schluessel, valide JSON-Beispiele, Grenzen',
      '  und Stolperfallen. Nutzen, wenn ein Baustein konfiguriert, erzeugt oder erklaert werden soll.',
      '---',
      '',
      '# Morfira-Bausteine',
      '',
      'Jeder Baustein hat eine eigene Datei `<kategorie>/<typ>.md` mit fester Struktur',
      '(Überblick · Voraussetzungen & Grenzen · Optionen & Parameter · Beispiele · Tipps · Vertiefung).',
      'Erst den passenden Typ im Index unten wählen, dann **nur dessen Datei** lesen.',
      'Alle ```json-Beispiele sind vollständig und schema-validiert (```jsonc = bewusst illustrativ).',
      '',
    ],
    categories: {
      element: 'Page-Elemente',
      action_step: 'Action-Steps',
      report_block: 'Report-Blöcke',
      workflow_step: 'Workflow-Steps',
      design: 'Design-Leitfäden',
      branche: 'Branchen-Leitfäden',
      anleitung: 'Anleitungen',
    },
  },
  en: {
    head: [
      '---',
      'name: morfira-apps-building-blocks',
      'description: >-',
      '  Reference of all configurable Morfira building blocks (page elements, action steps,',
      '  report blocks, workflow steps): configuration keys, valid JSON examples, limits',
      '  and pitfalls. Use it when a building block is to be configured, created or explained.',
      '---',
      '',
      '# Morfira building blocks',
      '',
      'Every building block has a file of its own, `<category>/<type>.md`, with a fixed structure',
      '(Overview · Requirements & limits · Options & parameters · Examples · Tips · In depth).',
      'First pick the matching type in the index below, then read **only its file**.',
      'All ```json examples are complete and schema-validated (```jsonc = deliberately illustrative).',
      '',
    ],
    categories: {
      element: 'Page elements',
      action_step: 'Action steps',
      report_block: 'Report blocks',
      workflow_step: 'Workflow steps',
      design: 'Design guides',
      branche: 'Trade guides',
      anleitung: 'How-to guides',
    },
  },
};

/**
 * Skill index (ADR 0060): makes docs/help/ as a whole an agent skill bundle —
 * SKILL.md is the small entry point (guide + type index with short descriptions),
 * the individual files deliver the depth only on demand (progressive disclosure).
 * Deliberately lies NEXT TO the category folders; help:seed reads only those and leaves out SKILL.md.
 * The English index lists the topics that have an English file.
 */
export function renderSkillIndex(
  lang: HelpLang,
  categories: Array<[string, Record<string, HelpSpec>]>
): string {
  const phrases = SKILL_PHRASES[lang];
  const out: string[] = [...phrases.head];
  for (const [category, specs] of categories) {
    if (Object.keys(specs).length === 0) continue;
    out.push(`## ${phrases.categories[category] ?? category}`, '');
    for (const [typeKey, spec] of Object.entries(specs)) {
      out.push(`- [\`${typeKey}\`](${category}/${typeKey}.md) — ${spec.summary}`);
    }
    out.push('');
  }
  return out.join('\n').trimEnd() + '\n';
}

/** The documents of one language: path relative to its tree → content, plus what was left out. */
export interface BuiltLanguage {
  files: Map<string, string>;
  /** `<category>/<type>` of the topics without a complete, current translation. */
  untranslated: string[];
  refused: HelpOverlayRefusal[];
  /** Element types whose schema texts are missing in the language, with the missing keys. */
  missingSchemaTexts: Map<string, string[]>;
}

/**
 * Builds every document of `lang`: German from the specs as they are, any other language from the
 * specs with the overlay applied — a topic whose overlay is incomplete or refused, or whose element
 * lacks schema texts, is left out. `rows` must be sorted by scope, sort_order, field_key.
 */
export function buildHelpLanguage(
  lang: HelpLang,
  rows: SchemaRow[],
  texts: SchemaTextSource,
  overlays: (module: HelpModule) => HelpOverlay
): BuiltLanguage {
  const params = elementParams(rows, lang, texts);
  const out: BuiltLanguage = {
    files: new Map(),
    untranslated: [],
    refused: [],
    missingSchemaTexts: lang === 'de' ? new Map() : params.missing,
  };
  const written: Array<[string, Record<string, HelpSpec>]> = [];
  for (const [category, module, specs] of HELP_SPEC_CATEGORIES) {
    const overlay = lang === 'de' ? {} : overlays(module);
    const done: Record<string, HelpSpec> = {};
    for (const [typeKey, source] of Object.entries(specs)) {
      let spec: HelpSpec | null = source;
      if (lang !== 'de') {
        const applied = applyHelpOverlay(category, typeKey, source, overlay);
        out.refused.push(...applied.refused);
        spec = applied.spec;
        if (category === 'element' && params.missing.has(typeKey)) spec = null;
      }
      if (!spec) {
        out.untranslated.push(`${category}/${typeKey}`);
        continue;
      }
      const live = category === 'element' ? params.params.get(typeKey) : undefined;
      const merged: HelpSpec = live ? { ...spec, params: live } : spec;
      out.files.set(`${category}/${typeKey}.md`, renderHelpDoc(typeKey, merged, lang));
      done[typeKey] = spec;
    }
    written.push([category, done]);
  }
  // The German index always exists; another language's lists what it has, or is left out.
  if (lang === 'de' || out.files.size > 0) {
    out.files.set('SKILL.md', renderSkillIndex(lang, written));
  }
  return out;
}
