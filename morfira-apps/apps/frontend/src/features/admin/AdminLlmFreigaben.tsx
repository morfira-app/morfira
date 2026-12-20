import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useFormatLocale } from '../../lib/format-locale.js';
import { Plus, X } from 'lucide-react';

import { api } from '../../lib/api-client.js';
import { useConfirm } from '../shared/ConfirmProvider.js';
import AdminPageShell from './AdminPageShell.js';
import type { AiModelOption } from './ModelSelect.js';
import { apiErrorLine } from '../../lib/api-error-text.js';
import { verbindungsName } from './connections/verbindungs-name.js';

export interface LlmMatrixGrant {
  id: number;
  appId: number;
  connectionSlug: string;
  /** `null` = all models of the connection. */
  model: string | null;
  erteiltVon: string | null;
  erteiltAm: string | null;
}

export interface LlmMatrixData {
  standard: { connectionSlug: string | null; models: string[] };
  apps: Array<{ id: number; slug: string; name: string; bestandteil: boolean }>;
  connections: Array<{ slug: string; name: string; isActive: boolean; isStandard: boolean }>;
  grants: LlmMatrixGrant[];
}

/** Only the model part of an identifier (`@verbindung/modell` → `modell`). */
export function modelOf(id: string): string {
  const slash = id.indexOf('/');
  return id.startsWith('@') && slash > 0 ? id.slice(slash + 1) : id;
}

type Zelle = { appId: number; slug: string };

/**
 * **KI & Wissen › KI-Modelle › Freigaben** (grants; ADR 0468): which app
 * may use which model of a global connection — as **one** matrix of the instance, rows = apps,
 * columns = connections (apps grow in number, connections hardly). The default AI is free for every
 * app (ADR 0223, E5) and sits in the header; each cell shows “all models” or the individually granted ones.
 *
 * Writing goes through the per-app routes (`POST/DELETE /api/admin/apps/:appId/llm-grants`) — a
 * grant remains an audited row. The app itself now shows its grants read-only
 * (`LlmGrantsSection`). The design suits the connector grants (E2): rows, columns, cell.
 */
export default function AdminLlmFreigaben() {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [error, setError] = useState('');
  const [offen, setOffen] = useState<Zelle | null>(null);
  const [entwurf, setEntwurf] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['llm-grants-matrix'],
    queryFn: () => api.get<{ data: LlmMatrixData }>('/api/admin/llm-grants'),
    select: (r) => r.data,
  });
  // The models of all global connections (without app filter) — the suggestions for granting.
  const { data: models } = useQuery({
    queryKey: ['ai-models', null, 'all'],
    queryFn: () => api.get<{ data: AiModelOption[] }>('/api/admin/ai/models'),
    select: (r) => r.data,
    staleTime: 60_000,
  });

  const invalidate = (appId: number) => {
    setError('');
    void qc.invalidateQueries({ queryKey: ['llm-grants-matrix'] });
    void qc.invalidateQueries({ queryKey: ['llm-grants', appId] });
    void qc.invalidateQueries({ queryKey: ['ai-models', appId] });
    void qc.invalidateQueries({ queryKey: ['admin-llm-connections'] });
  };
  const onError = (e: unknown) => setError(apiErrorLine(e, t));

  const erteilen = useMutation({
    mutationFn: (v: { appId: number; connectionSlug: string; model: string | null }) =>
      api.post(`/api/admin/apps/${v.appId}/llm-grants`, {
        connectionSlug: v.connectionSlug,
        model: v.model,
      }),
    onSuccess: (_r, v) => {
      setOffen(null);
      setEntwurf('');
      invalidate(v.appId);
    },
    onError,
  });
  const entziehen = useMutation({
    mutationFn: (g: LlmMatrixGrant) => api.delete(`/api/admin/apps/${g.appId}/llm-grants/${g.id}`),
    onSuccess: (_r, g) => invalidate(g.appId),
    onError,
  });

  const apps = data?.apps ?? [];
  const connections = data?.connections ?? [];
  const grants = data?.grants ?? [];

  // Revoking takes effect at the next model call — elements and steps of the app that name the
  // model then fail. Reversible (grant again), hence neutral.
  const entziehenNachFrage = async (g: LlmMatrixGrant) => {
    const app = apps.find((a) => a.id === g.appId);
    const conn = connections.find((c) => c.slug === g.connectionSlug);
    const ok = await confirm({
      text: t('llmMatrix.revokeConfirm', {
        what: g.model ?? t('llmGrants.allModels'),
        connection: conn ? verbindungsName(t, conn.name) : g.connectionSlug,
        app: app?.name ?? String(g.appId),
      }),
      confirmLabel: t('schemaGrants.revoke'),
      tone: 'neutral',
    });
    if (ok) entziehen.mutate(g);
  };

  const erteilt = (g: LlmMatrixGrant) =>
    t('llmMatrix.grantedBy', {
      who: g.erteiltVon ?? '—',
      when: g.erteiltAm ? new Date(g.erteiltAm).toLocaleString(locale) : '',
    });

  const standardText = [
    ...(data?.standard.connectionSlug
      ? [t('llmGrants.standardConnection', { slug: data.standard.connectionSlug })]
      : []),
    ...(data?.standard.models ?? []),
  ].join(' · ');

  return (
    <AdminPageShell scope="instance" intro={t('llmMatrix.intro')}>
      <p className="mb-3 text-xs text-content-muted">
        {t('llmGrants.standard')}{' '}
        <span className="font-mono" data-testid="llm-matrix-standard">
          {standardText || '—'}
        </span>
      </p>
      {error && <p className="mb-3 text-sm text-red-600 dark:text-red-400">{error}</p>}
      {isLoading ? (
        <div className="h-24 animate-pulse rounded-lg bg-surface-muted" />
      ) : connections.length === 0 ? (
        <p className="text-sm text-content-faint">{t('llmGrants.none')}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm" data-testid="llm-matrix">
            <thead>
              <tr className="border-b border-edge text-left text-content-muted">
                <th className="py-1.5 pr-3">{t('llmMatrix.app')}</th>
                {connections.map((c) => (
                  <th key={c.slug} className="py-1.5 pr-3 align-bottom">
                    {verbindungsName(t, c.name)}
                    <span className="block text-xs font-mono font-normal text-content-faint">
                      @{c.slug}
                      {c.isStandard && ` · ${t('llmGrants.standardBadge')}`}
                      {!c.isActive && ` · ${t('common.inactive')}`}
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {apps.map((a) => (
                <tr key={a.id} className="border-b border-edge align-top">
                  <td className="py-1.5 pr-3">
                    {a.name}
                    <span className="block text-xs font-mono text-content-faint">/{a.slug}</span>
                  </td>
                  {connections.map((c) => {
                    const hier = grants.filter(
                      (g) => g.appId === a.id && g.connectionSlug === c.slug
                    );
                    const alle = hier.find((g) => g.model === null);
                    const einzeln = hier.filter((g) => g.model !== null);
                    const istOffen = offen?.appId === a.id && offen.slug === c.slug;
                    const vorschlaege = (models ?? [])
                      .filter((m) => m.connectionSlug === c.slug)
                      .sort((x, y) => Number(x.kind === 'setup') - Number(y.kind === 'setup'))
                      .map((m) => ({ wert: modelOf(m.id), assistent: m.kind === 'setup' }));
                    return (
                      <td
                        key={c.slug}
                        className="py-1.5 pr-3"
                        data-testid={`llm-matrix-zelle-${a.slug}-${c.slug}`}
                      >
                        <div className="flex flex-wrap items-center gap-1">
                          {alle && (
                            <Chip
                              text={t('llmGrants.allModels')}
                              title={erteilt(alle)}
                              onRemove={() => void entziehenNachFrage(alle)}
                              removeLabel={t('llmGrants.revokeModel', {
                                model: t('llmGrants.allModels'),
                              })}
                            />
                          )}
                          {einzeln.map((g) => (
                            <Chip
                              key={g.id}
                              mono
                              text={g.model ?? ''}
                              title={erteilt(g)}
                              onRemove={() => void entziehenNachFrage(g)}
                              removeLabel={t('llmGrants.revokeModel', { model: g.model })}
                            />
                          ))}
                          {!alle && hier.length === 0 && c.isStandard && (
                            <span className="text-xs text-content-faint">
                              {t('llmGrants.onlyStandard')}
                            </span>
                          )}
                          {!alle && !istOffen && (
                            <button
                              type="button"
                              onClick={() => {
                                setOffen({ appId: a.id, slug: c.slug });
                                setEntwurf('');
                              }}
                              aria-label={t('llmMatrix.add', {
                                app: a.name,
                                connection: verbindungsName(t, c.name),
                              })}
                              title={t('llmMatrix.add', {
                                app: a.name,
                                connection: verbindungsName(t, c.name),
                              })}
                              className="inline-flex h-5 w-5 items-center justify-center rounded text-content-faint hover:bg-surface-muted hover:text-content"
                            >
                              <Plus className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                        {istOffen && (
                          <form
                            className="mt-1 flex flex-wrap items-center gap-1"
                            onSubmit={(e) => {
                              e.preventDefault();
                              if (entwurf.trim())
                                erteilen.mutate({
                                  appId: a.id,
                                  connectionSlug: c.slug,
                                  model: entwurf.trim(),
                                });
                            }}
                          >
                            <input
                              autoFocus
                              list={`llm-matrix-models-${c.slug}`}
                              value={entwurf}
                              onChange={(e) => setEntwurf(e.target.value)}
                              placeholder={t('llmGrants.modelPlaceholder')}
                              aria-label={t('llmGrants.modelPlaceholder')}
                              className="w-40 min-w-0 rounded border border-edge-strong bg-surface px-2 py-0.5 font-mono text-xs text-content"
                            />
                            <datalist id={`llm-matrix-models-${c.slug}`}>
                              {vorschlaege.map((m) => (
                                <option
                                  key={m.wert}
                                  value={m.wert}
                                  {...(m.assistent ? { label: t('ai.setupsGroup') } : {})}
                                />
                              ))}
                            </datalist>
                            <button
                              type="submit"
                              disabled={erteilen.isPending || !entwurf.trim()}
                              className="text-xs text-blue-600 hover:underline disabled:opacity-50 dark:text-blue-400"
                            >
                              {t('llmGrants.grantModel')}
                            </button>
                            <button
                              type="button"
                              disabled={erteilen.isPending}
                              onClick={() =>
                                erteilen.mutate({
                                  appId: a.id,
                                  connectionSlug: c.slug,
                                  model: null,
                                })
                              }
                              className="text-xs text-blue-600 hover:underline disabled:opacity-50 dark:text-blue-400"
                            >
                              {t('llmGrants.grantAll')}
                            </button>
                            <button
                              type="button"
                              onClick={() => setOffen(null)}
                              className="text-xs text-content-muted hover:underline"
                            >
                              {t('common.cancel')}
                            </button>
                          </form>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </AdminPageShell>
  );
}

function Chip({
  text,
  title,
  mono = false,
  onRemove,
  removeLabel,
}: {
  text: string;
  title: string;
  mono?: boolean;
  onRemove: () => void;
  removeLabel: string;
}) {
  return (
    <span
      title={title}
      className={`inline-flex items-center gap-0.5 rounded bg-surface-muted px-1.5 py-0.5 text-xs text-content ${mono ? 'font-mono' : ''}`}
    >
      {text}
      <button
        type="button"
        onClick={onRemove}
        aria-label={removeLabel}
        title={removeLabel}
        className="text-content-faint hover:text-red-600 dark:hover:text-red-400"
      >
        <X className="h-3 w-3" />
      </button>
    </span>
  );
}
