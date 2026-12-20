import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiErrorLine } from '../../lib/api-error-text.js';
import { api } from '../../lib/api-client.js';
import { ModelOptionGroups, type AiModelOption } from './ModelSelect.js';
import { EditGloballyLink } from './connections/section-parts.js';

interface Standards {
  model: string | null;
  functions: Record<string, string>;
}

export interface KiStandardsData {
  app: Standards;
  instanz: Standards;
  keys: string[];
  inherits: Record<string, string>;
  models: AiModelOption[];
  ungueltig: Array<{ fn: string | null; model: string; grund: string }>;
}

/**
 * What applies when the app makes no choice — as text for the empty option. The same order as
 * `appDefaultModelFor` + instance chain in the backend (ADR 0470): inherited app function → app general →
 * instance function → inherited instance function → instance general. Pure, so it is testable.
 */
export function geltendOhneEigeneWahl(
  d: Pick<KiStandardsData, 'app' | 'instanz' | 'inherits'>,
  fn: string | null
): { quelle: 'app-fn' | 'app' | 'instanz'; wert: string | null; von?: string } {
  if (fn === null) return { quelle: 'instanz', wert: d.instanz.model };
  const erbt = d.inherits[fn];
  if (erbt && d.app.functions[erbt])
    return { quelle: 'app-fn', wert: d.app.functions[erbt]!, von: erbt };
  if (d.app.model) return { quelle: 'app', wert: d.app.model };
  const instanz =
    d.instanz.functions[fn] ?? (erbt ? d.instanz.functions[erbt] : undefined) ?? d.instanz.model;
  return { quelle: 'instanz', wert: instanz ?? null };
}

/**
 * **Model defaults of this app** (ADR 0470): which model applies in this app
 * when a step or element specifies none — general and per function. Only what the instance allows the app
 * (default AI + grants) is on offer; the operator grants more in the matrix. Empty means “like …” — the
 * row says what then applies. What is no longer selectable after a revoked grant stays visible and is
 * marked (the runtime rejects it).
 */
export function AppKiStandards({ appId }: { appId: number }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [error, setError] = useState('');
  const { data } = useQuery({
    queryKey: ['ki-standards', appId],
    queryFn: () => api.get<{ data: KiStandardsData }>(`/api/admin/apps/${appId}/ki-standards`),
    select: (r) => r.data,
  });
  const setzen = useMutation({
    mutationFn: (v: { fnKey: string | null; model: string }) =>
      api.put(`/api/admin/apps/${appId}/ki-standards`, v),
    onSuccess: () => {
      setError('');
      void qc.invalidateQueries({ queryKey: ['ki-standards', appId] });
    },
    onError: (e: unknown) => setError(apiErrorLine(e, t)),
  });

  const zeilen = useMemo(() => [null, ...(data?.keys ?? [])] as Array<string | null>, [data?.keys]);
  if (!data?.app || !data.instanz) return null;
  const ungueltig = new Map((data.ungueltig ?? []).map((u) => [u.fn ?? '', u.grund]));
  const models = data.models ?? [];

  const ohneWahlText = (fn: string | null): string => {
    const g = geltendOhneEigeneWahl(data, fn);
    if (g.quelle === 'app-fn') return t('kiStandards.wieFunktion', { fn: t(`ai.fn.${g.von}`) });
    if (g.quelle === 'app') return t('kiStandards.wieApp');
    return t('kiStandards.wieInstanz', { wert: g.wert ?? t('ai.defaultModelUnset') });
  };

  return (
    <div data-testid="app-ki-standards" className="space-y-2 text-xs">
      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      <div className="grid grid-cols-[max-content_1fr] items-center gap-x-3 gap-y-1.5">
        {zeilen.map((fn) => {
          const wert = (fn === null ? data.app.model : data.app.functions[fn]) ?? '';
          const angeboten = models.some((m) => m.id === wert);
          const grund = ungueltig.get(fn ?? '');
          const id = `app-ki-standard-${fn ?? 'default'}`;
          return (
            <div key={fn ?? ''} className="contents">
              <label htmlFor={id} className="text-content-subtle">
                {fn === null ? t('ai.defaultModel') : t(`ai.fn.${fn}`)}
              </label>
              <div className="flex min-w-0 flex-col gap-0.5">
                <select
                  id={id}
                  data-testid={id}
                  value={wert}
                  disabled={setzen.isPending}
                  onChange={(e) => setzen.mutate({ fnKey: fn, model: e.target.value })}
                  className="min-w-0 rounded border border-edge-strong bg-surface px-2 py-1 text-content"
                >
                  <option value="">{ohneWahlText(fn)}</option>
                  {wert && !angeboten && <option value={wert}>{wert}</option>}
                  <ModelOptionGroups models={models} />
                </select>
                {grund && (
                  <p data-testid={`${id}-ungueltig`} className="text-amber-700 dark:text-amber-300">
                    {t(`kiStandards.ungueltig.${grund}`, { model: wert })}
                  </p>
                )}
              </div>
            </div>
          );
        })}
      </div>
      <p className="text-content-faint">
        {t('kiStandards.nurErlaubt')}{' '}
        <EditGloballyLink
          tab="llm-grants"
          testid="app-ki-standards-freigaben"
          label={t('kiStandards.mehrFreigeben')}
        />
      </p>
    </div>
  );
}
