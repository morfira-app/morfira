import type { TFunction } from 'i18next';
import { localizeValue } from '@morfira/token-resolver';
import type { ConfigSchemaField } from '@morfira/types';

/**
 * Texts of the element settings (`app.config_schema`) in the UI language — ADR 0026, Nachtrag
 * Mehrsprachigkeit AP5.
 *
 * The database stays the German source: migrations write `label`, `helpText`, `placeholder`,
 * option labels and `drawer` in German, and the assistant keeps reading that German `definition`.
 * The UI looks the texts up under `schema.<scope>.<field_key>.<part>` in the locale files
 * `locales/schema/{de,en}.json`; a missing key falls back to the German text from the database.
 *
 * The locale files are flat (`"element.agent.label.label": "Bezeichnung"`) so that a diff shows one
 * text per line; `nestKeys` turns them into the nested form i18next reads.
 */

/** What the locale key of a schema text needs from a `config_schema` row. */
export interface SchemaTextRow {
  scope: string;
  field_key: string;
  definition: {
    label?: unknown;
    helpText?: unknown;
    placeholder?: unknown;
    drawer?: unknown;
    options?: { label?: unknown; value?: unknown }[];
  };
}

/** Key segment of an option value — the empty value ("no") cannot be a path segment. */
export function optionKey(value: unknown): string {
  const s = String(value ?? '');
  return s === '' ? '_none' : s;
}

/** Key segment of a drawer name: `Zweite Aktion` → `zweite-aktion`. */
export function drawerKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

/**
 * The German texts of the given rows as flat locale entries (keys without the `schema.` prefix),
 * sorted by key. This is what `locales/schema/de.json` must contain for the export.
 */
export function schemaTextEntries(rows: readonly SchemaTextRow[]): Record<string, string> {
  const out: Record<string, string> = {};
  const put = (key: string, value: unknown) => {
    if (typeof value === 'string' && value.trim() !== '') out[key] = value;
  };
  for (const row of rows) {
    const base = `${row.scope}.${row.field_key}`;
    const def = row.definition;
    put(`${base}.label`, def.label);
    put(`${base}.help`, def.helpText);
    put(`${base}.placeholder`, def.placeholder);
    for (const option of def.options ?? []) {
      put(`${base}.options.${optionKey(option.value)}`, option.label);
    }
    if (typeof def.drawer === 'string' && def.drawer !== '') {
      put(`drawer.${drawerKey(def.drawer)}`, def.drawer);
    }
  }
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/**
 * Flat dotted keys → nested object. Throws when a key is both a text and a parent of another
 * key — i18next could then reach only one of them.
 */
export function nestKeys(flat: Record<string, string>): Record<string, unknown> {
  const root: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(flat)) {
    const parts = key.split('.');
    let node = root;
    for (const part of parts.slice(0, -1)) {
      const next = node[part];
      if (typeof next === 'string') throw new Error(`schema text key collides: ${key}`);
      node = (next as Record<string, unknown> | undefined) ?? (node[part] = {});
    }
    const last = parts[parts.length - 1]!;
    if (last in node) throw new Error(`schema text key collides: ${key}`);
    node[last] = value;
  }
  return root;
}

type SchemaPart = 'label' | 'help' | 'placeholder';

/** A field's label, help text or placeholder in the UI language; `fallback` is the German text. */
export function schemaText(
  t: TFunction,
  scope: string | undefined,
  fieldKey: string,
  part: SchemaPart,
  fallback: string | undefined
): string {
  if (!scope) return fallback ?? '';
  return t(`schema.${scope}.${fieldKey}.${part}`, { defaultValue: fallback ?? '' });
}

/** The label of a select option in the UI language. */
export function schemaOptionLabel(
  t: TFunction,
  scope: string | undefined,
  fieldKey: string,
  option: { label: string; value: unknown }
): string {
  if (!scope) return option.label;
  return t(`schema.${scope}.${fieldKey}.options.${optionKey(option.value)}`, {
    defaultValue: option.label,
  });
}

/** A drawer heading (subheading inside a compartment) in the UI language. */
export function schemaDrawerName(t: TFunction, name: string): string {
  return t(`schema.drawer.${drawerKey(name)}`, { defaultValue: name });
}

/**
 * A schema field with its texts in the UI language — what the properties panel renders.
 *
 * Built-in element types find their texts in the locale files. Element types a skill brings at
 * run time may carry `$i18n` nodes in their definition; those resolve to the UI language first
 * and are the fallback of the lookup. `drawer` stays as stored: it groups the fields and is
 * translated only where it is shown (`schemaDrawerName`). `defaultValue` stays untouched — for a
 * localizable field it is itself an `$i18n` value.
 */
export function localizeSchemaField(
  t: TFunction,
  language: string,
  field: ConfigSchemaField
): ConfigSchemaField {
  const def = field.definition;
  const local = (v: unknown): string | undefined =>
    v === undefined || v === null ? undefined : localizeValue(v, language);
  const label = schemaText(t, field.scope, field.field_key, 'label', local(def.label));
  const helpText = schemaText(t, field.scope, field.field_key, 'help', local(def.helpText));
  const placeholder = schemaText(
    t,
    field.scope,
    field.field_key,
    'placeholder',
    local(def.placeholder)
  );
  return {
    ...field,
    definition: {
      ...def,
      label,
      ...(helpText ? { helpText } : {}),
      ...(placeholder ? { placeholder } : {}),
      ...(def.options
        ? {
            options: def.options.map((o) => ({
              ...o,
              label: schemaOptionLabel(t, field.scope, field.field_key, {
                label: local(o.label) ?? '',
                value: o.value,
              }),
            })),
          }
        : {}),
    },
  };
}

/**
 * Short fingerprint of a German source text (FNV-1a, 32 bit). `locales/schema/en-source.json`
 * keeps it per key: when a migration changes the German text, the fingerprint no longer matches
 * and the guard asks for the English to be checked.
 */
export function textFingerprint(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}
