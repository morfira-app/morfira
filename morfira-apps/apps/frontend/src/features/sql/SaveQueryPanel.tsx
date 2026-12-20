import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { SAVED_QUERY_NAME_PATTERN } from '@morfira/zod-schemas';

import { api } from '../../lib/api-client.js';
import { dependentQueriesOf, type DependentQueries } from '../../lib/schema-loss.js';
import DependentQueriesDialog from '../admin/records/DependentQueriesDialog.js';
import { apiErrorLine } from '../../lib/api-error-text.js';

/** A saved query as `GET /api/admin/apps/:appId/saved-queries` delivers it. */
export interface SavedQueryRow {
  name: string;
  sql: string;
  beschreibung: string | null;
  erstelltVon: string | null;
  erstelltAm: string;
  geaendertAm: string;
  /** Does the view exist in the database? Otherwise its SQL no longer fits the structure. */
  aktiv: boolean;
}

export const savedQueriesKey = (appId: number) => ['admin-saved-queries', appId] as const;

export function useSavedQueries(appId: number, enabled = true) {
  return useQuery({
    queryKey: savedQueriesKey(appId),
    queryFn: () => api.get<{ data: SavedQueryRow[] }>(`/api/admin/apps/${appId}/saved-queries`),
    select: (r) => r.data,
    enabled: enabled && appId > 0,
  });
}

interface Props {
  appId: number;
  sql: string;
  onSaved: (name: string) => void;
  onCancel: () => void;
}

/**
 * “Als Abfrage speichern” (Save as query) in the SQL editor (ADR 0219): name and description, then
 * the server creates a view in the app's schema — after a test run as the app's read role.
 * Afterwards the query is in the palette under “Abfragen” (Queries) and usable like a table
 * (`SELECT * FROM <name>`).
 */
export default function SaveQueryPanel({ appId, sql, onSaved, onCancel }: Props) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const [beschreibung, setBeschreibung] = useState('');
  const [error, setError] = useState('');
  const [deps, setDeps] = useState<DependentQueries | null>(null);
  const { data: existing } = useSavedQueries(appId);

  const trimmed = name.trim();
  const validName = SAVED_QUERY_NAME_PATTERN.test(trimmed);
  const overwrites = existing?.some((q) => q.name === trimmed) ?? false;
  const hasTokens = sql.includes('${');

  const save = useMutation({
    mutationFn: (dependentQueries?: 'recreate' | 'drop') =>
      api.put<{ data: { name: string; created: boolean } }>(
        `/api/admin/apps/${appId}/saved-queries/${encodeURIComponent(trimmed)}`,
        {
          sql,
          ...(beschreibung.trim() ? { beschreibung: beschreibung.trim() } : {}),
          ...(dependentQueries ? { dependentQueries } : {}),
        }
      ),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: savedQueriesKey(appId) });
      // Palette and completion read the introspection — it should see the new view.
      void qc.invalidateQueries({ queryKey: ['sql-schema', appId] });
      setDeps(null);
      onSaved(res.data.name);
    },
    onError: (err: unknown) => {
      const found = dependentQueriesOf(err);
      if (found) {
        setDeps(found);
        return;
      }
      setError(apiErrorLine(err, t));
    },
  });

  const input =
    'w-full rounded border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 px-2 py-1 text-sm focus:outline-none focus:ring-1 focus:ring-blue-400';

  return (
    <div
      className="space-y-2 rounded-lg border border-violet-200 bg-violet-50/60 p-3 dark:border-violet-900 dark:bg-violet-950/30"
      data-testid="save-query-panel"
    >
      <p className="text-xs text-gray-600 dark:text-gray-300">{t('savedQueries.save.intro')}</p>
      {hasTokens && (
        <p className="text-xs text-amber-700 dark:text-amber-400">
          {t('savedQueries.save.noTokens')}
        </p>
      )}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-[14rem_1fr]">
        <label className="flex flex-col gap-0.5">
          <span className="text-[11px] text-gray-500 dark:text-gray-400">
            {t('savedQueries.save.name')}
          </span>
          <input
            data-testid="save-query-name"
            value={name}
            autoFocus
            onChange={(e) => setName(e.target.value.toLowerCase())}
            placeholder="offene_auftraege"
            spellCheck={false}
            className={`${input} font-mono`}
          />
        </label>
        <label className="flex flex-col gap-0.5">
          <span className="text-[11px] text-gray-500 dark:text-gray-400">
            {t('savedQueries.save.description')}
          </span>
          <input
            value={beschreibung}
            onChange={(e) => setBeschreibung(e.target.value)}
            className={input}
          />
        </label>
      </div>
      {trimmed !== '' && !validName && (
        <p className="text-xs text-red-600 dark:text-red-400">{t('savedQueries.save.nameRule')}</p>
      )}
      {validName && overwrites && (
        <p className="text-xs text-amber-700 dark:text-amber-400">
          {t('savedQueries.save.overwrites', { name: trimmed })}
        </p>
      )}
      {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}
      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="rounded px-3 py-1 text-xs text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-700"
        >
          {t('common.cancel')}
        </button>
        <button
          type="button"
          data-testid="save-query-submit"
          disabled={!validName || hasTokens || !sql.trim() || save.isPending}
          onClick={() => {
            setError('');
            save.mutate(undefined);
          }}
          className="rounded bg-violet-600 px-3 py-1 text-xs text-white hover:bg-violet-700 disabled:opacity-50"
        >
          {save.isPending ? t('common.saving') : t('savedQueries.save.submit')}
        </button>
      </div>
      {deps && (
        <DependentQueriesDialog
          deps={deps}
          pending={save.isPending}
          onCancel={() => setDeps(null)}
          onChoose={(mode) => save.mutate(mode)}
        />
      )}
    </div>
  );
}
