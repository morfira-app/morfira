import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api-client.js';
import { shareTargetPath, type ShareTarget } from './share-target.js';

/**
 * `/teilen` — this is where the phone sends what one shares with Morfira (ADR 0193). If there is
 * exactly one target, it goes there without a stop; several are offered to choose from; for none,
 * it says so.
 */
export default function ShareTargetPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { data: ziele, isLoading } = useQuery({
    queryKey: ['share-targets'],
    queryFn: () => api.get<{ data: ShareTarget[] }>('/api/apps/share-targets'),
    select: (r) => r.data,
  });
  const search = typeof window === 'undefined' ? '' : window.location.search;
  const einziges = ziele?.length === 1 ? ziele[0] : undefined;

  useEffect(() => {
    if (einziges) void navigate({ to: shareTargetPath(einziges, search), replace: true });
  }, [einziges, search, navigate]);

  if (isLoading || einziges) {
    return <p className="p-6 text-sm text-content-muted">{t('shareTarget.loading')}</p>;
  }
  if (!ziele || ziele.length === 0) {
    return <p className="p-6 text-sm text-content-muted">{t('shareTarget.none')}</p>;
  }
  return (
    <div className="p-6 space-y-3">
      <p className="text-sm text-content-muted">{t('shareTarget.choose')}</p>
      <ul className="space-y-2">
        {ziele.map((z) => (
          <li key={`${z.appSlug}/${z.pageSlug}`}>
            <button
              type="button"
              onClick={() => void navigate({ to: shareTargetPath(z, search) })}
              className="w-full rounded-lg border border-edge bg-surface px-4 py-3 text-left text-sm text-content hover:bg-surface-sunken"
            >
              <span className="font-medium">{z.appName}</span>
              <span className="text-content-muted"> · {z.title}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
