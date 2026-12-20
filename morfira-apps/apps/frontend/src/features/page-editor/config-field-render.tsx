import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { isI18nNode } from '@morfira/token-resolver';
import { ModelSelect } from '../admin/ModelSelect.js';
import TableColumnsEditor from './TableColumnsEditor.js';
import TableActionsEditor from './table-config/TableActionsEditor.js';
import TableEditingEditor from './table-config/TableEditingEditor.js';
import TableRowClickEditor from './table-config/TableRowClickEditor.js';
import TableRowReorderEditor from './table-config/TableRowReorderEditor.js';
import TableLookPicker from './table-config/TableLookPicker.js';
import TableColumnGroupsEditor from './table-config/TableColumnGroupsEditor.js';
import RuleListEditor from './table-config/RuleListEditor.js';
import {
  TableFieldSelect,
  TableSortEditor,
  TableTokenListEditor,
} from './table-config/TableFieldEditors.js';
import { WorkflowSourceEditor } from './WorkflowSourceEditor.js';
import ContainerFaecherEditor from './ContainerFaecherEditor.js';
import { IconFeld, QuellSpalteFeld, ZielFeld } from './KachelFelder.js';
import { useEditorStore } from './editor-store.js';
import JsonFormField from './json-form/JsonFormField.js';
import { jsonFormFor } from './json-form/json-forms.js';
import { DEFAULT_LOCALE, SUPPORTED_LOCALES, localeLabel } from '../../lib/i18n.js';
import { type ConfigFieldIssue } from '@morfira/builder-shared';
import type { SchemaFieldDefinition } from '@morfira/types';

/**
 * The rendering of **one** field in the properties panel — extracted from `ConfigForm`, which
 * since ADR 0082 carries the order of groups and should not also render twenty field types.
 */

interface DynamicFieldProps {
  def: SchemaFieldDefinition;
  value: unknown;
  onChange: (val: unknown) => void;
}

interface FieldProps extends DynamicFieldProps {
  /** Dotted config key, e.g. `options.rowActions` (used by structured editors). */
  fieldKey: string;
  /** `element.<type>` — decides whether a `json` field has a form (ADR 0621). */
  scope?: string;
}

/**
 * A field row: label, optional help, the control and the interaction
 * hints from ADR 0072.
 *
 * `inline` puts label and control side by side — for switches. Before, every
 * checkbox carried its label **twice**: once from this row (translatable) and once from
 * `def.label` in the control (raw from the database). With an English UI it appeared
 * in two languages one below the other.
 */
export function FieldRow({
  label,
  inline,
  helpText,
  issues,
  scope,
  children,
}: {
  label: string;
  /** Label and control side by side instead of one below the other (switches). */
  inline?: boolean;
  helpText?: string;
  /** Interactions with other fields — directly below the setting that causes them. */
  issues?: ConfigFieldIssue[];
  scope?: string;
  children: React.ReactNode;
}) {
  const { t } = useTranslation();
  const [showHelp, setShowHelp] = useState(false);
  return (
    <div className={inline ? 'flex items-center justify-between gap-2' : undefined}>
      <div className={`flex items-center gap-1 ${inline ? 'min-w-0' : 'mb-0.5'}`}>
        <label className="block text-xs font-medium text-content-muted">{label}</label>
        {helpText && (
          <span className="relative">
            <button
              type="button"
              onClick={() => setShowHelp((v) => !v)}
              className="w-3.5 h-3.5 flex items-center justify-center rounded-full bg-gray-200 dark:bg-gray-700 text-gray-500 dark:text-gray-400 text-[9px] font-bold hover:bg-blue-100 dark:hover:bg-blue-900/40 hover:text-blue-600 dark:hover:text-blue-400 transition-colors"
              aria-label="Hilfe"
            >
              ?
            </button>
            {showHelp && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setShowHelp(false)} />
                <div className="absolute left-0 top-5 z-50 w-56 p-2 bg-gray-900 text-white text-[11px] leading-relaxed rounded-lg shadow-xl">
                  {helpText}
                </div>
              </>
            )}
          </span>
        )}
      </div>
      {children}
      {issues && issues.length > 0 && (
        <ul className="mt-1 space-y-0.5">
          {issues.map((issue, i) => (
            <li key={i} className="text-[11px] leading-snug text-amber-600 dark:text-amber-400">
              {t(
                issue.kind === 'conflict' ? 'configForm.fieldConflict' : 'configForm.fieldRequires',
                { other: issueFieldLabel(t, scope, issue, label) }
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * Label of the counterpart. If the hint sits at the *other* field of the pair, the
 * counterpart is the own one — otherwise it would read "contradicts itself".
 */
function issueFieldLabel(
  t: TFunction,
  scope: string | undefined,
  issue: ConfigFieldIssue,
  ownLabel: string
): string {
  const key = issue.otherKey;
  const fallback = key.split('.').pop() ?? key;
  const translated = scope
    ? t(`schema.${scope}.${key}.label`, { defaultValue: fallback })
    : fallback;
  return translated === ownLabel ? (issue.fieldKey.split('.').pop() ?? issue.fieldKey) : translated;
}

// ── Dynamic field renderer ────────────────────────────────────────────────────

/**
 * Per-locale input for fields flagged `localizable`. Stores an `$i18n` node
 * (`{ $i18n: { de, en } }`). A legacy plain string is treated as the default
 * locale's value. The active editor tab defaults to the current UI language.
 */
export function LocalizableField({ def, value, onChange }: DynamicFieldProps) {
  const { i18n } = useTranslation();
  const initialLocale = SUPPORTED_LOCALES.includes(i18n.language) ? i18n.language : DEFAULT_LOCALE;
  const [activeLocale, setActiveLocale] = useState(initialLocale);

  const dict: Record<string, string> = isI18nNode(value)
    ? value.$i18n
    : typeof value === 'string' && value
      ? { de: value }
      : {};

  const setValue = (text: string) => {
    onChange({ $i18n: { ...dict, [activeLocale]: text } });
  };

  const current = dict[activeLocale] ?? '';

  return (
    <div>
      <div className="flex gap-0.5 mb-1">
        {SUPPORTED_LOCALES.map((loc) => (
          <button
            key={loc}
            type="button"
            onClick={() => setActiveLocale(loc)}
            className={[
              'px-1.5 py-0.5 text-[10px] font-semibold rounded transition-colors',
              activeLocale === loc
                ? 'bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300'
                : 'text-gray-400 dark:text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-700',
            ].join(' ')}
          >
            {localeLabel(loc)}
          </button>
        ))}
      </div>
      {def.multiline ? (
        <textarea
          value={current}
          onChange={(e) => setValue(e.target.value)}
          placeholder={def.placeholder}
          rows={3}
          className="w-full px-2 py-1 border border-gray-200 dark:border-gray-700 rounded text-xs focus:outline-none focus:ring-1 focus:ring-blue-400 resize-none font-mono"
        />
      ) : (
        <input
          type="text"
          value={current}
          onChange={(e) => setValue(e.target.value)}
          placeholder={def.placeholder}
          className="w-full px-2 py-1 border border-gray-200 dark:border-gray-700 rounded text-xs focus:outline-none focus:ring-1 focus:ring-blue-400"
        />
      )}
    </div>
  );
}

/**
 * Model selection in the properties panel: with the editor's app, so that only what the
 * app may use is offered — own connections, the default AI and released models (ADR 0223).
 */
function EditorModelSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const appId = useEditorStore((s) => s.appId);
  return <ModelSelect value={value} onChange={onChange} {...(appId ? { appId } : {})} />;
}

export function DynamicField({ def, value, onChange, fieldKey, scope }: FieldProps) {
  const { t } = useTranslation();
  const strVal = value !== undefined && value !== null ? String(value) : '';

  switch (def.type) {
    case 'text':
    case 'token':
      return def.multiline ? (
        <textarea
          data-testid={`cfg-${fieldKey}`}
          value={strVal}
          onChange={(e) => onChange(e.target.value)}
          placeholder={def.placeholder}
          rows={3}
          className="w-full px-2 py-1 border border-gray-200 dark:border-gray-700 rounded text-xs focus:outline-none focus:ring-1 focus:ring-blue-400 resize-none font-mono"
        />
      ) : (
        <input
          data-testid={`cfg-${fieldKey}`}
          type="text"
          value={strVal}
          onChange={(e) => onChange(e.target.value)}
          placeholder={def.placeholder}
          className="w-full px-2 py-1 border border-gray-200 dark:border-gray-700 rounded text-xs focus:outline-none focus:ring-1 focus:ring-blue-400"
        />
      );

    case 'number':
      return (
        <input
          data-testid={`cfg-${fieldKey}`}
          type="number"
          value={value !== undefined && value !== null ? Number(value) : ''}
          onChange={(e) => onChange(e.target.valueAsNumber)}
          placeholder={def.placeholder}
          className="w-full px-2 py-1 border border-gray-200 dark:border-gray-700 rounded text-xs focus:outline-none focus:ring-1 focus:ring-blue-400"
        />
      );

    case 'boolean':
      // The label sits in the field row — only the switch is left here (ADR 0082).
      return (
        <button
          data-testid={`cfg-${fieldKey}`}
          type="button"
          role="switch"
          aria-checked={Boolean(value)}
          aria-label={def.label}
          onClick={() => onChange(!value)}
          className={`relative h-4 w-7 shrink-0 rounded-full transition-colors focus:outline-none focus:ring-1 focus:ring-blue-400 ${
            value ? 'bg-blue-600 dark:bg-blue-500' : 'bg-gray-300 dark:bg-gray-600'
          }`}
        >
          <span
            className={`absolute top-0.5 h-3 w-3 rounded-full bg-white shadow transition-all ${
              value ? 'left-3.5' : 'left-0.5'
            }`}
          />
        </button>
      );

    case 'select':
      return (
        <select
          data-testid={`cfg-${fieldKey}`}
          value={strVal}
          onChange={(e) => onChange(e.target.value)}
          className="w-full px-2 py-1 border border-gray-200 dark:border-gray-700 rounded text-xs focus:outline-none focus:ring-1 focus:ring-blue-400 bg-white dark:bg-gray-800"
        >
          <option value="">{t('configForm.selectPlaceholder')}</option>
          {def.options?.map((opt) => (
            <option key={String(opt.value)} value={String(opt.value)}>
              {opt.label}
            </option>
          ))}
        </select>
      );

    case 'multiselect': {
      // Multi-select as a button row (ADR 0301, first for the working days of the calendar). The value
      // is the list of the chosen option values in the order of the options; nothing chosen
      // means `[]` — `undefined` would leave the ConfigForm at the old value (table build-out 2026-10).
      const gewaehlt = new Set((Array.isArray(value) ? value : []).map((v) => String(v)));
      const umschalten = (optValue: unknown) => {
        const key = String(optValue);
        const naechste = new Set(gewaehlt);
        if (naechste.has(key)) naechste.delete(key);
        else naechste.add(key);
        onChange((def.options ?? []).map((o) => o.value).filter((v) => naechste.has(String(v))));
      };
      return (
        <div
          data-testid={`cfg-${fieldKey}`}
          role="group"
          aria-label={def.label}
          className="flex flex-wrap gap-1"
        >
          {def.options?.map((opt) => {
            const an = gewaehlt.has(String(opt.value));
            return (
              <button
                key={String(opt.value)}
                type="button"
                aria-pressed={an}
                onClick={() => umschalten(opt.value)}
                className={`px-2 py-0.5 rounded border text-xs focus:outline-none focus:ring-1 focus:ring-blue-400 ${
                  an
                    ? 'bg-blue-600 border-blue-600 text-white dark:bg-blue-500 dark:border-blue-500'
                    : 'bg-white border-gray-200 text-gray-600 dark:bg-gray-800 dark:border-gray-700 dark:text-gray-300'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      );
    }

    case 'color':
      return (
        <div className="flex items-center gap-2">
          <input
            type="color"
            value={strVal || '#6366f1'}
            onChange={(e) => onChange(e.target.value)}
            className="w-8 h-8 rounded border border-gray-200 dark:border-gray-700 cursor-pointer p-0.5"
          />
          <input
            type="text"
            value={strVal}
            onChange={(e) => onChange(e.target.value)}
            placeholder="#6366f1"
            className="flex-1 px-2 py-1 border border-gray-200 dark:border-gray-700 rounded text-xs focus:outline-none focus:ring-1 focus:ring-blue-400 font-mono"
          />
        </div>
      );

    case 'core-model':
      return <EditorModelSelect value={strVal} onChange={onChange} />;

    // Tile, second version (ADR 0484) — generally usable for every element.
    case 'icon':
      return <IconFeld value={value} onChange={onChange} />;
    case 'source-column':
      return (
        <QuellSpalteFeld
          value={value}
          onChange={onChange}
          fieldKey={fieldKey}
          placeholder={def.placeholder}
        />
      );
    case 'link-target':
      return (
        <ZielFeld
          value={value}
          onChange={onChange}
          fieldKey={fieldKey}
          placeholder={def.placeholder}
        />
      );

    case 'table-columns':
      return <TableColumnsEditor value={value} onChange={onChange} />;

    case 'table-actions':
      return (
        <TableActionsEditor
          value={value}
          onChange={onChange}
          isHeader={fieldKey.endsWith('headerActions')}
        />
      );

    case 'table-row-click':
      return <TableRowClickEditor value={value} onChange={onChange} />;

    case 'table-row-format':
      return <RuleListEditor value={value} onChange={onChange} />;

    case 'table-row-reorder':
      return <TableRowReorderEditor value={value} onChange={onChange} />;

    case 'container-slots':
    case 'container-children':
      return <ContainerFaecherEditor />;

    case 'table-column-groups':
      return <TableColumnGroupsEditor value={value} onChange={onChange} />;

    case 'table-look':
      return <TableLookPicker value={value} options={def.options ?? []} onChange={onChange} />;
    case 'table-editing':
      return <TableEditingEditor value={value} onChange={onChange} />;

    case 'table-field':
      return <TableFieldSelect value={value} onChange={onChange} multiple={false} />;

    case 'table-fields':
      return <TableFieldSelect value={value} onChange={onChange} multiple={true} />;

    case 'table-sort':
      return <TableSortEditor value={value} onChange={onChange} />;

    case 'table-token-list':
      return <TableTokenListEditor value={value} onChange={onChange} />;

    case 'workflow-source':
      return <WorkflowSourceEditor value={value} onChange={onChange} />;

    case 'json':
      // Rows of inputs where the field has a form, the JSON text otherwise — and never an
      // unparsable text in the configuration (ADR 0621).
      return (
        <JsonFormField
          form={jsonFormFor(scope, fieldKey)}
          value={value}
          onChange={onChange}
          fieldKey={fieldKey}
          placeholder={def.placeholder}
        />
      );

    case 'css': {
      const jsonStr =
        typeof value === 'string'
          ? value
          : value !== undefined
            ? JSON.stringify(value, null, 2)
            : '';
      return (
        <textarea
          data-testid={`cfg-${fieldKey}`}
          value={jsonStr}
          onChange={(e) => {
            try {
              onChange(JSON.parse(e.target.value));
            } catch {
              onChange(e.target.value); // keep as string while invalid
            }
          }}
          rows={4}
          placeholder={def.placeholder ?? ''}
          className="w-full px-2 py-1 border border-gray-200 dark:border-gray-700 rounded text-xs focus:outline-none focus:ring-1 focus:ring-blue-400 font-mono resize-none"
        />
      );
    }

    default:
      return (
        <input
          data-testid={`cfg-${fieldKey}`}
          type="text"
          value={strVal}
          onChange={(e) => onChange(e.target.value)}
          placeholder={def.placeholder}
          className="w-full px-2 py-1 border border-gray-200 dark:border-gray-700 rounded text-xs focus:outline-none focus:ring-1 focus:ring-blue-400"
        />
      );
  }
}
