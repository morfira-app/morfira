import { useTranslation } from 'react-i18next';
import { inspectViewSource } from '@morfira/builder-shared';
import type { DataSource } from '@morfira/types';

interface Props {
  dataSource: DataSource | null | undefined;
  config: Record<string, unknown> | null | undefined;
  onPatch: (patch: Record<string, unknown>) => void;
}

/**
 * Release of a view for the user assistant.
 *
 * The default is **off**: no view becomes queryable automatically. The conditions are checked by
 * `inspectViewSource` from `@morfira/builder-shared` — the same function the save route
 * applies, so that nothing looks allowed here that is rejected there.
 *
 * The blockers are shown **next to** the switch instead of appearing only on save: they
 * describe silent failures (a view without a field boundary discards filters without comment and returns
 * the full set) that nobody noticed in operation.
 */
export default function AssistantReleaseFields({ dataSource, config, onPatch }: Props) {
  const { t } = useTranslation();
  const assistant = dataSource?.assistant;
  const inspection = inspectViewSource(dataSource, config);
  const enabled = !!assistant?.enabled;
  const declared = new Set((assistant?.params ?? []).map((p) => p.token));

  const patchAssistant = (patch: Record<string, unknown>) => {
    const next: Record<string, unknown> = { ...(assistant ?? {}) };
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined) delete next[k];
      else next[k] = v;
    }
    onPatch({ assistant: next });
  };

  const toggleParam = (token: string, on: boolean) => {
    const params = (assistant?.params ?? []).filter((p) => p.token !== token);
    if (on) params.push({ token });
    patchAssistant({ params: params.length > 0 ? params : undefined });
  };

  return (
    <div className="px-3 pt-2 space-y-2 border-t border-gray-200 dark:border-gray-700">
      <label className="flex items-center gap-2 text-xs text-gray-600 dark:text-gray-300">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(e) => patchAssistant({ enabled: e.target.checked || undefined })}
          className="rounded border-gray-300 dark:border-gray-600"
        />
        {t('editor.dataSource.assistant.enable')}
      </label>

      {enabled && (
        <>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-gray-500 dark:text-gray-400">
              {t('editor.dataSource.assistant.purpose')}
            </span>
            <textarea
              value={assistant?.purpose ?? ''}
              onChange={(e) => patchAssistant({ purpose: e.target.value || undefined })}
              rows={2}
              maxLength={300}
              placeholder={t('editor.dataSource.assistant.purposePlaceholder')}
              className="px-2 py-1.5 text-xs border border-gray-200 dark:border-gray-700 rounded bg-transparent focus:outline-none focus:ring-1 focus:ring-blue-400"
            />
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-xs text-gray-500 dark:text-gray-400">
              {t('editor.dataSource.assistant.fields')}
            </span>
            <input
              type="text"
              value={(assistant?.fields ?? []).join(', ')}
              onChange={(e) => {
                const fields = e.target.value
                  .split(',')
                  .map((f) => f.trim())
                  .filter(Boolean);
                patchAssistant({ fields: fields.length > 0 ? fields : undefined });
              }}
              placeholder={inspection.fields.join(', ')}
              className="px-2 py-1.5 text-xs font-mono border border-gray-200 dark:border-gray-700 rounded bg-transparent focus:outline-none focus:ring-1 focus:ring-blue-400"
            />
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-xs text-gray-500 dark:text-gray-400">
              {t('editor.dataSource.assistant.personFields')}
            </span>
            <input
              type="text"
              value={(assistant?.personFields ?? []).join(', ')}
              onChange={(e) => {
                const felder = e.target.value
                  .split(',')
                  .map((f) => f.trim())
                  .filter(Boolean);
                patchAssistant({ personFields: felder.length > 0 ? felder : undefined });
              }}
              placeholder="mitarbeiter, bearbeiter"
              className="px-2 py-1.5 text-xs font-mono border border-gray-200 dark:border-gray-700 rounded bg-transparent focus:outline-none focus:ring-1 focus:ring-blue-400"
            />
            <span className="text-[11px] text-gray-400 dark:text-gray-500">
              {t('editor.dataSource.assistant.personFieldsHint')}
            </span>
          </label>

          {inspection.unresolved.length > 0 && (
            <div className="space-y-1">
              <span className="text-xs text-gray-500 dark:text-gray-400">
                {t('editor.dataSource.assistant.params')}
              </span>
              {inspection.unresolved.map((token) => (
                <label
                  key={token}
                  className="flex items-center gap-2 text-[11px] text-gray-600 dark:text-gray-300"
                >
                  <input
                    type="checkbox"
                    checked={declared.has(token)}
                    onChange={(e) => toggleParam(token, e.target.checked)}
                    className="rounded border-gray-300 dark:border-gray-600"
                  />
                  <code className="font-mono">{token}</code>
                </label>
              ))}
            </div>
          )}

          {inspection.blockers.length > 0 && (
            <ul className="space-y-0.5 text-[11px] text-amber-700 dark:text-amber-400">
              {inspection.blockers.map((b) => (
                <li key={b.code}>
                  {t(`editor.dataSource.assistant.blocker.${b.code}`)}
                  {b.tokens?.length ? ` (${b.tokens.join(', ')})` : ''}
                </li>
              ))}
            </ul>
          )}

          {!inspection.filterPushdown && inspection.readable && (
            <span className="text-[11px] text-gray-400 dark:text-gray-500">
              {t('editor.dataSource.assistant.noPushdown')}
            </span>
          )}
        </>
      )}
    </div>
  );
}
