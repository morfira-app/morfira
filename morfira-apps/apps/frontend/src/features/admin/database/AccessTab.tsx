import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';

import { useIncomingGrants } from './use-database.js';

interface Props {
  appId: number;
  appSlug?: string;
  dbSchema: string;
}

/**
 * Reiter „Zugriff": welche anderen Apps diese Tabelle lesen oder schreiben dürfen. Freigaben gelten
 * je Schema (ADR 0217), also für alle Tabellen der App — der Reiter sagt das, damit niemand eine
 * Freigabe je Tabelle sucht. Erteilt werden sie bei der empfangenden App unter „Datenzugriff".
 */
export default function AccessTab({ appId, appSlug, dbSchema }: Props) {
  const { t } = useTranslation();
  const { data: incoming = [], isLoading } = useIncomingGrants(appId);
  return (
    <div className="space-y-3 text-sm" data-testid="database-access">
      <p className="text-content-muted">{t('database.accessIntro', { schema: dbSchema })}</p>
      {isLoading ? (
        <p className="text-content-subtle">{t('common.loading')}</p>
      ) : incoming.length === 0 ? (
        <p className="text-content-faint">{t('database.accessNone')}</p>
      ) : (
        <ul className="space-y-1">
          {incoming.map((g) => (
            <li
              key={`${g.appId}:${g.recht}`}
              className="flex items-baseline gap-2 rounded border border-edge px-2 py-1.5"
            >
              <span className="font-medium text-content">{g.appName}</span>
              <span className="text-xs text-content-faint">
                {g.recht === 'schreiben' ? t('database.rightWrite') : t('database.rightRead')}
                {g.erteiltVon ? ` · ${g.erteiltVon}` : ''}
              </span>
            </li>
          ))}
        </ul>
      )}
      {appSlug && (
        <Link
          to="/$appSlug/admin/access"
          params={{ appSlug }}
          search={{ tab: 'data-access' }}
          className="text-xs text-blue-600 hover:underline dark:text-blue-400"
        >
          {t('database.accessManage')}
        </Link>
      )}
    </div>
  );
}
