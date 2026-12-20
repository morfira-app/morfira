import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { api } from '../../lib/api-client.js';
import type { UsagesTarget } from './UsagesDialog.js';

interface Usage {
  objectType:
    | 'element'
    | 'action'
    | 'workflow'
    | 'report'
    | 'ui_rule'
    | 'fragment'
    | 'template'
    | 'saved_query'
    | 'schema'
    | 'skill'
    | 'macro';
  objectId: number;
  name: string;
  pageName?: string;
  /** Collections (ADR 0235): found in another app. */
  appName?: string;
  /** Collections: instance-wide package — renaming does not carry it along. */
  manual?: boolean;
}

interface Props {
  appId: number;
  target: UsagesTarget;
}

/**
 * The hits of the usage search (ADR 0056) as a list — shared by the dialog and the “Verwendung”
 * tab of the “Datenbank” workspace. One presentation, two frames.
 */
export default function UsagesList({ appId, target }: Props) {
  const { t } = useTranslation();
  const { data: usages, isLoading } = useQuery({
    queryKey: ['usages', appId, target.kind, target.key],
    queryFn: () =>
      api.get<{ data: Usage[] }>(
        `/api/admin/apps/${appId}/usages?kind=${target.kind}&key=${encodeURIComponent(target.key)}`
      ),
    select: (r) => r.data,
  });

  const typeLabel = (u: Usage) =>
    u.objectType === 'element'
      ? t('usages.typeElement', { page: u.pageName ?? '?' })
      : u.objectType === 'ui_rule'
        ? t('usages.typeUiRule', { page: u.pageName ?? '?' })
        : t(`usages.type_${u.objectType}`);

  if (isLoading) return <p className="text-content-faint">{t('common.loading')}</p>;
  if ((usages?.length ?? 0) === 0) {
    return <p className="text-green-600 dark:text-green-400">{t('usages.none')}</p>;
  }
  return (
    <>
      <p className="mb-2 text-xs text-content-faint">
        {t('usages.count', { count: usages?.length ?? 0 })}
      </p>
      <ul className="space-y-1">
        {(usages ?? []).map((u) => (
          <li
            key={`${u.objectType}:${u.objectId}`}
            className="flex items-baseline gap-2 rounded border border-edge px-2 py-1.5"
          >
            <span className="font-medium text-content">{u.name}</span>
            <span className="text-xs text-content-faint">
              {typeLabel(u)}
              {u.appName ? ` · ${t('usages.otherApp', { app: u.appName })}` : ''}
            </span>
            {u.manual && (
              <span className="ml-auto text-xs text-amber-700 dark:text-amber-400">
                {t('usages.manual')}
              </span>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}
