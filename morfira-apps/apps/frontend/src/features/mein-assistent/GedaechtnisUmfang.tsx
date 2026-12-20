import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { api } from '../../lib/api-client.js';
import { useConfirm } from '../shared/ConfirmProvider.js';

export interface Umfang {
  person: string;
  eintraege: number;
  zeichen: number;
  zuletzt: string | null;
}

export const GEDAECHTNIS_UMFANG_KEY = ['mein-gedaechtnis', 'umfang'] as const;

/**
 * For the admin (ADR 0551, decision E5): **who** has a memory and **how large** it is — never
 * what is in it. He can delete it, not read it.
 */
export default function GedaechtnisUmfang() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const { data = [] } = useQuery({
    queryKey: GEDAECHTNIS_UMFANG_KEY,
    queryFn: () => api.get<{ data: Umfang[] }>('/api/assistent/gedaechtnis/umfang'),
    select: (r) => r.data,
    retry: false,
  });
  if (data.length === 0) return null;

  const loeschen = async (person: string) => {
    const ok = await confirm({
      title: t('gedaechtnis.admin.loeschenTitel', { person }),
      text: t('gedaechtnis.admin.loeschenText'),
      tone: 'danger',
    });
    if (!ok) return;
    await api.post(`/api/assistent/gedaechtnis/von/${encodeURIComponent(person)}/vergessen`, {});
    await qc.invalidateQueries({ queryKey: GEDAECHTNIS_UMFANG_KEY });
  };

  return (
    <div className="space-y-1 pt-2" data-testid="gedaechtnis-umfang">
      <p>{t('gedaechtnis.admin.titel')}</p>
      <p className="text-content-muted">{t('gedaechtnis.admin.hinweis')}</p>
      <ul className="space-y-0.5">
        {data.map((u) => (
          <li
            key={u.person}
            className="flex items-center justify-between gap-2"
            data-testid={`gedaechtnis-umfang-${u.person}`}
          >
            <span>
              {u.person}
              <span className="text-content-muted">
                {' — '}
                {t('gedaechtnis.admin.umfang', { count: u.eintraege, zeichen: u.zeichen })}
              </span>
            </span>
            <button
              type="button"
              onClick={() => void loeschen(u.person)}
              className="text-content-muted hover:text-content hover:underline"
            >
              {t('gedaechtnis.loeschen')}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
