import { useTranslation } from 'react-i18next';
import type { DataSource } from '@morfira/types';

const feld =
  'px-2 py-1.5 text-xs border border-edge rounded bg-surface text-content focus:outline-none focus:ring-1 focus:ring-blue-400';
const etikett = 'text-xs text-content-muted';

const STATUS = ['ok', 'error', 'cancelled'] as const;
const SICHTEN = ['agents', 'totals', 'timeline', 'tools'] as const;

interface AgentSourceFieldsProps {
  ds: DataSource;
  /** Patches fields of the source; `undefined` removes one. */
  onPatch: (patch: Record<string, unknown>) => void;
}

/**
 * The settings of the two agent sources (`agent-runs`, `agent-metrics`, ADR 0593) in the data
 * source editor. They only narrow — which agents a person sees is decided by the server at every
 * call, and the hint says so: a builder must not read the scope as a permission.
 */
export default function AgentSourceFields({ ds, onPatch }: AgentSourceFieldsProps) {
  const { t } = useTranslation();
  const laeufe = ds.type === 'agent-runs';
  const zahl = (wert: string) => (wert ? Number(wert) : undefined);

  return (
    <div className="px-3 space-y-2" data-testid="ds-agent">
      <p className="text-[11px] text-content-muted">
        {t(laeufe ? 'editor.dataSource.agentRunsHint' : 'editor.dataSource.agentMetricsHint')}
      </p>
      <label className="flex flex-col gap-1">
        <span className={etikett}>{t('editor.dataSource.agentScope')}</span>
        <select
          data-testid="ds-agent-scope"
          value={ds.agentScope ?? 'app'}
          onChange={(e) => onPatch({ agentScope: e.target.value === 'all' ? 'all' : undefined })}
          className={feld}
        >
          <option value="app">{t('editor.dataSource.agentScopeApp')}</option>
          <option value="all">{t('editor.dataSource.agentScopeAll')}</option>
        </select>
      </label>
      {!laeufe && (
        <label className="flex flex-col gap-1">
          <span className={etikett}>{t('editor.dataSource.agentView')}</span>
          <select
            data-testid="ds-agent-view"
            value={ds.metricsView ?? 'agents'}
            onChange={(e) =>
              onPatch({ metricsView: e.target.value === 'agents' ? undefined : e.target.value })
            }
            className={feld}
          >
            {SICHTEN.map((s) => (
              <option key={s} value={s}>
                {t(`editor.dataSource.agentViews.${s}`)}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="flex flex-col gap-1">
        <span className={etikett}>{t('editor.dataSource.agentName')}</span>
        <input
          data-testid="ds-agent-name"
          type="text"
          value={ds.agent ?? ''}
          onChange={(e) => onPatch({ agent: e.target.value || undefined })}
          placeholder={t('editor.dataSource.agentNamePlaceholder')}
          className={`${feld} font-mono`}
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className={etikett}>{t('editor.dataSource.agentDays')}</span>
        <input
          data-testid="ds-agent-days"
          type="number"
          min={1}
          max={366}
          value={ds.days ?? ''}
          onChange={(e) => onPatch({ days: zahl(e.target.value) })}
          placeholder="30"
          className={feld}
        />
      </label>
      {laeufe && (
        <>
          <label className="flex flex-col gap-1">
            <span className={etikett}>{t('editor.dataSource.agentStatus')}</span>
            <select
              data-testid="ds-agent-status"
              value={STATUS.includes(ds.runStatus as (typeof STATUS)[number]) ? ds.runStatus : ''}
              onChange={(e) => onPatch({ runStatus: e.target.value || undefined })}
              className={feld}
            >
              <option value="">{t('editor.dataSource.agentStatusAny')}</option>
              {STATUS.map((s) => (
                <option key={s} value={s}>
                  {t(`editor.dataSource.agentStatuses.${s}`)}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className={etikett}>{t('editor.dataSource.limit')}</span>
            <input
              data-testid="ds-agent-limit"
              type="number"
              min={1}
              max={200}
              value={ds.limit ?? ''}
              onChange={(e) => onPatch({ limit: zahl(e.target.value) })}
              placeholder="50"
              className={feld}
            />
          </label>
        </>
      )}
      <p className="text-[11px] text-content-muted">
        {t(laeufe ? 'editor.dataSource.agentRunsColumns' : 'editor.dataSource.agentMetricsColumns')}
      </p>
    </div>
  );
}
