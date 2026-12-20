/**
 * Find unknown fields in an element config (demo findings L7/A4, ADR 0389).
 *
 * `add_element`/`update_element` saved every config raw: `rowActions[].size: "xl"` (a button size
 * that does not exist) and `formatter.params.symbol`/`symbolAfter` (parameters that `money` does not
 * know) were acknowledged with `updated: true` and never took effect. The assistant reported
 * “done”, the user saw nothing — and built around the gap for three runs.
 *
 * Deliberately **hints**, no rejection: a hard check against `config_schema` would raise a false
 * alarm on deliberately open fields (ADR 0124), and a guard with false alarms gets switched off.
 * Only what is unambiguous is checked: the first-level fields and those under `options.` against the
 * field list of the type, plus the entries of columns, row and header actions and the parameters of
 * the formatters against their known keys.
 */

/** Fields that the frame of every element reads — they appear in no `config_schema`. */
export const RAHMEN_FELDER: readonly string[] = [
  'visibility',
  'refreshIntervalSec',
  'roles',
  'writeRoles',
  'help',
  'description',
];

/** Fields of a table action (`TableActionDef` + `ElementActionDef`, guard in the frontend). */
export const TABELLEN_AKTION_FELDER: readonly string[] = [
  'type',
  'url',
  'eventName',
  'actionId',
  'targetRefs',
  'reloadRefs',
  'resultMappings',
  'clearRefs',
  'focusRef',
  'successUrl',
  'label',
  'builtin',
  'icon',
  'iconOnly',
  'hint',
  'params',
  'confirm',
  'variant',
  'bulk',
  'placement',
  'visibleIf',
  'disabledIf',
  'iconMap',
];

/** Fields of a table column (`ColumnDef` in `TableElement.tsx`, guard in the frontend). */
export const TABELLEN_SPALTEN_FELDER: readonly string[] = [
  'field',
  'title',
  'width',
  'align',
  'visible',
  'sortable',
  'headerFilter',
  'filter',
  'footer',
  'headerAggregate',
  'computed',
  'formatter',
  'edit',
  'cellFormat',
  'frozen',
  'responsivePriority',
  'description',
];

/** Parameters per formatter (`formatCell`, catalog in the table help — ADR 0386). */
export const FORMATTER_PARAMETER: Readonly<Record<string, readonly string[]>> = {
  money: ['currency', 'precision'],
  number: ['precision', 'suffix', 'suffixField'],
  percent: ['precision', 'factor'],
  datetime: ['dateStyle', 'timeStyle', 'invalidPlaceholder'],
  relativeTime: ['dateStyle', 'timeStyle'],
  duration: ['unit'],
  bytes: ['precision'],
  badge: ['labels', 'colors'],
  traffic: ['green', 'yellow', 'red'],
  progress: ['min', 'max', 'color', 'legend'],
  tickCross: ['allowEmpty'],
  link: ['url', 'urlField', 'labelField', 'target'],
  highlight: ['terms', 'termsField'],
  shortId: ['length'],
  star: ['stars'],
  image: ['urlPrefix', 'width', 'height', 'alt'],
  color: [],
  downloadLink: ['urlTemplate', 'labelTemplate', 'icon', 'target'],
  rownum: [],
};

export interface ConfigHinweis {
  /** Fundstelle, z. B. `options.rowActions[0].size`. */
  pfad: string;
  /** What exists there — the list from which the assistant can choose. */
  vorhanden: readonly string[];
}

const istObjekt = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Unknown fields of the config of an element of type `elementType`. `schemaKeys` are the `field_key`s of its
 * `config_schema` (`columns`, `options.pageSize` …); without them (runtime type, schema not loaded)
 * the first level is not checked.
 */
export function unbekannteConfigFelder(
  elementType: string,
  config: unknown,
  schemaKeys: readonly string[]
): ConfigHinweis[] {
  if (!istObjekt(config)) return [];
  const out: ConfigHinweis[] = [];

  if (schemaKeys.length > 0) {
    const oben = new Set([...schemaKeys.map((k) => k.split('.')[0]!), ...RAHMEN_FELDER]);
    const optionen = schemaKeys.filter((k) => k.startsWith('options.')).map((k) => k.slice(8));
    for (const key of Object.keys(config)) {
      if (!oben.has(key)) out.push({ pfad: key, vorhanden: [...oben].sort() });
    }
    const opts = config['options'];
    if (optionen.length > 0 && istObjekt(opts)) {
      const bekannt = new Set(optionen.map((k) => k.split('.')[0]!));
      for (const key of Object.keys(opts)) {
        if (!bekannt.has(key)) out.push({ pfad: `options.${key}`, vorhanden: [...bekannt].sort() });
      }
    }
  }

  // Columns and actions only for the table: other types name their columns differently (the
  // detail card reads `column`/`label`, ADR 0126) — there every hint would be a false alarm.
  if (elementType !== 'table') return out;
  const opts = istObjekt(config['options']) ? config['options'] : {};
  for (const liste of ['rowActions', 'headerActions'] as const) {
    const eintraege = opts[liste];
    if (!Array.isArray(eintraege)) continue;
    eintraege.forEach((a, i) => {
      if (!istObjekt(a)) return;
      for (const key of Object.keys(a)) {
        if (!TABELLEN_AKTION_FELDER.includes(key)) {
          out.push({ pfad: `options.${liste}[${i}].${key}`, vorhanden: TABELLEN_AKTION_FELDER });
        }
      }
    });
  }

  const spalten = config['columns'];
  if (Array.isArray(spalten)) {
    spalten.forEach((c, i) => {
      if (!istObjekt(c)) return;
      for (const key of Object.keys(c)) {
        if (!TABELLEN_SPALTEN_FELDER.includes(key)) {
          out.push({ pfad: `columns[${i}].${key}`, vorhanden: TABELLEN_SPALTEN_FELDER });
        }
      }
      const f = c['formatter'];
      if (!istObjekt(f) || typeof f['type'] !== 'string') return;
      const erlaubt = FORMATTER_PARAMETER[f['type']];
      if (!erlaubt) {
        out.push({
          pfad: `columns[${i}].formatter.type`,
          vorhanden: Object.keys(FORMATTER_PARAMETER),
        });
        return;
      }
      if (istObjekt(f['params'])) {
        for (const key of Object.keys(f['params'])) {
          if (!erlaubt.includes(key)) {
            out.push({ pfad: `columns[${i}].formatter.params.${key}`, vorhanden: erlaubt });
          }
        }
      }
    });
  }
  return out;
}

/** The hints as sentences for the assistant's tool response. */
export function configHinweisText(h: ConfigHinweis): string {
  return `Unknown config field "${h.pfad}" — saved but it has NO effect. Known here: ${
    h.vorhanden.length > 0 ? h.vorhanden.join(', ') : '(none)'
  }.`;
}
