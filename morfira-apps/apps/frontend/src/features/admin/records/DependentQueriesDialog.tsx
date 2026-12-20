import { useTranslation } from 'react-i18next';
import { Link2 } from 'lucide-react';

import type { DependentQueries } from '../../../lib/schema-loss.js';

/**
 * Confirmation when saved queries depend on a structure change (ADR 0219): a field is
 * renamed, removed or retyped, a table or query deleted. The server changes nothing
 * until a choice is made here — **adapt** (recreate from their SQL), **remove** or cancel.
 */
interface Props {
  deps: DependentQueries;
  /** Schema of the app — its own queries appear without a prefix, foreign ones (via grants) with one. */
  ownSchema?: string | undefined;
  pending?: boolean;
  onChoose: (mode: 'recreate' | 'drop') => void;
  onCancel: () => void;
}

export default function DependentQueriesDialog({
  deps,
  ownSchema,
  pending = false,
  onChoose,
  onCancel,
}: Props) {
  const { t } = useTranslation();
  const label = (q: { schema: string; name: string }) =>
    q.schema === ownSchema ? q.name : `${q.schema}.${q.name}`;

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4"
      data-testid="dependent-queries-dialog"
    >
      <div className="w-full max-w-md rounded-xl bg-surface p-6 shadow-2xl">
        <div className="mb-3 flex items-center gap-2">
          <Link2 className="h-5 w-5 text-violet-600 dark:text-violet-400" />
          <h3 className="text-base font-semibold text-content">
            {t('savedQueries.dependents.title', { count: deps.queries.length })}
          </h3>
        </div>
        <p className="mb-2 text-sm text-content-muted">{t('savedQueries.dependents.intro')}</p>
        <ul className="mb-3 list-inside list-disc space-y-0.5 font-mono text-sm text-content">
          {deps.queries.map((q) => (
            <li key={`${q.schema}.${q.name}`}>{label(q)}</li>
          ))}
        </ul>
        {deps.choose.includes('recreate') && (
          <p className="mb-1 text-xs text-content-subtle">
            {t('savedQueries.dependents.recreateHint')}
          </p>
        )}
        {deps.choose.includes('drop') && (
          <p className="mb-4 text-xs text-content-subtle">
            {t('savedQueries.dependents.dropHint')}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-3">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg px-4 py-2 text-sm text-content-muted hover:bg-surface-muted"
          >
            {t('common.cancel')}
          </button>
          {deps.choose.includes('drop') && (
            <button
              type="button"
              disabled={pending}
              onClick={() => onChoose('drop')}
              className="rounded-lg border border-red-200 px-4 py-2 text-sm text-red-700 hover:bg-red-50 disabled:opacity-50 dark:border-red-900 dark:text-red-300 dark:hover:bg-red-950/40"
            >
              {t('savedQueries.dependents.drop')}
            </button>
          )}
          {deps.choose.includes('recreate') && (
            <button
              type="button"
              disabled={pending}
              onClick={() => onChoose('recreate')}
              className="rounded-lg bg-blue-600 px-4 py-2 text-sm text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {t('savedQueries.dependents.recreate')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
