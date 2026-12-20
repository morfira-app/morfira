import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';

import { api } from '../../lib/api-client.js';
import { apiErrorLine } from '../../lib/api-error-text.js';

interface UebergabeOrt {
  appId: number;
  appSlug: string;
  appName: string;
  pageId: number;
  pageSlug: string;
  pageTitle: string;
  elementId: number;
  noteParam: string;
}

interface UebergabeDaten {
  titel: string;
  markdown: string;
  orte: UebergabeOrt[];
}

const KNOPF =
  'rounded border border-edge px-2.5 py-1 text-xs font-medium text-content hover:bg-surface-raised disabled:opacity-50';

/**
 * **Handover** (ADR 0573): for
 * vacation, illness or leaving, Morfira compiles what is open — without a model, without memory.
 * The person creates it as a **private** note in one of their notebooks, adds to it there and
 * shares it themselves.
 */
export default function Uebergabe() {
  const { t } = useTranslation();
  const [offen, setOffen] = useState(false);
  const [ort, setOrt] = useState<number>(0);
  const { data, isFetching, error } = useQuery({
    queryKey: ['heute', 'uebergabe'],
    queryFn: () => api.get<{ data: UebergabeDaten }>('/api/heute/uebergabe'),
    select: (r) => r.data,
    enabled: offen,
    staleTime: 0,
  });
  const anlegen = useMutation({
    mutationFn: async () => {
      const ziel = data!.orte[ort]!;
      const basis = `/api/apps/${ziel.appId}/knowledge/notebook/notes`;
      const ref = { pageId: ziel.pageId, elementId: ziel.elementId };
      const neu = await api.post<{ data: { id: string } }>(basis, {
        ...ref,
        title: data!.titel,
        visibility: 'private',
      });
      await api.put(`${basis}/${encodeURIComponent(neu.data.id)}`, {
        ...ref,
        bodyMd: data!.markdown,
      });
      return { ziel, id: neu.data.id };
    },
  });

  return (
    <section className="space-y-3" data-testid="heute-uebergabe">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-content">{t('heute.uebergabe.titel')}</h2>
          <p className="text-sm text-content-muted">{t('heute.uebergabe.intro')}</p>
        </div>
        {!offen && (
          <button
            type="button"
            className={KNOPF}
            onClick={() => setOffen(true)}
            data-testid="uebergabe-zusammenstellen"
          >
            {t('heute.uebergabe.zusammenstellen')}
          </button>
        )}
      </div>
      {offen && isFetching && <p className="text-sm text-content-muted">{t('heute.laedt')}</p>}
      {error && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {apiErrorLine(error, t)}
        </p>
      )}
      {offen && data && (
        <div className="space-y-2">
          <pre
            className="max-h-80 overflow-auto whitespace-pre-wrap rounded border border-edge bg-surface-raised p-3 text-xs text-content"
            data-testid="uebergabe-text"
          >
            {data.markdown}
          </pre>
          {anlegen.data ? (
            <p className="text-sm text-content" data-testid="uebergabe-angelegt">
              {t('heute.uebergabe.angelegt', { ort: anlegen.data.ziel.appName })}{' '}
              <Link
                to="/$appSlug/$pageSlug"
                params={{
                  appSlug: anlegen.data.ziel.appSlug,
                  pageSlug: anlegen.data.ziel.pageSlug,
                }}
                search={{ [anlegen.data.ziel.noteParam]: anlegen.data.id } as never}
                className="underline"
              >
                {t('heute.oeffnen')}
              </Link>
            </p>
          ) : data.orte.length === 0 ? (
            <p className="text-sm text-content-muted">{t('heute.uebergabe.keinNotizbuch')}</p>
          ) : (
            <div className="flex flex-wrap items-end gap-2">
              <label className="flex flex-col gap-1 text-xs text-content-muted">
                {t('heute.uebergabe.notizbuch')}
                <select
                  className="rounded border border-edge bg-surface px-2 py-1 text-sm text-content"
                  value={ort}
                  onChange={(e) => setOrt(Number(e.target.value))}
                  data-testid="uebergabe-ort"
                >
                  {data.orte.map((o, i) => (
                    <option key={`${o.appId}-${o.elementId}`} value={i}>
                      {`${o.appName} · ${o.pageTitle}`}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                className={KNOPF}
                disabled={anlegen.isPending}
                onClick={() => anlegen.mutate()}
                data-testid="uebergabe-anlegen"
              >
                {t('heute.uebergabe.anlegen')}
              </button>
            </div>
          )}
          {anlegen.error && (
            <p role="alert" className="text-xs text-red-600 dark:text-red-400">
              {apiErrorLine(anlegen.error, t)}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
