export interface SelectOption {
  value: unknown;
  label: string;
}

/**
 * The six compartments in which the properties of every element stand — in this order
 * (ADR 0082). A seventh compartment "Platzierung" (placement) is built by the editor itself; it is not in the schema,
 * because geometry and auto-refresh belong to the element, not to its type.
 */
export type ConfigFacet = 'Inhalt' | 'Daten' | 'Darstellung' | 'Ordnung' | 'Verhalten' | 'Ausgabe';

export type ConfigFieldRank = 'primary' | 'normal' | 'expert';

export interface SchemaFieldDefinition {
  label: string;
  description?: string;
  type:
    | 'text'
    | 'number'
    | 'boolean'
    | 'select'
    | 'multiselect'
    | 'color'
    | 'icon'
    /** A column of the element's data source, to choose from (ADR 0484). */
    | 'source-column'
    /** A target (address) with a choice from tabs of the page and pages of the app (ADR 0484). */
    | 'link-target'
    | 'json'
    | 'sql'
    | 'token'
    | 'css'
    | 'core-model'
    | 'table-columns'
    | 'table-actions'
    | 'table-row-click'
    | 'table-editing'
    | 'table-field'
    | 'table-fields'
    | 'table-sort'
    | 'table-token-list'
    | 'table-row-format'
    | 'table-row-reorder'
    | 'table-look'
    | 'table-column-groups'
    | 'workflow-source'
    | 'container-slots'
    | 'container-children';
  defaultValue?: unknown;
  required?: boolean;
  options?: SelectOption[];
  validation?: {
    min?: number;
    max?: number;
    pattern?: string;
    maxLength?: number;
  };
  /**
   * The compartment in which the field stands in the editor — one of the six canonical ones (ADR 0082).
   * The order of the compartments is fixed and the same for every element; it used to fall out of the
   * `sort_order` of the first field of a group, which is why there were 37 different orders.
   */
  group?: ConfigFacet;
  /**
   * The number, mirrored from the column `sort_order`. Both are maintained because the editor
   * reads the column and the help generator the definition — they had once
   * drifted apart (ADR 0081), which is why the canon guard checks that they are equal.
   */
  sortOrder?: number;
  /**
   * Optional subheading within a compartment — only for compartments that would otherwise be too full
   * (the table splits "Ordnung" (Order) into rows and columns). The first level is canonical, this
   * second one is freely nameable.
   */
  drawer?: string;
  dependsOn?: {
    field: string;
    /** With `operator: 'in'` a list, otherwise the comparison value. */
    value: unknown;
    operator?: '==' | '!=' | 'in' | 'exists';
  };
  /**
   * Rank instead of place (ADR 0082): an advanced field stays in **its** compartment and lies
   * there behind "+ n weitere" (+ n more) — the earlier `advanced` pulled it into a collection block foreign to its compartment
   * and thereby made 23 groups disappear entirely.
   *
   * - `primary`: core field (3–5 per element), forms the core view; **help text is mandatory**.
   * - `normal`: stands in the compartment.
   * - `expert`: stands in the compartment, behind "+ n weitere" (+ n more).
   */
  rank?: ConfigFieldRank;
  /**
   * Interactions with other fields of the same element, as config paths
   * (`options.virtualized`). So far they stood in three places and in none of them bindingly: as an
   * `if` branch in the renderer, as prose in the help and as knowledge in someone's head. The editor decided
   * nothing, the builder learned nothing — the code silently chose a winner.
   *
   * - `conflictsWith`: If both fields are set, one wins and the other has no effect.
   * - `requires`: Without the named field this one stays ineffective.
   *
   * Evaluated in three places from **one** source: hint on the field in the editor, entry in the
   * problem list of the page, paragraph in the generated help.
   */
  conflictsWith?: string[];
  requires?: string[];
  helpText?: string;
  placeholder?: string;
  multiline?: boolean;
  /** When true, the editor offers a per-locale input and stores an `$i18n` value. */
  localizable?: boolean;
}

export interface ConfigSchemaField {
  id: number;
  scope: string;
  field_key: string;
  definition: SchemaFieldDefinition;
  sort_order: number;
}
