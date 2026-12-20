import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { BookOpen, ChevronDown, ChevronUp, Trash2 } from 'lucide-react';
import { recordFieldTypes, type RecordField, type RecordFieldType } from '@morfira/zod-schemas';

import SchemaFieldAuto from '../schema-editor/SchemaFieldAuto.js';
import SchemaFieldMeaning from '../schema-editor/SchemaFieldMeaning.js';
import SchemaOptionList from '../schema-editor/SchemaOptionList.js';
import {
  hatBedeutung,
  type DraftField,
  type VorschlagsZiel,
} from '../schema-editor/schema-draft.js';
import {
  REFERENCE_RULES,
  applyReferenceRule,
  referenceRule,
  withReference,
} from '../schema-editor/schema-reference.js';

const inputCls =
  'w-full min-w-0 rounded border border-edge bg-surface px-2 py-1 text-sm text-content placeholder:text-content-subtle focus:border-edge-strong focus:outline-none';
const labelCls = 'mb-1 block text-xs font-medium text-content-muted';
const hintCls = 'text-[11px] leading-snug text-content-subtle';
const knopfCls =
  'flex items-center gap-1 rounded border border-edge px-2 py-1 text-xs text-content hover:bg-surface-muted disabled:opacity-40';

/** Table of the app that a reference can point to — with its fields for the display field. */
export interface ReferenceTarget {
  collection: string;
  fields: string[];
}

interface Props {
  field: DraftField;
  keyField: string;
  /** Saved name, if the field is renamed in the draft. */
  renamedFrom?: string | undefined;
  targets: ReferenceTarget[];
  hasRecords: boolean;
  isFirst: boolean;
  isLast: boolean;
  onPatch: (patch: Partial<RecordField>) => void;
  onKeyFieldChange: (name: string) => void;
  onMove: (delta: -1 | 1) => void;
  onRemove: () => void;
  onEntscheide: (ziel: VorschlagsZiel, annehmen: boolean) => void;
}

/**
 * A field as a form — unfolded below its row in the “Struktur” (structure) tab (ADR 0264).
 *
 * The dialog's field table shows all properties side by side; in the width of the workspace
 * it cut field names off after four characters and had a comma field for the choice values. Here
 * every entry has room and a sentence about what it does — and only what fits the type appears:
 * values for the choice, a target for the reference, default or auto value for the rest.
 */
export default function StructureFieldForm({
  field,
  keyField,
  renamedFrom,
  targets,
  hasRecords,
  isFirst,
  isLast,
  onPatch,
  onKeyFieldChange,
  onMove,
  onRemove,
  onEntscheide,
}: Props) {
  const { t } = useTranslation();
  // An open AI suggestion (ADR 0247) keeps the meaning open — a decision you cannot
  // see is never made.
  const [meaningOpen, setMeaningOpen] = useState(field.vorschlag !== undefined);
  const isKey = keyField === field.name && field.name.length > 0;
  const unique = field.unique ?? false;

  return (
    <div
      data-testid="structure-field-form"
      className="space-y-4 border-l-2 border-[var(--accent-linie,var(--app-accent,#2563eb))] bg-surface-sunken px-4 py-3"
    >
      <div className="grid gap-3 md:grid-cols-3">
        <label>
          <span className={labelCls}>{t('schemaEditor.colName')}</span>
          <input
            autoFocus={field.name === ''}
            className={`${inputCls} font-mono`}
            value={field.name}
            placeholder={t('schemaEditor.namePlaceholder')}
            onChange={(e) => onPatch({ name: e.target.value })}
          />
          {renamedFrom && (
            <span className={hintCls}>
              {t('database.structure.renamedFrom', { from: renamedFrom })}
            </span>
          )}
        </label>
        <label>
          <span className={labelCls}>{t('schemaEditor.colLabel')}</span>
          <input
            className={inputCls}
            value={field.label ?? ''}
            placeholder={field.name}
            onChange={(e) => onPatch({ label: e.target.value })}
          />
        </label>
        <label>
          <span className={labelCls}>{t('schemaEditor.colType')}</span>
          <select
            className={inputCls}
            value={field.type}
            onChange={(e) => onPatch({ type: e.target.value as RecordFieldType })}
          >
            {recordFieldTypes.map((type) => (
              <option key={type} value={type}>
                {t(`schemaEditor.type_${type}`)}
              </option>
            ))}
          </select>
        </label>
      </div>

      <fieldset className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
        <legend className={labelCls}>{t('database.structure.rules')}</legend>
        <Rule
          label={t('schemaEditor.colRequired')}
          hint={t('database.structure.requiredHint')}
          checked={field.required ?? false}
          onChange={(v) => onPatch({ required: v })}
        />
        <Rule
          label={t('schemaEditor.colUnique')}
          hint={t('database.structure.uniqueHint')}
          checked={unique}
          onChange={(v) => onPatch({ unique: v })}
        />
        <Rule
          label={t('schemaEditor.colIndexed')}
          hint={t('schemaEditor.colIndexedHint')}
          // A unique field and the key field have their index anyway.
          checked={(field.indexed ?? false) || unique || isKey}
          disabled={unique || isKey}
          onChange={(v) => onPatch({ indexed: v })}
        />
        <Rule
          label={t('schemaEditor.colKey')}
          hint={t('database.structure.keyHint')}
          checked={isKey}
          disabled={field.name.trim().length === 0}
          onChange={() => onKeyFieldChange(field.name)}
        />
      </fieldset>

      {field.type === 'select' && (
        <div>
          <span className={labelCls}>{t('database.structure.options')}</span>
          <SchemaOptionList
            options={field.options ?? []}
            onChange={(options) => onPatch({ options })}
          />
        </div>
      )}

      {field.type === 'reference' && (
        <ReferenceFields field={field} targets={targets} onPatch={onPatch} />
      )}

      {field.type !== 'select' && field.type !== 'reference' && (
        <div className="grid gap-3 md:grid-cols-3">
          {!field.auto && (
            <label>
              <span className={labelCls}>{t('schemaEditor.defaultPlaceholder')}</span>
              <input
                className={inputCls}
                value={typeof field.default === 'string' ? field.default : ''}
                data-focus="default"
                onChange={(e) => onPatch({ default: e.target.value })}
              />
              <span className={hintCls}>{t('database.structure.defaultHint')}</span>
            </label>
          )}
          {(field.type === 'number' || field.type === 'text') && (
            <label className="flex items-start gap-2 self-center text-sm text-content md:col-span-2">
              <input
                type="checkbox"
                className="mt-1"
                checked={field.auto !== undefined}
                onChange={(e) =>
                  onPatch(
                    e.target.checked
                      ? { auto: { kind: 'sequence' }, default: undefined }
                      : { auto: undefined }
                  )
                }
              />
              <span>{t('schemaEditor.autoToggle')}</span>
            </label>
          )}
        </div>
      )}
      {field.auto && (field.type === 'number' || field.type === 'text') && (
        <SchemaFieldAuto
          field={{ ...field, auto: field.auto }}
          hasRecords={hasRecords}
          onPatch={onPatch}
        />
      )}

      <LimitFields field={field} onPatch={onPatch} />

      <div>
        <button
          type="button"
          aria-expanded={meaningOpen}
          onClick={() => setMeaningOpen((v) => !v)}
          className={`flex items-center gap-1 text-sm ${
            hatBedeutung(field) || field.vorschlag
              ? 'text-[var(--accent-text)]'
              : 'text-content-muted hover:text-content'
          }`}
        >
          <BookOpen className="h-4 w-4" />
          {t('database.structure.meaning')}
          {meaningOpen ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
        </button>
        {meaningOpen && (
          <div className="mt-2">
            <SchemaFieldMeaning field={field} onPatch={onPatch} onEntscheide={onEntscheide} />
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-edge pt-3">
        <div className="flex gap-2">
          <button type="button" disabled={isFirst} onClick={() => onMove(-1)} className={knopfCls}>
            <ChevronUp className="h-3 w-3" />
            {t('schemaEditor.moveUp')}
          </button>
          <button type="button" disabled={isLast} onClick={() => onMove(1)} className={knopfCls}>
            <ChevronDown className="h-3 w-3" />
            {t('schemaEditor.moveDown')}
          </button>
        </div>
        <button
          type="button"
          onClick={onRemove}
          data-testid="structure-field-remove"
          className="flex items-center gap-1 rounded border border-edge px-2 py-1 text-xs text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-900/20"
        >
          <Trash2 className="h-3 w-3" />
          {t('database.structure.removeField')}
        </button>
      </div>
    </div>
  );
}

/** A point in time from the schema for `<input type="datetime-local">` — in local time. */
function toLocalInput(value: unknown): string {
  const d = new Date(String(value ?? ''));
  if (value === undefined || value === '' || Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  // Four-digit year, otherwise the field empties while typing the year (see toDateInputValue).
  return `${String(d.getFullYear()).padStart(4, '0')}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * Value bounds (ADR 0300): minimum and maximum value for number, date and timestamp, maximum length for
 * text. A timestamp is entered in local time and saved as an unambiguous UTC point in time —
 * otherwise the database would read it in the server's time zone.
 */
function LimitFields({
  field,
  onPatch,
}: {
  field: DraftField;
  onPatch: (patch: Partial<RecordField>) => void;
}) {
  const { t } = useTranslation();
  const range = field.type === 'number' || field.type === 'date' || field.type === 'datetime';
  if (!range && field.type !== 'text') return null;

  const bound = (key: 'min' | 'max') => {
    const value = field[key];
    if (field.type === 'number') {
      return (
        <input
          type="number"
          className={inputCls}
          data-testid={`structure-limit-${key}`}
          value={typeof value === 'number' ? value : ''}
          onChange={(e) =>
            onPatch({ [key]: e.target.value === '' ? undefined : Number(e.target.value) })
          }
        />
      );
    }
    if (field.type === 'date') {
      return (
        <input
          type="date"
          className={inputCls}
          data-testid={`structure-limit-${key}`}
          value={typeof value === 'string' ? value : ''}
          onChange={(e) => onPatch({ [key]: e.target.value || undefined })}
        />
      );
    }
    return (
      <input
        type="datetime-local"
        className={inputCls}
        data-testid={`structure-limit-${key}`}
        value={toLocalInput(value)}
        onChange={(e) =>
          onPatch({
            [key]: e.target.value ? new Date(e.target.value).toISOString() : undefined,
          })
        }
      />
    );
  };

  return (
    <div>
      <span className={labelCls}>{t('database.structure.limits')}</span>
      <div className="grid gap-3 md:grid-cols-3">
        {range ? (
          <>
            <label>
              <span className={labelCls}>{t('database.structure.limitMin')}</span>
              {bound('min')}
            </label>
            <label>
              <span className={labelCls}>{t('database.structure.limitMax')}</span>
              {bound('max')}
            </label>
          </>
        ) : (
          <label>
            <span className={labelCls}>{t('database.structure.limitMaxLength')}</span>
            <input
              type="number"
              min={1}
              step={1}
              className={inputCls}
              data-testid="structure-limit-maxLength"
              value={field.maxLength ?? ''}
              onChange={(e) =>
                onPatch({ maxLength: e.target.value === '' ? undefined : Number(e.target.value) })
              }
            />
          </label>
        )}
      </div>
      <span className={hintCls}>{t('database.structure.limitsHint')}</span>
    </div>
  );
}

/** A rule as a checkbox with the sentence about what it does. */
function Rule({
  label,
  hint,
  checked,
  disabled = false,
  onChange,
}: {
  label: string;
  hint: ReactNode;
  checked: boolean;
  disabled?: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label
      className={`flex items-start gap-2 rounded border border-edge bg-surface p-2 ${
        disabled ? 'opacity-60' : 'cursor-pointer'
      }`}
    >
      <input
        type="checkbox"
        className="mt-0.5"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span>
        <span className="block text-sm text-content">{label}</span>
        <span className={hintCls}>{hint}</span>
      </span>
    </label>
  );
}

/**
 * Target of a reference: table and display field as a choice from what the app has. A target that is
 * not in the list (a shared foreign table, `schema.tabelle`) stays selectable —
 * then the display field has to be entered freely.
 */
function ReferenceFields({
  field,
  targets,
  onPatch,
}: {
  field: DraftField;
  targets: ReferenceTarget[];
  onPatch: (patch: Partial<RecordField>) => void;
}) {
  const { t } = useTranslation();
  const current = field.reference?.collection ?? '';
  const known = targets.find((x) => x.collection === current);
  const choices = targets.map((x) => x.collection);
  if (current && !known) choices.push(current);
  const display = field.reference?.display ?? '';

  return (
    <div className="grid gap-3 md:grid-cols-3">
      <label>
        <span className={labelCls}>{t('database.structure.referenceTable')}</span>
        <select
          className={`${inputCls} font-mono`}
          value={current}
          onChange={(e) =>
            onPatch({
              // Another target has other fields — the old one's display field does not apply there.
              reference: withReference(field.reference, {
                collection: e.target.value,
                display: undefined,
              }),
            })
          }
        >
          <option value="">{t('database.structure.referencePick')}</option>
          {choices.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </label>
      <label>
        <span className={labelCls}>{t('database.structure.referenceDisplay')}</span>
        {known || !current ? (
          <select
            className={`${inputCls} font-mono`}
            value={display}
            disabled={!current}
            onChange={(e) =>
              onPatch({
                reference: withReference(field.reference, {
                  display: e.target.value || undefined,
                }),
              })
            }
          >
            <option value="">{t('database.structure.referenceDisplayKey')}</option>
            {(known?.fields ?? []).map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
            {display && !(known?.fields ?? []).includes(display) && (
              <option value={display}>{display}</option>
            )}
          </select>
        ) : (
          <input
            className={`${inputCls} font-mono`}
            value={display}
            placeholder={t('schemaEditor.refDisplayPlaceholder')}
            onChange={(e) =>
              onPatch({
                reference: withReference(field.reference, {
                  display: e.target.value || undefined,
                }),
              })
            }
          />
        )}
      </label>
      <label>
        <span className={labelCls}>{t('schemaEditor.refRuleHint')}</span>
        <select
          className={inputCls}
          value={referenceRule(field.reference)}
          onChange={(e) =>
            onPatch({ reference: applyReferenceRule(field.reference, e.target.value) })
          }
        >
          {REFERENCE_RULES.map((rule) => (
            <option key={rule} value={rule}>
              {t(`schemaEditor.refRule_${rule}`)}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}
