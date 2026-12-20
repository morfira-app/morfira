import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Ban } from 'lucide-react';
import type { SchemaChange, TypeConversionReading } from '@morfira/zod-schemas';
import SchemaConversionChoice, {
  initialReading,
  type ConversionPreview,
} from './SchemaConversionChoice.js';

/**
 * Impact preview before saving (data model assistant, phase 3; ADR 0212).
 *
 * It answers the question that plain saving conceals: what does the new state do to the
 * records that already exist? Since the collection is a real table, the database enforces
 * every rule immediately. Three kinds of impact follow from that:
 *
 * - **harmless** — renaming (the values move along), new fields;
 * - **loss** — a removed field takes its values with it, a type change empties what does not fit.
 *   That only works with confirmation; the button says so explicitly. How a type change reads the values
 *   is chosen by the human here (reading, ADR 0267) — the loss is that of the chosen reading;
 * - **blocked** — required against gaps, uniqueness against duplicates, removed choice values that
 *   are still in use. The database would reject it, so the dialog does not even offer
 *   saving.
 */

/** Changes that cost values if records are affected. */
export const LOSS_KINDS = new Set(['field_removed', 'type_changed']);
/** Changes that the database rejects for affected records. */
export const BLOCKING_KINDS = new Set([
  'required_added',
  'unique_added',
  'option_removed',
  'limits_changed',
  'unique_group_added',
  // Loosen locking/retention as long as rows are protected (ADR 0320).
  'protection_changed',
]);

export interface ChangeImpact {
  change: SchemaChange;
  affected: number;
  examples: string[];
  backfillable: boolean;
  /** Only for a type change: what each reading does to the existing data (ADR 0267). */
  conversion?: ConversionPreview;
}

/** Chosen reading per field — travels along with the save (`conversions`). */
export type ConversionChoices = Record<string, TypeConversionReading>;

/** Loss of a change under the chosen reading. */
export function affectedWith(item: ChangeImpact, choices: ConversionChoices): number {
  const c = item.conversion;
  if (!c) return item.affected;
  const chosen = c.readings.find((r) => r.reading === (choices[item.change.field] ?? null));
  return chosen?.lost ?? item.affected;
}

export interface ImpactResult {
  collection: string;
  totalRecords: number;
  changes: SchemaChange[];
  impacts: ChangeImpact[];
  usages: Array<{ kind: string; name: string }>;
}

interface Props {
  impact: ImpactResult;
  isSaving: boolean;
  /** `confirmLoss`: the user has confirmed the displayed loss; `conversions`: chosen readings. */
  onConfirm: (confirmLoss: boolean, conversions: ConversionChoices) => void;
  onCancel: () => void;
}

export default function SchemaImpactDialog({ impact, isSaving, onConfirm, onCancel }: Props) {
  const { t } = useTranslation();
  const [choices, setChoices] = useState<ConversionChoices>(() => {
    const init: ConversionChoices = {};
    for (const i of impact.impacts) {
      const r = i.conversion && initialReading(i.conversion);
      if (r) init[i.change.field] = r;
    }
    return init;
  });
  // An ambiguous column without a choice: save only once the human has decided.
  const undecided = impact.impacts.some(
    (i) => i.conversion && i.conversion.readings.length > 1 && !choices[i.change.field]
  );
  const lost = impact.impacts
    .filter((i) => LOSS_KINDS.has(i.change.kind))
    .reduce((sum, i) => sum + affectedWith(i, choices), 0);
  const blocked = impact.impacts.some((i) => i.affected > 0 && BLOCKING_KINDS.has(i.change.kind));

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-lg border border-edge bg-surface p-5 shadow-xl">
        <h2 className="mb-1 text-base font-semibold text-content">{t('schemaImpact.title')}</h2>
        <p className="mb-4 text-sm text-content-muted">
          {t('schemaImpact.subtitle', {
            collection: impact.collection,
            count: impact.totalRecords,
          })}
        </p>

        {impact.changes.length === 0 && (
          <p className="text-sm text-content-muted">{t('schemaImpact.noChanges')}</p>
        )}

        {impact.changes.length > 0 && (
          <ul className="mb-4 space-y-2">
            {impact.impacts.map((item, i) => (
              <li
                key={i}
                className={`rounded border p-3 text-sm ${
                  affectedWith(item, choices) > 0
                    ? 'border-amber-300 bg-amber-50 dark:border-amber-700 dark:bg-amber-900/20'
                    : 'border-edge bg-surface-sunken'
                }`}
              >
                <div className="flex items-start gap-2">
                  {affectedWith(item, choices) > 0 && (
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="font-medium text-content">
                      {t(`schemaImpact.change_${item.change.kind}`, {
                        field: item.change.field,
                        previous: item.change.previousName ?? '',
                        from: item.change.from ? t(`schemaEditor.type_${item.change.from}`) : '',
                        to: item.change.to ? t(`schemaEditor.type_${item.change.to}`) : '',
                        options: (item.change.removedOptions ?? []).join(', '),
                      })}
                    </p>
                    {item.conversion ? (
                      <SchemaConversionChoice
                        field={item.change.field}
                        conversion={item.conversion}
                        value={
                          choices[item.change.field] ??
                          (item.conversion.readings.length > 1 ? undefined : null)
                        }
                        onChange={(r) => setChoices((c) => ({ ...c, [item.change.field]: r }))}
                      />
                    ) : (
                      <p className="text-content-muted">
                        {item.affected > 0
                          ? t(`schemaImpact.effect_${item.change.kind}`, { count: item.affected })
                          : t('schemaImpact.effectNone')}
                      </p>
                    )}
                    {!item.conversion && item.examples.length > 0 && (
                      <p className="mt-1 font-mono text-xs text-content-subtle">
                        {t('schemaImpact.examples')}: {item.examples.join(', ')}
                      </p>
                    )}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}

        {impact.usages.length > 0 && (
          <div className="mb-4 rounded border border-edge bg-surface-sunken p-3 text-sm">
            <p className="mb-1 font-medium text-content">{t('schemaImpact.usagesTitle')}</p>
            <p className="text-content-muted">{impact.usages.map((u) => u.name).join(', ')}</p>
          </div>
        )}

        {blocked && (
          <p className="mb-4 flex items-start gap-2 rounded border border-red-300 bg-red-50 p-3 text-sm text-red-800 dark:border-red-700 dark:bg-red-900/20 dark:text-red-300">
            <Ban className="mt-0.5 h-4 w-4 shrink-0" />
            {t('schemaImpact.blocked')}
          </p>
        )}
        {!blocked && lost > 0 && (
          <p className="mb-4 flex items-start gap-2 rounded border border-red-300 bg-red-50 p-3 text-sm text-red-800 dark:border-red-700 dark:bg-red-900/20 dark:text-red-300">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            {t('schemaImpact.lossWarning', { count: lost })}
          </p>
        )}

        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={isSaving}
            className="rounded border border-edge px-3 py-1.5 text-sm text-content hover:bg-surface-muted disabled:opacity-50"
          >
            {t('common.cancel')}
          </button>
          <button
            type="button"
            onClick={() => onConfirm(lost > 0, choices)}
            disabled={isSaving || blocked || undecided}
            className={`rounded px-3 py-1.5 text-sm text-white disabled:opacity-50 ${
              lost > 0 ? 'bg-red-600 hover:bg-red-700' : 'bg-blue-600 hover:bg-blue-700'
            }`}
          >
            {isSaving
              ? t('common.loading')
              : lost > 0
                ? t('schemaImpact.confirmLoss', { count: lost })
                : t('schemaImpact.confirm')}
          </button>
        </div>
      </div>
    </div>
  );
}
