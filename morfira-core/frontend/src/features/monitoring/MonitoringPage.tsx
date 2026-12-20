import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'

import { api, authHeaders, withBase } from '../../lib/api'
import { tk, useT } from '../../lib/i18n'
import type {
  AutonomyMetrics,
  Budget,
  BudgetScope,
  CostBreakdown,
  FeedbackSummary,
  LogEntry,
  RouteStat,
  RunDetail,
  RunInfo,
  TimeWindow,
  ToolStat,
} from '../../lib/types'
import { DataTable } from '../ui/DataTable'
import { Badge, Button, Card, Checkbox, ErrorText, Field, Input, Modal, Select, TabBar } from '../ui/primitives'
import { HBarChart } from './charts'
import { WindowSelect, downloadCsv, formatDuration, formatEuro } from './shared'

function RunDrilldown({ runId, onClose }: { runId: string; onClose: () => void }) {
  const { t } = useT()
  const run = useQuery({
    queryKey: ['run', runId],
    queryFn: () => api.get<RunDetail>(`/api/v1/admin/runs/${runId}`),
  })
  const d = run.data
  return (
    <Modal title={t('monitoring.run.details')} open onClose={onClose} wide>
      {d && (
        <div className="space-y-3 text-sm">
          <div className="flex flex-wrap gap-2">
            <Badge tone={d.status === 'ok' ? 'green' : 'red'}>{d.status}</Badge>
            <Badge>{d.trigger}</Badge>
            <Badge tone="indigo">{t('monitoring.tokensCount', { count: d.tokens_in + d.tokens_out })}</Badge>
            <Badge tone="slate">{d.duration_ms} ms</Badge>
          </div>
          <div>
            <span className="font-medium">{t('monitoring.run.agentPath')}:</span> {d.agent_path.join(' → ')}
          </div>
          <div>
            <span className="font-medium">{t('monitoring.run.question')}:</span>
            <pre className="mt-1 whitespace-pre-wrap rounded bg-slate-50 p-2 text-xs">
              {d.question}
            </pre>
          </div>
          <div>
            <span className="font-medium">{t('monitoring.run.answer')}:</span>
            <pre className="mt-1 whitespace-pre-wrap rounded bg-slate-50 p-2 text-xs">
              {d.answer ?? '—'}
            </pre>
          </div>
          {d.error && <p className="text-red-600">{d.error}</p>}
          <div>
            <span className="font-medium">{t('monitoring.run.toolCalls', { count: d.tools.length })}</span>
            {d.tools.length === 0 ? (
              <p className="mt-1 text-slate-400">{t('monitoring.run.noToolCalls')}</p>
            ) : (
              <div className="mt-1 space-y-1">
                {d.tools.map((call, i) => (
                  <div key={i} className="rounded border border-slate-200 p-2">
                    <div className="flex items-center gap-2">
                      <Badge tone={call.status === 'ok' ? 'green' : 'red'}>{call.status}</Badge>
                      <span className="font-mono text-xs font-medium">{call.tool_name}</span>
                      <span className="text-xs text-slate-400">{call.duration_ms} ms</span>
                    </div>
                    <pre className="mt-1 whitespace-pre-wrap break-all text-xs text-slate-600">
                      {JSON.stringify(call.args_redacted)}
                    </pre>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </Modal>
  )
}

function RunsTab() {
  const { t } = useT()
  const [agent, setAgent] = useState('')
  const [status, setStatus] = useState('')
  const [trigger, setTrigger] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const params = new URLSearchParams({ limit: '100' })
  if (agent) params.set('agent', agent)
  if (status) params.set('status', status)
  if (trigger) params.set('trigger', trigger)
  const runs = useQuery({
    queryKey: ['runs', agent, status, trigger],
    queryFn: () => api.get<RunInfo[]>(`/api/v1/admin/runs?${params.toString()}`),
    refetchInterval: 10000,
  })
  return (
    <Card
      title={t('monitoring.tab.runs')}
      actions={
        <Button variant="secondary" onClick={() => downloadCsv(`/api/v1/admin/runs.csv?${params}`, 'agent_runs.csv')}>
          {t('monitoring.csv')}
        </Button>
      }
    >
      <div className="mb-3 flex flex-wrap gap-2">
        <Input placeholder={t('monitoring.filterAgent')} value={agent} onChange={(e) => setAgent(e.target.value)} />
        <Select value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">{t('monitoring.statusAll')}</option>
          <option value="ok">ok</option>
          <option value="error">error</option>
        </Select>
        <Select value={trigger} onChange={(e) => setTrigger(e.target.value)}>
          <option value="">{t('monitoring.triggerAll')}</option>
          <option value="chat">chat</option>
          <option value="subagent">subagent</option>
          <option value="heartbeat">heartbeat</option>
        </Select>
      </div>
      <DataTable<RunInfo>
        data={runs.data ?? []}
        onRowClick={(r) => setSelected(r.id)}
        columns={[
          { header: t('monitoring.time'), cell: ({ row }) => row.original.created_at ?? '—' },
          { header: 'Agent', accessorKey: 'agent' },
          { header: 'Trigger', cell: ({ row }) => <Badge>{row.original.trigger}</Badge> },
          { header: t('monitoring.path'), cell: ({ row }) => row.original.agent_path.join(' → ') },
          {
            header: t('common.status'),
            cell: ({ row }) => (
              <Badge tone={row.original.status === 'ok' ? 'green' : 'red'}>
                {row.original.status}
              </Badge>
            ),
          },
          { header: 'Tokens', cell: ({ row }) => row.original.tokens_in + row.original.tokens_out },
          { header: t('monitoring.durationMs'), accessorKey: 'duration_ms' },
        ]}
      />
      {selected && <RunDrilldown runId={selected} onClose={() => setSelected(null)} />}
    </Card>
  )
}

function ToolsTab({ window }: { window: TimeWindow }) {
  const { t } = useT()
  const tools = useQuery({
    queryKey: ['tool-stats', window],
    queryFn: () => api.get<ToolStat[]>(`/api/v1/admin/tool-stats?window=${window}`),
    refetchInterval: 15000,
  })
  const data = tools.data ?? []
  return (
    <div className="space-y-4">
      <Card title={t('monitoring.tools.top')}>
        <HBarChart data={data.slice(0, 10).map((t) => ({ label: t.tool_name, value: t.calls }))} />
      </Card>
      <Card title={t('monitoring.tools.stats')}>
        <DataTable<ToolStat>
          data={data}
          columns={[
            { header: 'Tool', accessorKey: 'tool_name' },
            { header: t('monitoring.tools.calls'), accessorKey: 'calls' },
            {
              header: t('monitoring.errors'),
              cell: ({ row }) => (
                <Badge tone={row.original.errors > 0 ? 'red' : 'slate'}>
                  {row.original.errors} ({(row.original.error_rate * 100).toFixed(0)}%)
                </Badge>
              ),
            },
            { header: 'Ø ms', accessorKey: 'avg_ms' },
            { header: 'p95 ms', accessorKey: 'p95_ms' },
          ]}
        />
      </Card>
    </div>
  )
}

function CostTab({ window }: { window: TimeWindow }) {
  const { t, locale } = useT()
  const cost = useQuery({
    queryKey: ['cost', window],
    queryFn: () => api.get<CostBreakdown>(`/api/v1/admin/cost?window=${window}`),
    refetchInterval: 20000,
  })
  const c = cost.data
  return (
    <div className="space-y-4">
      <Card title={t('monitoring.cost.total')}>
        <div className="text-3xl font-bold text-slate-800">{formatEuro(c?.total_cost ?? 0, locale)}</div>
      </Card>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title={t('monitoring.cost.byModel')}>
          <DataTable<CostBreakdown['by_model'][number]>
            data={c?.by_model ?? []}
            columns={[
              { header: t('monitoring.cost.model'), accessorKey: 'model' },
              { header: 'Tokens in', accessorKey: 'tokens_in' },
              { header: 'Tokens out', accessorKey: 'tokens_out' },
              { header: t('monitoring.cost.cost'), cell: ({ row }) => formatEuro(row.original.cost, locale) },
            ]}
          />
        </Card>
        <Card title={t('monitoring.cost.byAgent')}>
          <DataTable<CostBreakdown['by_agent'][number]>
            data={c?.by_agent ?? []}
            columns={[
              { header: 'Agent', accessorKey: 'agent' },
              { header: 'Runs', accessorKey: 'runs' },
              { header: 'Tokens', cell: ({ row }) => row.original.tokens_in + row.original.tokens_out },
              { header: t('monitoring.cost.cost'), cell: ({ row }) => formatEuro(row.original.cost, locale) },
            ]}
          />
        </Card>
      </div>
    </div>
  )
}

function RoutesTab({ window }: { window: TimeWindow }) {
  const { t } = useT()
  const routes = useQuery({
    queryKey: ['routes', window],
    queryFn: () => api.get<RouteStat[]>(`/api/v1/admin/routes?window=${window}`),
    refetchInterval: 15000,
  })
  return (
    <Card title={t('monitoring.routes.title')}>
      <DataTable<RouteStat>
        data={routes.data ?? []}
        columns={[
          { header: t('monitoring.routes.method'), cell: ({ row }) => <Badge>{row.original.method}</Badge> },
          { header: 'Route', cell: ({ row }) => <span className="font-mono text-xs">{row.original.route}</span> },
          { header: 'Requests', accessorKey: 'count' },
          {
            header: t('monitoring.errors'),
            cell: ({ row }) => (
              <Badge tone={row.original.errors > 0 ? 'red' : 'slate'}>
                {(row.original.error_rate * 100).toFixed(0)}%
              </Badge>
            ),
          },
          { header: 'Ø ms', accessorKey: 'avg_ms' },
          { header: 'p95 ms', accessorKey: 'p95_ms' },
          { header: 'max ms', accessorKey: 'max_ms' },
        ]}
      />
    </Card>
  )
}

function AutonomyTab({ window }: { window: TimeWindow }) {
  const { t } = useT()
  const m = useQuery({
    queryKey: ['autonomy-metrics', window],
    queryFn: () => api.get<AutonomyMetrics>(`/api/v1/admin/autonomy?window=${window}`),
    refetchInterval: 15000,
  })
  const d = m.data
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label={t('monitoring.autonomy.approvals')} value={d?.approvals_total ?? 0} />
        <Stat label={t('monitoring.autonomy.avgDecision')} value={d ? formatDuration(d.avg_decision_seconds) : '—'} />
        <Stat label={t('monitoring.autonomy.avgExecution')} value={d ? formatDuration(d.avg_execution_seconds) : '—'} />
        <Stat label={t('monitoring.autonomy.tasksOpen')} value={d?.tasks_open ?? 0} />
        <Stat label={t('monitoring.autonomy.inProgress')} value={d?.tasks_in_progress ?? 0} />
        <Stat label={t('monitoring.autonomy.doneWindow')} value={d?.tasks_done_window ?? 0} />
        <Stat
          label={t('monitoring.autonomy.overdue')}
          value={d?.tasks_overdue ?? 0}
          tone={(d?.tasks_overdue ?? 0) > 0 ? 'text-red-600' : undefined}
        />
      </div>
      <Card title={t('monitoring.autonomy.approvalsByStatus')}>
        <HBarChart
          data={Object.entries(d?.approvals_by_status ?? {}).map(([label, value]) => ({ label, value }))}
          color="#f59e0b"
        />
      </Card>
    </div>
  )
}

function FeedbackTab({ window }: { window: TimeWindow }) {
  const { t } = useT()
  const fb = useQuery({
    queryKey: ['feedback', window],
    queryFn: () => api.get<FeedbackSummary>(`/api/v1/admin/feedback?window=${window}`),
    refetchInterval: 20000,
  })
  const d = fb.data
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label={t('monitoring.feedback.total')} value={d?.total ?? 0} />
        <Stat label={t('monitoring.feedback.positive')} value={d?.positive ?? 0} tone="text-green-600" />
        <Stat label={t('monitoring.feedback.negative')} value={d?.negative ?? 0} tone={(d?.negative ?? 0) > 0 ? 'text-red-600' : undefined} />
        <Stat label={t('monitoring.feedback.avgRating')} value={d?.avg_rating ?? 0} />
      </div>
      <Card title={t('monitoring.feedback.byCategory')}>
        <HBarChart
          data={Object.entries(d?.by_category ?? {}).map(([label, value]) => ({ label, value }))}
          color="#0ea5e9"
        />
      </Card>
      <Card title={t('monitoring.feedback.recent')}>
        <DataTable<FeedbackSummary['recent_comments'][number]>
          data={d?.recent_comments ?? []}
          columns={[
            { header: t('monitoring.time'), cell: ({ row }) => row.original.created_at ?? '—' },
            {
              header: t('monitoring.feedback.rating'),
              cell: ({ row }) => (
                <Badge tone={row.original.rating > 0 ? 'green' : 'red'}>{row.original.rating}</Badge>
              ),
            },
            { header: t('monitoring.feedback.category'), cell: ({ row }) => row.original.category ?? '—' },
            { header: t('monitoring.feedback.comment'), cell: ({ row }) => row.original.comment ?? '—' },
          ]}
        />
      </Card>
    </div>
  )
}

function LogsTab() {
  const { t } = useT()
  const [live, setLive] = useState(false)
  const [liveLogs, setLiveLogs] = useState<LogEntry[]>([])
  const polled = useQuery({
    queryKey: ['logs'],
    queryFn: () => api.get<LogEntry[]>('/api/v1/admin/logs'),
    refetchInterval: live ? false : 10000,
    enabled: !live,
  })

  useEffect(() => {
    if (!live) return
    // Fetch-based SSE so the admin key travels in a header (EventSource can't
    // set headers); parse `data:` frames off the byte stream.
    const controller = new AbortController()
    void (async () => {
      const response = await fetch(withBase('/api/v1/admin/live'), {
        headers: authHeaders(),
        signal: controller.signal,
      })
      const reader = response.body?.getReader()
      if (!reader) return
      const decoder = new TextDecoder()
      let buffer = ''
      try {
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          buffer += decoder.decode(value, { stream: true })
          const frames = buffer.split('\n\n')
          buffer = frames.pop() ?? ''
          for (const frame of frames) {
            const line = frame.split('\n').find((l) => l.startsWith('data: '))
            if (!line) continue
            const data = JSON.parse(line.slice(6)) as { logs: LogEntry[] }
            if (data.logs?.length) {
              setLiveLogs((prev) => [...prev, ...data.logs].slice(-500))
            }
          }
        }
      } catch {
        // aborted or stream closed — ignore
      }
    })()
    return () => controller.abort()
  }, [live])

  const data = live ? [...liveLogs].reverse() : [...(polled.data ?? [])].reverse()
  return (
    <Card
      title="Logs"
      actions={
        <div className="flex gap-2">
          <Button variant={live ? 'primary' : 'secondary'} onClick={() => setLive((v) => !v)}>
            {live ? 'Live ●' : 'Live'}
          </Button>
          <Button variant="secondary" onClick={() => downloadCsv('/api/v1/admin/logs.csv', 'logs.csv')}>
            {t('monitoring.csv')}
          </Button>
        </div>
      }
    >
      <DataTable<LogEntry>
        data={data}
        columns={[
          { header: t('monitoring.time'), accessorKey: 'ts' },
          {
            header: 'Level',
            cell: ({ row }) => (
              <Badge tone={row.original.level === 'WARNING' || row.original.level === 'ERROR' ? 'red' : 'slate'}>
                {row.original.level}
              </Badge>
            ),
          },
          { header: 'Logger', accessorKey: 'logger' },
          {
            header: t('monitoring.logs.message'),
            cell: ({ row }) => <span className="break-all font-mono text-xs">{row.original.message}</span>,
          },
        ]}
      />
    </Card>
  )
}

/**
 * The scopes a budget can be bound to — mirror of `budgets.SCOPES` in the backend.
 * As a table instead of `=== 'agent'` comparisons: the scattered comparisons showed every new
 * scope silently as "Global", because they only knew two cases.
 * `refLabel` set means: the scope needs a reference (which agent, which access).
 */
const BUDGET_SCOPES: Record<BudgetScope, { label: string; refLabel?: string }> = {
  global: { label: tk('monitoring.budgets.global') },
  agent: { label: 'Agent', refLabel: tk('monitoring.budgets.agentName') },
  mcp_client: { label: tk('monitoring.budgets.mcpAccess'), refLabel: tk('monitoring.budgets.accessName') },
}

const scopeOf = (scope: BudgetScope) => BUDGET_SCOPES[scope] ?? { label: scope }

interface BudgetForm {
  id: string | null
  scope_type: BudgetScope
  scope_ref: string
  limit_cost: string
  limit_tokens: string
  warn_pct: string
  enforce: boolean
}

const EMPTY_BUDGET: BudgetForm = {
  id: null,
  scope_type: 'global',
  scope_ref: '',
  limit_cost: '',
  limit_tokens: '',
  warn_pct: '80',
  enforce: false,
}

function UsageBar({ ratio, state }: { ratio: number; state?: string }) {
  const color = state === 'exhausted' ? 'bg-red-500' : state === 'warning' ? 'bg-amber-500' : 'bg-green-500'
  return (
    <div className="h-2 w-28 overflow-hidden rounded bg-slate-100">
      <div className={`h-full ${color}`} style={{ width: `${Math.min(100, ratio * 100)}%` }} />
    </div>
  )
}

function BudgetsTab() {
  const { t } = useT()
  const queryClient = useQueryClient()
  const budgets = useQuery({
    queryKey: ['budgets'],
    queryFn: () => api.get<Budget[]>('/api/v1/admin/budgets'),
    refetchInterval: 15000,
  })
  const [form, setForm] = useState<BudgetForm | null>(null)
  const invalidate = () => void queryClient.invalidateQueries({ queryKey: ['budgets'] })

  const save = useMutation({
    mutationFn: () => {
      if (!form) return Promise.resolve(undefined)
      const body = {
        scope_type: form.scope_type,
        scope_ref: scopeOf(form.scope_type).refLabel ? form.scope_ref : null,
        limit_cost: form.limit_cost ? Number(form.limit_cost) : null,
        limit_tokens: form.limit_tokens ? Number(form.limit_tokens) : null,
        warn_pct: Number(form.warn_pct),
        enforce: form.enforce,
      }
      return form.id
        ? api.put(`/api/v1/admin/budgets/${form.id}`, body)
        : api.post('/api/v1/admin/budgets', body)
    },
    onSuccess: () => {
      invalidate()
      setForm(null)
    },
  })
  const remove = useMutation({
    mutationFn: (id: string) => api.del(`/api/v1/admin/budgets/${id}`),
    onSuccess: invalidate,
  })

  return (
    <Card
      title={t('monitoring.budgets.title')}
      actions={<Button onClick={() => setForm({ ...EMPTY_BUDGET })}>{t('monitoring.budgets.new')}</Button>}
    >
      <DataTable<Budget>
        data={budgets.data ?? []}
        columns={[
          {
            header: t('monitoring.budgets.scope'),
            cell: ({ row }) => {
              const scope = scopeOf(row.original.scope_type)
              return scope.refLabel ? `${t(scope.label)}: ${row.original.scope_ref}` : t(scope.label)
            },
          },
          {
            header: 'Limit',
            cell: ({ row }) =>
              [
                row.original.limit_cost != null ? `${row.original.limit_cost} €` : null,
                row.original.limit_tokens != null ? `${row.original.limit_tokens} Tok` : null,
              ]
                .filter(Boolean)
                .join(' · '),
          },
          {
            header: t('monitoring.budgets.usage'),
            cell: ({ row }) => (
              <div className="flex items-center gap-2">
                <UsageBar ratio={row.original.ratio ?? 0} state={row.original.state} />
                <span className="text-xs text-slate-500">
                  {Math.round((row.original.ratio ?? 0) * 100)}%
                </span>
              </div>
            ),
          },
          {
            header: t('common.status'),
            cell: ({ row }) => {
              const state = row.original.state ?? 'ok'
              const tone = state === 'exhausted' ? 'red' : state === 'warning' ? 'amber' : 'green'
              return <Badge tone={tone}>{state}</Badge>
            },
          },
          {
            header: t('monitoring.budgets.mode'),
            cell: ({ row }) => (
              <Badge tone={row.original.enforce ? 'indigo' : 'slate'}>
                {row.original.enforce ? t('monitoring.budgets.blocking') : t('monitoring.budgets.alarmOnly')}
              </Badge>
            ),
          },
          {
            header: '',
            id: 'actions',
            cell: ({ row }) => (
              <div className="flex gap-1">
                <Button
                  variant="ghost"
                  onClick={() =>
                    setForm({
                      id: row.original.id,
                      scope_type: row.original.scope_type,
                      scope_ref: row.original.scope_ref ?? '',
                      limit_cost: row.original.limit_cost?.toString() ?? '',
                      limit_tokens: row.original.limit_tokens?.toString() ?? '',
                      warn_pct: row.original.warn_pct.toString(),
                      enforce: row.original.enforce,
                    })
                  }
                >
                  {t('common.edit')}
                </Button>
                <Button variant="ghost" onClick={() => remove.mutate(row.original.id)}>
                  {t('common.delete')}
                </Button>
              </div>
            ),
          },
        ]}
      />
      <Modal
        title={form?.id ? t('monitoring.budgets.edit') : t('monitoring.budgets.new')}
        open={form !== null}
        onClose={() => setForm(null)}
      >
        {form && (
          <div className="space-y-3">
            <Field label={t('monitoring.budgets.scope')}>
              <Select
                value={form.scope_type}
                disabled={form.id !== null}
                onChange={(e) => setForm({ ...form, scope_type: e.target.value as BudgetScope })}
              >
                {Object.entries(BUDGET_SCOPES).map(([value, scope]) => (
                  <option key={value} value={value}>
                    {t(scope.label)}
                  </option>
                ))}
              </Select>
            </Field>
            {scopeOf(form.scope_type).refLabel && (
              <Field label={t(scopeOf(form.scope_type).refLabel ?? '')}>
                <Input
                  value={form.scope_ref}
                  onChange={(e) => setForm({ ...form, scope_ref: e.target.value })}
                />
              </Field>
            )}
            <Field label={t('monitoring.budgets.costLimit')}>
              <Input
                type="number"
                value={form.limit_cost}
                onChange={(e) => setForm({ ...form, limit_cost: e.target.value })}
              />
            </Field>
            <Field label={t('monitoring.budgets.tokenLimit')}>
              <Input
                type="number"
                value={form.limit_tokens}
                onChange={(e) => setForm({ ...form, limit_tokens: e.target.value })}
              />
            </Field>
            <Field label={t('monitoring.budgets.warnPct')}>
              <Input
                type="number"
                value={form.warn_pct}
                onChange={(e) => setForm({ ...form, warn_pct: e.target.value })}
              />
            </Field>
            <Checkbox
              label={t('monitoring.budgets.enforce')}
              checked={form.enforce}
              onChange={(checked) => setForm({ ...form, enforce: checked })}
            />
            <ErrorText error={save.error} />
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setForm(null)}>
                {t('common.cancel')}
              </Button>
              <Button onClick={() => save.mutate()}>{t('common.save')}</Button>
            </div>
          </div>
        )}
      </Modal>
    </Card>
  )
}

function Stat({ label, value, tone }: { label: string; value: string | number; tone?: string }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
      <div className="text-xs font-medium uppercase text-slate-500">{label}</div>
      <div className={`mt-1 text-2xl font-bold ${tone ?? 'text-slate-800'}`}>{value}</div>
    </div>
  )
}

const TABS = ['runs', 'tools', 'cost', 'budgets', 'routes', 'autonomy', 'feedback', 'logs']

export default function MonitoringPage() {
  const { t } = useT()
  const [tab, setTab] = useState('runs')
  const [window, setWindow] = useState<TimeWindow>('24h')
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold">Monitoring</h1>
        {tab !== 'logs' && tab !== 'budgets' && <WindowSelect value={window} onChange={setWindow} />}
      </div>
      <TabBar
        tabs={TABS}
        labels={{
          runs: t('monitoring.tab.runs'),
          tools: 'Tools',
          cost: t('monitoring.tab.cost'),
          budgets: 'Budgets',
          routes: t('monitoring.tab.routes'),
          autonomy: t('monitoring.tab.autonomy'),
          feedback: 'Feedback',
          logs: 'Logs',
        }}
        active={tab}
        onChange={setTab}
      />
      {tab === 'runs' && <RunsTab />}
      {tab === 'tools' && <ToolsTab window={window} />}
      {tab === 'cost' && <CostTab window={window} />}
      {tab === 'budgets' && <BudgetsTab />}
      {tab === 'routes' && <RoutesTab window={window} />}
      {tab === 'autonomy' && <AutonomyTab window={window} />}
      {tab === 'feedback' && <FeedbackTab window={window} />}
      {tab === 'logs' && <LogsTab />}
    </div>
  )
}
