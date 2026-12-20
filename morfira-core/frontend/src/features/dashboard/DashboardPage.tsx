import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'

import { api } from '../../lib/api'
import { useT } from '../../lib/i18n'
import type { Health, RunInfo, Stats, TimeWindow, Timeseries } from '../../lib/types'
import { TimeAreaChart } from '../monitoring/charts'
import { WindowSelect, formatEuro } from '../monitoring/shared'
import { DataTable } from '../ui/DataTable'
import { Badge, Card } from '../ui/primitives'

function StatCard({ label, value, tone }: { label: string; value: string | number; tone?: string }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
      <div className="text-xs font-medium uppercase text-slate-500">{label}</div>
      <div className={`mt-1 text-2xl font-bold ${tone ?? 'text-slate-800'}`}>{value}</div>
    </div>
  )
}

function HealthBanner() {
  const { t, locale } = useT()
  const health = useQuery({
    queryKey: ['health'],
    queryFn: () => api.get<Health>('/api/v1/admin/health'),
    refetchInterval: 10000,
  })
  const h = health.data
  if (!h) return null
  const tone = h.status === 'ok' ? 'green' : h.status === 'degraded' ? 'amber' : 'red'
  const label =
    h.status === 'ok' ? t('dashboard.health.ok') : h.status === 'degraded' ? t('dashboard.health.degraded') : t('dashboard.health.down')
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 bg-white p-3 text-sm shadow-sm">
      <Badge tone={tone}>{label}</Badge>
      <span className="text-slate-500">
        {t('dashboard.errorRate')}: <strong>{(h.error_rate_1h * 100).toFixed(1)}%</strong>
      </span>
      <span className="text-slate-500">
        {t('dashboard.requests1h')}: <strong>{h.requests_1h}</strong>
      </span>
      <span className="text-slate-500">
        {t('dashboard.activeHeartbeats')}: <strong>{h.active_heartbeats}</strong>
      </span>
      {h.last_heartbeat_at && (
        <span className="text-slate-500">
          {t('dashboard.lastHeartbeat')}: <strong>{new Date(h.last_heartbeat_at).toLocaleString(locale)}</strong>
        </span>
      )}
    </div>
  )
}

export default function DashboardPage() {
  const { t, locale } = useT()
  const [window, setWindow] = useState<TimeWindow>('24h')
  const stats = useQuery({
    queryKey: ['stats'],
    queryFn: () => api.get<Stats>('/api/v1/admin/stats'),
    refetchInterval: 10000,
  })
  const series = useQuery({
    queryKey: ['timeseries', window],
    queryFn: () => api.get<Timeseries>(`/api/v1/admin/timeseries?window=${window}`),
    refetchInterval: 15000,
  })
  const runs = useQuery({
    queryKey: ['runs', 'recent'],
    queryFn: () => api.get<RunInfo[]>('/api/v1/admin/runs?limit=10'),
    refetchInterval: 10000,
  })
  const s = stats.data
  const points = series.data?.series ?? []
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold">{t('dashboard.title')}</h1>
        <WindowSelect value={window} onChange={setWindow} />
      </div>
      <HealthBanner />
      {s && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-6">
          <StatCard label={t('dashboard.stat.requests24h')} value={s.requests_24h} />
          <StatCard label={t('dashboard.stat.cost24h')} value={formatEuro(s.cost_24h, locale)} />
          <StatCard label={t('dashboard.stat.tokensIn24h')} value={s.tokens_in_24h} />
          <StatCard label={t('dashboard.stat.tokensOut24h')} value={s.tokens_out_24h} />
          <StatCard label={t('dashboard.stat.agentRuns24h')} value={s.agent_runs_24h} />
          <StatCard
            label={t('dashboard.stat.failed24h')}
            value={s.failed_runs_24h}
            tone={s.failed_runs_24h > 0 ? 'text-red-600' : undefined}
          />
          <StatCard label={t('dashboard.stat.toolCalls24h')} value={s.tool_calls_24h} />
          <StatCard
            label={t('dashboard.stat.toolErrors24h')}
            value={s.failed_tool_calls_24h}
            tone={s.failed_tool_calls_24h > 0 ? 'text-red-600' : undefined}
          />
          <StatCard
            label={t('dashboard.stat.pendingApprovals')}
            value={s.pending_approvals}
            tone={s.pending_approvals > 0 ? 'text-amber-600' : undefined}
          />
          <StatCard label={t('dashboard.stat.setups')} value={s.setups} />
          <StatCard label={t('dashboard.stat.agents')} value={s.agents} />
          <StatCard label={t('dashboard.stat.documents')} value={s.documents} />
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title={t('dashboard.card.requestsErrors')}>
          <TimeAreaChart
            data={points}
            window={window}
            series={[
              { key: 'requests', label: t('dashboard.series.requests'), color: '#6366f1' },
              { key: 'errors', label: t('dashboard.series.errors'), color: '#ef4444' },
            ]}
          />
        </Card>
        <Card title={t('dashboard.card.tokensCost')}>
          <TimeAreaChart
            data={points}
            window={window}
            series={[
              { key: 'tokens_in', label: t('dashboard.series.tokensIn'), color: '#0ea5e9' },
              { key: 'tokens_out', label: t('dashboard.series.tokensOut'), color: '#22c55e' },
            ]}
          />
        </Card>
      </div>
      <Card title={t('dashboard.card.recentRuns')}>
        <DataTable<RunInfo>
          data={runs.data ?? []}
          columns={[
            { header: t('dashboard.col.agent'), accessorKey: 'agent' },
            { header: t('dashboard.col.trigger'), accessorKey: 'trigger' },
            { header: t('dashboard.col.path'), cell: ({ row }) => row.original.agent_path.join(' → ') },
            {
              header: t('dashboard.col.status'),
              cell: ({ row }) => (
                <Badge tone={row.original.status === 'ok' ? 'green' : 'red'}>
                  {row.original.status}
                </Badge>
              ),
            },
            {
              header: t('dashboard.col.tokens'),
              cell: ({ row }) => row.original.tokens_in + row.original.tokens_out,
            },
            { header: t('dashboard.col.durationMs'), accessorKey: 'duration_ms' },
          ]}
        />
      </Card>
    </div>
  )
}
