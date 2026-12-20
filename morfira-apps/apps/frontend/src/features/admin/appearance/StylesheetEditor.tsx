import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiErrorLine } from '../../../lib/api-error-text.js';
import { api } from '../../../lib/api-client.js';

/**
 * The power-user door in the appearance editor (ADR 0095): custom CSS as an **artifact**.
 *
 * Four separate operations, and the separation is the point: write · view · release ·
 * revoke. An input field would have only one, and none at which a human looks.
 *
 * Visible only to super admins. Free CSS is no longer a setting, but a
 * trust level: it can create content (`::before { content }`) and hide it
 * (`display: none`) — that is, lie about data.
 */

export interface Stylesheet {
  id: number;
  appId: number | null;
  name: string;
  description: string | null;
  source: string;
  sourceHash: string;
  isActive: boolean;
  updatedAt: string;
  updatedBy: string | null;
}

interface Props {
  /** `null` = instance scope. */
  appId: number | null;
  /** Slug of the app — the compiler derives the scope from it. */
  appSlug: string | null;
  /** Reports the compiled result upward, so that the preview shows it. */
  onPreview: (css: string | undefined) => void;
}

const eingabe =
  'w-full rounded-lg border border-edge-strong bg-surface px-2.5 py-1.5 text-sm text-content focus:outline-none focus:ring-2 focus:ring-blue-500';

export function StylesheetEditor({ appId, appSlug, onPreview }: Props) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const schluessel = ['stylesheets', appId ?? 'instance'] as const;

  const { data: liste } = useQuery({
    queryKey: schluessel,
    queryFn: () =>
      api.get<{ data: Stylesheet[] }>(
        `/api/admin/stylesheets${appId === null ? '' : `?appId=${appId}`}`
      ),
    select: (r) => r.data,
  });

  const [gewaehlt, setGewaehlt] = useState<number | 'neu'>('neu');
  const [name, setName] = useState('');
  const [quelle, setQuelle] = useState('');
  const [fehler, setFehler] = useState('');
  const [hinweise, setHinweise] = useState<string[]>([]);

  const aktuell = useMemo(
    () => (gewaehlt === 'neu' ? null : ((liste ?? []).find((s) => s.id === gewaehlt) ?? null)),
    [gewaehlt, liste]
  );

  // Scope changed ⇒ reset the selection; a stylesheet belongs to **one** scope.
  useEffect(() => {
    setGewaehlt('neu');
    setName('');
    setQuelle('');
    setFehler('');
    setHinweise([]);
    onPreview(undefined);
    // onPreview is stable (useCallback in the parent) — only the scope should trigger this.
  }, [appId, onPreview]);

  useEffect(() => {
    if (!aktuell) return;
    setName(aktuell.name);
    setQuelle(aktuell.source);
  }, [aktuell]);

  /** Compile without saving — viewing comes before releasing. */
  const vorschau = useMutation({
    mutationFn: () =>
      api.post<{ data: { compiled: string; warnings: string[] } }>(
        '/api/admin/stylesheets/preview',
        {
          appId: appSlug,
          source: quelle,
        }
      ),
    onSuccess: (r) => {
      setFehler('');
      setHinweise(r.data.warnings);
      onPreview(r.data.compiled);
    },
    onError: (e) => {
      setFehler(apiErrorLine(e, t));
      onPreview(undefined);
    },
  });

  const speichern = useMutation({
    mutationFn: () =>
      aktuell
        ? api.put<{ data: Stylesheet; warnings: string[] }>(
            `/api/admin/stylesheets/${aktuell.id}`,
            {
              name,
              source: quelle,
            }
          )
        : api.post<{ data: Stylesheet; warnings: string[] }>('/api/admin/stylesheets', {
            appId,
            name,
            source: quelle,
          }),
    onSuccess: async (r) => {
      setFehler('');
      setHinweise(r.warnings ?? []);
      setGewaehlt(r.data.id);
      await qc.invalidateQueries({ queryKey: schluessel });
    },
    onError: (e) => setFehler(apiErrorLine(e, t)),
  });

  const schalten = useMutation({
    mutationFn: (aktiv: boolean) =>
      api.post(`/api/admin/stylesheets/${aktuell!.id}/active`, { active: aktiv }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: schluessel });
    },
    onError: (e) => setFehler(apiErrorLine(e, t)),
  });

  const loeschen = useMutation({
    mutationFn: () => api.delete(`/api/admin/stylesheets/${aktuell!.id}`),
    onSuccess: async () => {
      setGewaehlt('neu');
      setName('');
      setQuelle('');
      onPreview(undefined);
      await qc.invalidateQueries({ queryKey: schluessel });
    },
    onError: (e) => setFehler(apiErrorLine(e, t)),
  });

  const veraendert = aktuell ? aktuell.source !== quelle || aktuell.name !== name : quelle !== '';

  return (
    <section className="rounded-xl border border-edge bg-surface p-4">
      <h2 className="text-xs font-semibold uppercase tracking-wide text-content-subtle">
        {t('stylesheet.title')}
      </h2>
      <p className="mt-1 text-xs text-content-subtle">{t('stylesheet.intro')}</p>

      <div className="mt-3 space-y-3">
        <select
          value={String(gewaehlt)}
          onChange={(e) => setGewaehlt(e.target.value === 'neu' ? 'neu' : Number(e.target.value))}
          className={eingabe}
          data-testid="stylesheet-select"
        >
          <option value="neu">{t('stylesheet.new')}</option>
          {(liste ?? []).map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
              {s.isActive ? ` — ${t('stylesheet.activeMark')}` : ''}
            </option>
          ))}
        </select>

        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={t('stylesheet.namePlaceholder')}
          className={eingabe}
          data-testid="stylesheet-name"
        />

        <textarea
          value={quelle}
          onChange={(e) => setQuelle(e.target.value)}
          rows={10}
          spellCheck={false}
          placeholder={'.meine-klasse {\n  border-radius: 0;\n}'}
          className={`${eingabe} font-mono text-xs`}
          data-testid="stylesheet-source"
        />

        {fehler && (
          <p
            className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 p-2 text-xs text-red-700 dark:text-red-300"
            data-testid="stylesheet-error"
          >
            {fehler}
          </p>
        )}
        {hinweise.length > 0 && (
          <ul className="space-y-1" data-testid="stylesheet-warnings">
            {hinweise.map((h) => (
              <li key={h} className="text-xs text-amber-600 dark:text-amber-400">
                {h}
              </li>
            ))}
          </ul>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => vorschau.mutate()}
            disabled={!quelle.trim() || vorschau.isPending}
            className="rounded-lg border border-edge-strong px-3 py-1.5 text-sm text-content-strong disabled:opacity-40"
            data-testid="stylesheet-preview"
          >
            {t('stylesheet.preview')}
          </button>
          <button
            type="button"
            onClick={() => speichern.mutate()}
            disabled={!name.trim() || !quelle.trim() || !veraendert || speichern.isPending}
            className="rounded-lg bg-blue-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-40"
            data-testid="stylesheet-save"
          >
            {t('common.save')}
          </button>
          {aktuell && (
            <>
              <button
                type="button"
                onClick={() => schalten.mutate(!aktuell.isActive)}
                className={`rounded-lg px-3 py-1.5 text-sm font-medium ${
                  aktuell.isActive
                    ? 'border border-amber-400 text-amber-700 dark:text-amber-300'
                    : 'bg-emerald-600 text-white'
                }`}
                data-testid="stylesheet-toggle"
              >
                {t(aktuell.isActive ? 'stylesheet.deactivate' : 'stylesheet.activate')}
              </button>
              <button
                type="button"
                onClick={() => loeschen.mutate()}
                className="ml-auto text-xs text-red-600 hover:text-red-700 dark:text-red-400"
                data-testid="stylesheet-delete"
              >
                {t('common.delete')}
              </button>
            </>
          )}
        </div>

        {aktuell && (
          <p className="text-[11px] text-content-faint">
            {t('stylesheet.meta', {
              hash: aktuell.sourceHash.slice(0, 12),
              von: aktuell.updatedBy ?? '—',
            })}
          </p>
        )}
        <p className="text-[11px] text-content-faint">{t('stylesheet.escape')}</p>
      </div>
    </section>
  );
}
