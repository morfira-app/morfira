import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../../../lib/api-client.js';
import { useConfirm } from '../../shared/ConfirmProvider.js';
import { useResolvedTemplate } from '../../page-context/use-element-value.js';
import type { ElementProps } from '../registry.js';
import { apiErrorLine } from '../../../lib/api-error-text.js';
import { useAkzent } from '../akzent.js';
import i18n from 'i18next';

interface KnowledgeCoverageConfig {
  title?: string;
  notePage?: string;
  /** Page with an interview element (ADR 0351) — then one link per table leads there. */
  interviewPage?: string;
}

interface TableCoverage {
  table: string;
  notes: number;
  fieldCount: number;
  fields: Array<{ name: string; notes: number }>;
  records: number;
}

interface AppCoverage {
  slug: string;
  name: string;
  tables: TableCoverage[];
}

type DeadReason = 'app' | 'table' | 'field' | 'form';

interface DeadAnchor {
  anchor: string;
  reason: DeadReason;
  notes: Array<{ id: string; title: string }>;
  more: boolean;
  candidates?: string[];
}

interface KnowledgeCoverage {
  configured: boolean;
  tables: number;
  withKnowledge: number;
  apps: AppCoverage[];
  dead: DeadAnchor[];
  deadTruncated: boolean;
  canRetarget: boolean;
}

const hatWissen = (t: TableCoverage) => t.notes > 0 || t.fields.length > 0 || t.records > 0;

/**
 * knowledge-coverage (Knowledge expansion M4b, ADR 0350): how much knowledge hangs on the tables of
 * the apps, and which anchors point to an app, table or field that no longer exists. Reading is
 * done via `GET /api/apps/:appId/knowledge/coverage`; the server puts Core's count per anchor next
 * to the inventory from Apps. An administrator can re-attach a dead anchor to an existing place.
 */
export default function KnowledgeCoverageElement({ element, appId }: ElementProps) {
  const cfg = element.config as unknown as KnowledgeCoverageConfig;
  const { t } = useTranslation();
  // Token-capable: the Knowledge app names `/${app.APP_SLUG}/notizen` so that it works under any slug.
  const resolvedPage = useResolvedTemplate(cfg.notePage ?? '').trim();
  const notePage = resolvedPage && !resolvedPage.includes('${') ? resolvedPage : '/wissen/notizen';
  const resolvedInterview = useResolvedTemplate(cfg.interviewPage ?? '').trim();
  const interviewPage = resolvedInterview.includes('${') ? '' : resolvedInterview;
  const resolvedTitle = useResolvedTemplate(cfg.title ?? '');
  const title = resolvedTitle.trim() || t('knowledgeCoverage.defaultTitle');
  const [onlyMissing, setOnlyMissing] = useState(false);
  // After re-attaching, the row disappears (the anchor is no longer dead) — so the message stands
  // here and not in the row.
  const [moved, setMoved] = useState<{ from: string; to: string; notes: number } | null>(null);

  const { data, isLoading, error } = useQuery({
    queryKey: ['knowledge-coverage', appId],
    queryFn: () => api.get<{ data: KnowledgeCoverage }>(`/api/apps/${appId}/knowledge/coverage`),
    select: (r) => r.data,
  });

  const apps = (data?.apps ?? [])
    .map((a) => ({ ...a, tables: onlyMissing ? a.tables.filter((x) => !hatWissen(x)) : a.tables }))
    .filter((a) => a.tables.length > 0);

  return (
    <div
      className="flex flex-col gap-3 p-4 rounded-lg border border-edge bg-surface h-full overflow-hidden"
      data-testid="knowledge-coverage"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 className="text-sm font-semibold text-content flex-1 min-w-0 break-words">{title}</h3>
        {data?.configured && data.tables > 0 && (
          <label className="flex items-center gap-1.5 text-xs text-content-muted shrink-0">
            <input
              type="checkbox"
              checked={onlyMissing}
              onChange={(e) => setOnlyMissing(e.target.checked)}
            />
            {t('knowledgeCoverage.onlyMissing')}
          </label>
        )}
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto flex flex-col gap-4">
        {isLoading && <Hinweis text={t('knowledgeCoverage.loading')} />}
        {error && (
          <p className="text-xs text-red-600 dark:text-red-400">
            {t('knowledgeCoverage.error', { message: fehlertext(error) })}
          </p>
        )}
        {data && !data.configured && <Hinweis text={t('knowledgeCoverage.notConfigured')} />}

        {data?.configured && (
          <>
            <p className="text-sm text-content" data-testid="knowledge-coverage-summary">
              {data.tables === 0
                ? t('knowledgeCoverage.noTables')
                : t('knowledgeCoverage.summary', {
                    count: data.tables,
                    withKnowledge: data.withKnowledge,
                  })}
            </p>

            {apps.map((app) => (
              <section key={app.slug} className="flex flex-col gap-1">
                <h4 className="text-[11px] uppercase tracking-wide text-content-faint">
                  {app.name}
                </h4>
                <div className="overflow-x-auto">
                  {/* Fixed columns: the tables of all apps line up one above the other this way,
                      instead of each app computing its own widths from its content. */}
                  <table className="w-full text-sm table-fixed">
                    <colgroup>
                      <col className="w-[30%]" />
                      <col className="w-[18%]" />
                      <col className="w-[28%]" />
                      <col className="w-[24%]" />
                    </colgroup>
                    <thead>
                      <tr className="text-left text-xs text-content-muted border-b border-edge">
                        <th className="py-1 pr-2 font-medium">{t('knowledgeCoverage.colTable')}</th>
                        <th className="py-1 pr-2 font-medium text-right">
                          {t('knowledgeCoverage.colNotes')}
                        </th>
                        <th className="py-1 pr-2 font-medium">
                          {t('knowledgeCoverage.colFields')}
                        </th>
                        <th className="py-1 font-medium text-right">
                          {t('knowledgeCoverage.colRecords')}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {app.tables.map((row) => (
                        <tr
                          key={row.table}
                          className="border-b border-edge last:border-0 align-top"
                          data-testid={`coverage-${app.slug}-${row.table}`}
                        >
                          <td className="py-1 pr-2 font-mono text-xs text-content break-words">
                            {row.table}
                            {!hatWissen(row) && (
                              <span className="block font-sans text-[11px] whitespace-nowrap text-amber-700 dark:text-amber-400">
                                {t('knowledgeCoverage.none')}
                              </span>
                            )}
                            {interviewPage && (
                              <a
                                href={`${interviewPage}?app=${encodeURIComponent(app.slug)}&table=${encodeURIComponent(row.table)}`}
                                className="block font-sans text-[11px] whitespace-nowrap text-blue-600 dark:text-blue-400 hover:underline"
                              >
                                {t('knowledgeCoverage.interview')}
                              </a>
                            )}
                          </td>
                          <td className="py-1 pr-2 text-right tabular-nums">{row.notes}</td>
                          <td className="py-1 pr-2 text-xs text-content-muted">
                            {t('knowledgeCoverage.fieldsOf', {
                              count: row.fieldCount,
                              withKnowledge: row.fields.length,
                            })}
                            {row.fields.length > 0 && (
                              <span className="block text-content-faint">
                                {row.fields.map((f) => `${f.name} (${f.notes})`).join(', ')}
                              </span>
                            )}
                          </td>
                          <td className="py-1 text-right tabular-nums">{row.records}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            ))}
            {onlyMissing && apps.length === 0 && data.tables > 0 && (
              <Hinweis text={t('knowledgeCoverage.allCovered')} />
            )}

            <section className="flex flex-col gap-2" data-testid="knowledge-coverage-dead">
              <h4 className="text-sm font-semibold text-content">
                {t('knowledgeCoverage.deadTitle', { count: data.dead.length })}
              </h4>
              {moved && (
                <p className="text-xs text-green-700 dark:text-green-400" role="status">
                  {t('knowledgeCoverage.retargetDone', {
                    count: moved.notes,
                    from: moved.from,
                    to: moved.to,
                  })}
                </p>
              )}
              {data.dead.length === 0 ? (
                <Hinweis text={t('knowledgeCoverage.deadNone')} />
              ) : (
                <>
                  <p className="text-xs text-content-muted">{t('knowledgeCoverage.deadIntro')}</p>
                  <ul className="flex flex-col gap-2">
                    {data.dead.map((d) => (
                      <DeadRow
                        key={d.anchor}
                        dead={d}
                        appId={appId}
                        notePage={notePage}
                        canRetarget={data.canRetarget}
                        onMoved={setMoved}
                      />
                    ))}
                  </ul>
                  {data.deadTruncated && <Hinweis text={t('knowledgeCoverage.deadTruncated')} />}
                </>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  );
}

function Hinweis({ text }: { text: string }) {
  return <p className="text-xs text-content-faint">{text}</p>;
}

function fehlertext(err: unknown): string {
  return apiErrorLine(err, i18n.t.bind(i18n));
}

function DeadRow({
  dead,
  appId,
  notePage,
  canRetarget,
  onMoved,
}: {
  dead: DeadAnchor;
  appId: number;
  notePage: string;
  canRetarget: boolean;
  onMoved: (moved: { from: string; to: string; notes: number }) => void;
}) {
  const akzent = useAkzent();
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const [target, setTarget] = useState('');
  const candidates = dead.candidates ?? [];

  const retarget = useMutation({
    mutationFn: (to: string) =>
      api.post<{ data: { notes: number; unproven: number } }>(
        `/api/apps/${appId}/knowledge/coverage/retarget`,
        { from: dead.anchor, to }
      ),
    onSuccess: (res, to) => {
      onMoved({ from: dead.anchor, to, notes: res.data.notes });
      return queryClient.invalidateQueries({ queryKey: ['knowledge-coverage', appId] });
    },
  });

  return (
    <li
      className="rounded border border-edge p-2 flex flex-col gap-1.5"
      data-testid="knowledge-coverage-dead-row"
    >
      <div className="flex flex-wrap items-baseline gap-x-2">
        <code className="text-xs text-content break-all">{dead.anchor}</code>
        <span className="text-xs text-content-muted">
          {t(`knowledgeCoverage.reason_${dead.reason}`)}
        </span>
      </div>
      <ul className="flex flex-wrap gap-x-3 gap-y-0.5">
        {dead.notes.map((n) => (
          <li key={n.id}>
            <a
              href={`${notePage}?note_id=${encodeURIComponent(n.id)}`}
              className="text-xs text-blue-600 dark:text-blue-400 hover:underline"
            >
              {n.title || n.id}
            </a>
          </li>
        ))}
        {dead.more && <li className="text-xs text-content-faint">{t('knowledgeCoverage.more')}</li>}
      </ul>
      {canRetarget && candidates.length > 0 && (
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!target) return;
            void confirm({
              title: t('knowledgeCoverage.retargetConfirmTitle'),
              text: t('knowledgeCoverage.retargetConfirm', { from: dead.anchor, to: target }),
              confirmLabel: t('knowledgeCoverage.retarget'),
              tone: 'neutral',
            }).then((ok) => {
              if (ok) retarget.mutate(target);
            });
          }}
        >
          <label className="text-xs text-content-muted" htmlFor={`kcov-${dead.anchor}`}>
            {t('knowledgeCoverage.retargetLabel')}
          </label>
          <select
            id={`kcov-${dead.anchor}`}
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            className="min-w-0 max-w-full px-2 py-1 border border-edge-strong rounded text-xs font-mono bg-surface text-content"
          >
            <option value="">{t('knowledgeCoverage.retargetChoose')}</option>
            {candidates.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <button
            type="submit"
            disabled={!target || retarget.isPending}
            className={`text-xs px-2 py-1 rounded disabled:opacity-50 ${akzent('knopf')}`}
          >
            {t('knowledgeCoverage.retarget')}
          </button>
        </form>
      )}
      {retarget.error && (
        <p className="text-xs text-red-600 dark:text-red-400">
          {t('knowledgeCoverage.retargetError', { message: fehlertext(retarget.error) })}
        </p>
      )}
    </li>
  );
}
