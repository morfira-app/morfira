import { Fragment, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BookOpen, ChevronDown, ChevronUp, ListOrdered, Trash2 } from 'lucide-react';
import { recordFieldTypes, type RecordField, type RecordFieldType } from '@morfira/zod-schemas';

import {
  hatBedeutung,
  type DraftField,
  type FieldOrigin,
  type VorschlagsZiel,
} from './schema-draft.js';
import SchemaFieldAuto from './SchemaFieldAuto.js';
import {
  REFERENCE_RULES,
  applyReferenceRule,
  referenceRule,
  withReference,
} from './schema-reference.js';
import SchemaFieldMeaning from './SchemaFieldMeaning.js';

/**
 * Field table of the schema editor: one row per field, all properties side by side — instead of
 * a stack of forms in which you never see the data model as a whole. Pure presentation; the
 * state lives in the shell, every change goes back as a patch.
 */

const inputCls =
  'w-full rounded border border-edge bg-surface px-2 py-1 text-sm text-content placeholder:text-content-subtle focus:border-edge-strong focus:outline-none';

/**
 * The values of a choice field as a comma list. While typing, the field holds the text as it was
 * typed; the values still go back as a list with every character (the check above stays
 * current). Only on leaving does the field show the cleaned-up list again.
 *
 * Before, the text was reassembled from the list on every character: a freshly typed
 * “, ” disappeared again immediately because it did not yet separate a value — “offen, in Arbeit, erledigt”
 * became “offeninArbeiterledigt”, a single value. Only pasting in one go worked.
 */
function KommaOptionen({
  options,
  placeholder,
  onChange,
}: {
  options: string[];
  placeholder: string;
  onChange: (options: string[]) => void;
}) {
  const [entwurf, setEntwurf] = useState<string | null>(null);
  return (
    <input
      className={inputCls}
      value={entwurf ?? options.join(', ')}
      placeholder={placeholder}
      onChange={(e) => {
        setEntwurf(e.target.value);
        onChange(
          e.target.value
            .split(',')
            .map((o) => o.trim())
            .filter((o) => o.length > 0)
        );
      }}
      onBlur={() => setEntwurf(null)}
    />
  );
}

/** Tint per origin — `inferred` stands out because exactly that is what nobody has checked yet. */
const ORIGIN_STYLES: Record<FieldOrigin, string> = {
  existing: 'bg-surface-sunken text-content-muted',
  inferred: 'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200',
  manual: 'bg-surface-sunken text-content-subtle',
};

interface Props {
  fields: DraftField[];
  keyField: string;
  onPatch: (rowId: string, patch: Partial<RecordField>) => void;
  onRemove: (rowId: string) => void;
  onMove: (rowId: string, delta: -1 | 1) => void;
  onKeyFieldChange: (name: string) => void;
  /** Accept or discard a field's open AI suggestion (ADR 0247). */
  onEntscheide: (rowId: string, ziel: VorschlagsZiel, annehmen: boolean) => void;
  /** Row that the problems panel jumped to — gets highlighted. */
  highlightRowId?: string | null;
  /** Does the table have records? Only controls the hint about continuing the count of an auto value. */
  hasRecords?: boolean;
}

export default function SchemaFieldTable({
  fields,
  keyField,
  onPatch,
  onRemove,
  onMove,
  onKeyFieldChange,
  onEntscheide,
  highlightRowId,
  hasRecords = false,
}: Props) {
  const { t } = useTranslation();
  // Expanded meanings per row (ADR 0245) — display state, does not belong in the draft.
  const [offen, setOffen] = useState<ReadonlySet<string>>(new Set());
  const umschalten = (rowId: string) =>
    setOffen((cur) => {
      const next = new Set(cur);
      if (next.has(rowId)) next.delete(rowId);
      else next.add(rowId);
      return next;
    });

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[56rem] border-collapse text-sm">
        <thead>
          <tr className="border-b border-edge text-left text-xs uppercase text-content-subtle">
            <th className="w-8 px-2 py-2" />
            <th className="px-2 py-2">{t('schemaEditor.colName')}</th>
            <th className="px-2 py-2">{t('schemaEditor.colLabel')}</th>
            <th className="w-32 px-2 py-2">{t('schemaEditor.colType')}</th>
            <th className="px-2 py-2">{t('schemaEditor.colOptions')}</th>
            <th className="w-20 px-2 py-2 text-center">{t('schemaEditor.colRequired')}</th>
            <th className="w-20 px-2 py-2 text-center">{t('schemaEditor.colUnique')}</th>
            <th className="w-20 px-2 py-2 text-center" title={t('schemaEditor.colIndexedHint')}>
              {t('schemaEditor.colIndexed')}
            </th>
            <th className="w-20 px-2 py-2 text-center">{t('schemaEditor.colKey')}</th>
            <th className="w-24 px-2 py-2">{t('schemaEditor.colOrigin')}</th>
            <th className="w-10 px-2 py-2" />
            <th className="w-16 px-2 py-2" />
          </tr>
        </thead>
        <tbody>
          {fields.map((field, index) => (
            <Fragment key={field.rowId}>
              <tr
                data-row-id={field.rowId}
                className={`border-b border-edge ${
                  highlightRowId === field.rowId ? 'bg-amber-50 dark:bg-amber-900/20' : ''
                }`}
              >
                <td className="px-1 py-1">
                  <div className="flex flex-col">
                    <button
                      type="button"
                      aria-label={t('schemaEditor.moveUp')}
                      disabled={index === 0}
                      onClick={() => onMove(field.rowId, -1)}
                      className="text-content-subtle hover:text-content disabled:opacity-30"
                    >
                      <ChevronUp className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      aria-label={t('schemaEditor.moveDown')}
                      disabled={index === fields.length - 1}
                      onClick={() => onMove(field.rowId, 1)}
                      className="text-content-subtle hover:text-content disabled:opacity-30"
                    >
                      <ChevronDown className="h-3 w-3" />
                    </button>
                  </div>
                </td>
                <td className="px-2 py-1">
                  <input
                    className={`${inputCls} font-mono`}
                    value={field.name}
                    placeholder={t('schemaEditor.namePlaceholder')}
                    onChange={(e) => onPatch(field.rowId, { name: e.target.value })}
                  />
                </td>
                <td className="px-2 py-1">
                  <input
                    className={inputCls}
                    value={field.label ?? ''}
                    placeholder={field.name}
                    onChange={(e) => onPatch(field.rowId, { label: e.target.value })}
                  />
                </td>
                <td className="px-2 py-1">
                  <select
                    className={inputCls}
                    value={field.type}
                    onChange={(e) =>
                      onPatch(field.rowId, { type: e.target.value as RecordFieldType })
                    }
                  >
                    {recordFieldTypes.map((type) => (
                      <option key={type} value={type}>
                        {t(`schemaEditor.type_${type}`)}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="px-2 py-1">
                  {field.type === 'reference' ? (
                    // Target collection and display field in one cell: “sammlung / anzeigefeld” — the
                    // relation belongs visibly next to the field, not in a panel of its own.
                    <div className="flex gap-1">
                      <input
                        className={`${inputCls} font-mono`}
                        value={field.reference?.collection ?? ''}
                        placeholder={t('schemaEditor.refCollectionPlaceholder')}
                        onChange={(e) =>
                          onPatch(field.rowId, {
                            reference: { ...field.reference, collection: e.target.value },
                          })
                        }
                      />
                      <input
                        className={`${inputCls} font-mono`}
                        value={field.reference?.display ?? ''}
                        placeholder={t('schemaEditor.refDisplayPlaceholder')}
                        onChange={(e) =>
                          onPatch(field.rowId, {
                            reference: withReference(field.reference, {
                              display: e.target.value || undefined,
                            }),
                          })
                        }
                      />
                      {/* What deleting in the target does to this reference (O2, ADR 0211): the
                        database enforces it as a foreign key. */}
                      <select
                        className={inputCls}
                        value={referenceRule(field.reference)}
                        title={t('schemaEditor.refRuleHint')}
                        onChange={(e) =>
                          onPatch(field.rowId, {
                            reference: applyReferenceRule(field.reference, e.target.value),
                          })
                        }
                      >
                        {REFERENCE_RULES.map((rule) => (
                          <option key={rule} value={rule}>
                            {t(`schemaEditor.refRule_${rule}`)}
                          </option>
                        ))}
                      </select>
                    </div>
                  ) : field.type === 'select' ? (
                    <KommaOptionen
                      options={field.options ?? []}
                      placeholder={t('schemaEditor.optionsPlaceholder')}
                      onChange={(options) => onPatch(field.rowId, { options })}
                    />
                  ) : (
                    <div className="flex items-center gap-1">
                      {field.auto ? (
                        // The database assigns the value (ADR 0259) — the settings are in the
                        // row below, here only the pattern as a reminder.
                        <span className="w-full truncate px-2 py-1 font-mono text-sm text-content-muted">
                          {field.auto.format ?? t('schemaEditor.autoPlain')}
                        </span>
                      ) : (
                        <input
                          className={inputCls}
                          value={typeof field.default === 'string' ? field.default : ''}
                          placeholder={t('schemaEditor.defaultPlaceholder')}
                          aria-label={t('schemaEditor.defaultPlaceholder')}
                          // Jump target of the guide “Standardwert vergeben” (assign default value) (ADR 0258).
                          data-focus="default"
                          onChange={(e) => onPatch(field.rowId, { default: e.target.value })}
                        />
                      )}
                      {(field.type === 'number' || field.type === 'text') && (
                        <button
                          type="button"
                          aria-pressed={field.auto !== undefined}
                          aria-label={t('schemaEditor.autoToggle')}
                          title={t('schemaEditor.autoToggle')}
                          onClick={() =>
                            onPatch(
                              field.rowId,
                              field.auto
                                ? { auto: undefined }
                                : { auto: { kind: 'sequence' }, default: undefined }
                            )
                          }
                          className={`shrink-0 rounded p-1 ${
                            field.auto
                              ? 'text-[var(--accent-text)] hover:opacity-80'
                              : 'text-content-subtle hover:text-content'
                          }`}
                        >
                          <ListOrdered className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  )}
                </td>
                <td className="px-2 py-1 text-center">
                  <input
                    type="checkbox"
                    aria-label={t('schemaEditor.colRequired')}
                    checked={field.required ?? false}
                    onChange={(e) => onPatch(field.rowId, { required: e.target.checked })}
                  />
                </td>
                <td className="px-2 py-1 text-center">
                  <input
                    type="checkbox"
                    aria-label={t('schemaEditor.colUnique')}
                    checked={field.unique ?? false}
                    onChange={(e) => onPatch(field.rowId, { unique: e.target.checked })}
                  />
                </td>
                <td className="px-2 py-1 text-center">
                  <input
                    type="checkbox"
                    aria-label={t('schemaEditor.colIndexed')}
                    title={t('schemaEditor.colIndexedHint')}
                    // A unique field and the key field have their index anyway.
                    checked={
                      (field.indexed ?? false) || (field.unique ?? false) || keyField === field.name
                    }
                    disabled={
                      (field.unique ?? false) || (keyField === field.name && field.name.length > 0)
                    }
                    onChange={(e) => onPatch(field.rowId, { indexed: e.target.checked })}
                  />
                </td>
                <td className="px-2 py-1 text-center">
                  <input
                    type="radio"
                    name="keyField"
                    aria-label={t('schemaEditor.colKey')}
                    checked={keyField === field.name && field.name.length > 0}
                    disabled={field.name.trim().length === 0}
                    onChange={() => onKeyFieldChange(field.name)}
                  />
                </td>
                <td className="px-2 py-1">
                  <span
                    className={`rounded px-1.5 py-0.5 text-xs ${ORIGIN_STYLES[field.origin]}`}
                    title={t(`schemaEditor.originHint_${field.origin}`)}
                  >
                    {t(`schemaEditor.origin_${field.origin}`)}
                  </span>
                </td>
                <td className="px-2 py-1 text-center">
                  <button
                    type="button"
                    aria-label={t('schemaEditor.meaningToggle')}
                    aria-expanded={offen.has(field.rowId) || field.vorschlag !== undefined}
                    title={t('schemaEditor.meaningToggle')}
                    onClick={() => umschalten(field.rowId)}
                    className={
                      field.vorschlag
                        ? 'text-amber-600 hover:opacity-80 dark:text-amber-400'
                        : hatBedeutung(field)
                          ? 'text-[var(--accent-text)] hover:opacity-80'
                          : 'text-content-subtle hover:text-content'
                    }
                  >
                    <BookOpen className="h-4 w-4" />
                  </button>
                </td>
                <td className="px-2 py-1 text-right">
                  <button
                    type="button"
                    aria-label={t('common.delete')}
                    onClick={() => onRemove(field.rowId)}
                    className="text-content-subtle hover:text-red-500"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </td>
              </tr>
              {field.auto && (field.type === 'number' || field.type === 'text') && (
                <tr className="border-b border-edge">
                  <td colSpan={12} className="p-0">
                    <SchemaFieldAuto
                      field={{ ...field, auto: field.auto }}
                      otherFields={fields.filter((f) => f.rowId !== field.rowId)}
                      hasRecords={hasRecords}
                      onPatch={(patch) => onPatch(field.rowId, patch)}
                    />
                  </td>
                </tr>
              )}
              {/* An open AI suggestion (ADR 0247) keeps the row open: it only applies with
                  confirmation, and a decision you cannot see is never made. */}
              {(offen.has(field.rowId) || field.vorschlag) && (
                <tr className="border-b border-edge">
                  <td colSpan={12} className="p-0">
                    <SchemaFieldMeaning
                      field={field}
                      onPatch={(patch) => onPatch(field.rowId, patch)}
                      onEntscheide={(ziel, annehmen) => onEntscheide(field.rowId, ziel, annehmen)}
                    />
                  </td>
                </tr>
              )}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}
