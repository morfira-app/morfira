import { useTranslation } from 'react-i18next';
import { ExternalLink } from 'lucide-react';
import type { AddRowFix, AddRowIssue } from '@morfira/builder-shared';
import { dataModelHref, type ConfigFix } from './add-row-fix.js';

/** Findings whose cause lies in the interplay of columns and data model — there is a "Warum?" (why?) for them. */
const MODEL_CODES = new Set<AddRowIssue['code']>([
  'requiredMissing',
  'requiredAdded',
  'inlineOpensWindow',
  'keyMissing',
  'uniqueMissing',
  'presetEmpty',
  'presetConstant',
]);

/** Red: no entry can arise. Amber: one arises, but is useless. Neutral: the table does more than it says. */
const LEVEL_CLS: Record<AddRowIssue['level'], string> = {
  error:
    'border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-red-800 dark:text-red-300',
  warning:
    'border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300',
  info: 'border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900/40 text-gray-700 dark:text-gray-200',
};

/**
 * The findings of the creation check **with their ways out** (ADR 0258).
 *
 * Before, only the finding was there — "enable the column for creation or give it a preset" —
 * and where to set either, you had to know: the preset sits on the column in the
 * "Daten" (Data) group (and appears only once the column is editable), the default value in the
 * data model on a different page. Now each field has a row with buttons that do exactly that;
 * "Im Datenmodell klären" (clarify in the data model) opens the data model editor in a new window — the draft
 * of this page stays open — and there the next steps for the occasion are shown.
 *
 * Advisory as before: the page can be saved anyway.
 */
export default function AddRowIssues({
  issues,
  appSlug,
  collection,
  onApply,
}: {
  issues: readonly AddRowIssue[];
  appSlug: string;
  collection: string;
  onApply: (fix: ConfigFix) => void;
}) {
  const { t } = useTranslation();
  if (issues.length === 0) return null;
  const explain = issues.some((i) => MODEL_CODES.has(i.code));

  return (
    <div className="space-y-1">
      {issues.map((issue, i) => (
        <div
          key={i}
          data-testid={`add-row-issue-${issue.code}`}
          className={`space-y-1 rounded border px-1.5 py-1 text-[10px] leading-relaxed ${LEVEL_CLS[issue.level]}`}
        >
          <p>
            {t(`tableEditing.addRowIssue.${issue.code}`, {
              fields: (issue.fields ?? []).join(', '),
            })}
          </p>
          <FixRows
            fixes={issue.fixes ?? []}
            appSlug={appSlug}
            collection={collection}
            onApply={onApply}
          />
        </div>
      ))}

      {explain && (
        <details className="rounded border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 px-1.5 py-1 text-[10px] leading-relaxed text-gray-600 dark:text-gray-300">
          <summary className="cursor-pointer font-medium text-gray-700 dark:text-gray-200">
            {t('tableEditing.addRowWhy.title')}
          </summary>
          <div className="mt-1 space-y-1">
            <p>{t('tableEditing.addRowWhy.intro')}</p>
            <ul className="list-disc space-y-0.5 pl-3">
              <li>{t('tableEditing.addRowWhy.capture')}</li>
              <li>{t('tableEditing.addRowWhy.preset')}</li>
              <li>{t('tableEditing.addRowWhy.model')}</li>
            </ul>
          </div>
        </details>
      )}
    </div>
  );
}

const FIX_BUTTON_CLS =
  'inline-flex items-center gap-0.5 rounded border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 px-1.5 py-0.5 text-[10px] text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-700';

/** The ways out of a finding: field-related ones per field in a row, the rest below. */
function FixRows({
  fixes,
  appSlug,
  collection,
  onApply,
}: {
  fixes: readonly AddRowFix[];
  appSlug: string;
  collection: string;
  onApply: (fix: ConfigFix) => void;
}) {
  const { t } = useTranslation();
  if (fixes.length === 0) return null;

  const byField = new Map<string, { label: string; fixes: AddRowFix[] }>();
  const general: AddRowFix[] = [];
  for (const fix of fixes) {
    if ('field' in fix) {
      const entry = byField.get(fix.field) ?? { label: fix.label, fixes: [] };
      entry.fixes.push(fix);
      byField.set(fix.field, entry);
    } else general.push(fix);
  }

  const button = (fix: AddRowFix, key: string) => {
    if (fix.kind === 'openDataModel') {
      const href = dataModelHref(appSlug, collection, fix.field, fix.reason);
      if (!href) return null;
      return (
        <a
          key={key}
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className={FIX_BUTTON_CLS}
          title={t('tableEditing.addRowFix.openDataModelHint')}
        >
          {t('tableEditing.addRowFix.openDataModel')}
          <ExternalLink className="h-2.5 w-2.5" />
        </a>
      );
    }
    return (
      <button key={key} type="button" onClick={() => onApply(fix)} className={FIX_BUTTON_CLS}>
        {t(`tableEditing.addRowFix.${fix.kind}`)}
      </button>
    );
  };

  return (
    <div className="space-y-0.5">
      {[...byField].map(([field, entry]) => (
        <div key={field} className="flex flex-wrap items-center gap-1">
          {byField.size > 1 && <span className="font-medium">{entry.label}:</span>}
          {entry.fixes.map((fix, i) => button(fix, `${field}-${i}`))}
        </div>
      ))}
      {general.length > 0 && (
        <div className="flex flex-wrap items-center gap-1">
          {general.map((fix, i) => button(fix, `general-${i}`))}
        </div>
      )}
    </div>
  );
}
