import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'

import { api } from '../../lib/api'
import { useT } from '../../lib/i18n'
import type {
  EvalCase,
  EvalDataset,
  EvalRun,
  EvalRunDetail,
  OptimizeResult,
  Setup,
} from '../../lib/types'
import { DataTable } from '../ui/DataTable'
import {
  Badge,
  Button,
  Card,
  ErrorText,
  Field,
  Input,
  Modal,
  Select,
  TabBar,
  TextArea,
} from '../ui/primitives'

const EVALUATORS = ['contains', 'llm_judge', 'tool_used', 'agent_reached']

function pct(score: number | null): string {
  return score == null ? '—' : `${(score * 100).toFixed(0)}%`
}

function DatasetsTab() {
  const { t } = useT()
  const queryClient = useQueryClient()
  const datasets = useQuery({
    queryKey: ['eval-datasets'],
    queryFn: () => api.get<EvalDataset[]>('/api/v1/admin/eval/datasets'),
  })
  const [datasetForm, setDatasetForm] = useState<{ name: string; description: string } | null>(null)
  const [selected, setSelected] = useState<EvalDataset | null>(null)
  const [caseForm, setCaseForm] = useState<{ input: string; expected: string } | null>(null)
  const cases = useQuery({
    queryKey: ['eval-cases', selected?.id],
    queryFn: () => api.get<EvalCase[]>(`/api/v1/admin/eval/datasets/${selected?.id}/cases`),
    enabled: selected !== null,
  })
  const saveDataset = useMutation({
    mutationFn: () =>
      api.post('/api/v1/admin/eval/datasets', {
        name: datasetForm?.name,
        description: datasetForm?.description ?? '',
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['eval-datasets'] })
      setDatasetForm(null)
    },
  })
  const saveCase = useMutation({
    mutationFn: () =>
      api.post(`/api/v1/admin/eval/datasets/${selected?.id}/cases`, {
        input: caseForm?.input,
        expected: caseForm?.expected?.trim() ? caseForm.expected : null,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['eval-cases', selected?.id] })
      setCaseForm(null)
    },
  })

  return (
    <div className="grid grid-cols-2 gap-4">
      <Card
        title={t('eval.tab.datasets')}
        actions={
          <Button onClick={() => setDatasetForm({ name: '', description: '' })}>{t('eval.newDataset')}</Button>
        }
      >
        <DataTable<EvalDataset>
          data={datasets.data ?? []}
          onRowClick={(row) => setSelected(row)}
          emptyText={t('eval.noDatasets')}
          columns={[
            { header: t('common.name'), accessorKey: 'name' },
            { header: t('common.description'), accessorKey: 'description' },
          ]}
        />
      </Card>
      <Card title={selected ? t('eval.casesFor', { name: selected.name }) : t('eval.cases')}>
        {selected ? (
          <>
            <div className="mb-2">
              <Button
                variant="secondary"
                onClick={() => setCaseForm({ input: '', expected: '' })}
              >
                {t('eval.newCase')}
              </Button>
            </div>
            <DataTable<EvalCase>
              data={cases.data ?? []}
              emptyText={t('eval.noCases')}
              columns={[
                { header: t('common.input'), accessorKey: 'input' },
                { header: t('eval.expected'), cell: ({ row }) => row.original.expected ?? '—' },
              ]}
            />
          </>
        ) : (
          <p className="text-sm text-slate-400">{t('eval.pickDataset')}</p>
        )}
      </Card>

      <Modal
        title={t('eval.newDataset')}
        open={datasetForm !== null}
        onClose={() => setDatasetForm(null)}
      >
        {datasetForm && (
          <div className="space-y-3">
            <Field label={t('common.name')}>
              <Input
                value={datasetForm.name}
                onChange={(event) => setDatasetForm({ ...datasetForm, name: event.target.value })}
              />
            </Field>
            <Field label={t('eval.descOptional')}>
              <Input
                value={datasetForm.description}
                onChange={(event) =>
                  setDatasetForm({ ...datasetForm, description: event.target.value })
                }
              />
            </Field>
            <Button onClick={() => saveDataset.mutate()} disabled={saveDataset.isPending}>
              {t('common.create')}
            </Button>
            <ErrorText error={saveDataset.error} />
          </div>
        )}
      </Modal>

      <Modal title={t('eval.newCase')} open={caseForm !== null} onClose={() => setCaseForm(null)}>
        {caseForm && (
          <div className="space-y-3">
            <Field label={t('eval.inputField')}>
              <TextArea
                rows={3}
                value={caseForm.input}
                onChange={(event) => setCaseForm({ ...caseForm, input: event.target.value })}
              />
            </Field>
            <Field label={t('eval.expectedField')}>
              <TextArea
                rows={2}
                value={caseForm.expected}
                onChange={(event) => setCaseForm({ ...caseForm, expected: event.target.value })}
              />
            </Field>
            <Button onClick={() => saveCase.mutate()} disabled={saveCase.isPending}>
              {t('common.create')}
            </Button>
            <ErrorText error={saveCase.error} />
          </div>
        )}
      </Modal>
    </div>
  )
}

function RunsTab() {
  const { t } = useT()
  const queryClient = useQueryClient()
  const runs = useQuery({
    queryKey: ['eval-runs'],
    queryFn: () => api.get<EvalRun[]>('/api/v1/admin/eval/runs'),
  })
  const datasets = useQuery({
    queryKey: ['eval-datasets'],
    queryFn: () => api.get<EvalDataset[]>('/api/v1/admin/eval/datasets'),
  })
  const setups = useQuery({
    queryKey: ['setups'],
    queryFn: () => api.get<Setup[]>('/api/v1/admin/setups'),
  })
  const [runForm, setRunForm] = useState<{
    dataset: string
    setup: string
    evaluator: string
  } | null>(null)
  const [detailFor, setDetailFor] = useState<string | null>(null)
  const detail = useQuery({
    queryKey: ['eval-run', detailFor],
    queryFn: () => api.get<EvalRunDetail>(`/api/v1/admin/eval/runs/${detailFor}`),
    enabled: detailFor !== null,
  })
  const startRun = useMutation({
    mutationFn: () =>
      api.post('/api/v1/admin/eval/runs', {
        dataset: runForm?.dataset,
        setup: runForm?.setup,
        evaluator: runForm?.evaluator,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['eval-runs'] })
      setRunForm(null)
    },
  })

  return (
    <Card
      title={t('eval.tab.runs')}
      actions={
        <Button
          onClick={() =>
            setRunForm({
              dataset: datasets.data?.[0]?.name ?? '',
              setup: setups.data?.[0]?.slug ?? '',
              evaluator: 'contains',
            })
          }
          disabled={!datasets.data?.length || !setups.data?.length}
        >
          {t('eval.newRun')}
        </Button>
      }
    >
      <DataTable<EvalRun>
        data={runs.data ?? []}
        onRowClick={(row) => setDetailFor(row.id)}
        emptyText={t('eval.noRuns')}
        columns={[
          { header: t('eval.setup'), accessorKey: 'setup_slug' },
          { header: t('eval.evaluator'), cell: ({ row }) => <Badge tone="indigo">{row.original.evaluator}</Badge> },
          {
            header: t('common.status'),
            cell: ({ row }) => (
              <Badge tone={row.original.status === 'done' ? 'green' : row.original.status === 'failed' ? 'red' : 'slate'}>
                {row.original.status}
              </Badge>
            ),
          },
          { header: t('common.score'), cell: ({ row }) => pct(row.original.score) },
          {
            header: t('eval.passedCol'),
            id: 'passed',
            cell: ({ row }) => `${row.original.passed_count}/${row.original.total}`,
          },
          { header: t('eval.timeCol'), cell: ({ row }) => row.original.created_at ?? '—' },
        ]}
      />

      <Modal title={t('eval.newRun')} open={runForm !== null} onClose={() => setRunForm(null)}>
        {runForm && (
          <div className="space-y-3">
            <Field label={t('eval.dataset')}>
              <Select
                value={runForm.dataset}
                onChange={(event) => setRunForm({ ...runForm, dataset: event.target.value })}
              >
                {(datasets.data ?? []).map((dataset) => (
                  <option key={dataset.id} value={dataset.name}>
                    {dataset.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('eval.setup')}>
              <Select
                value={runForm.setup}
                onChange={(event) => setRunForm({ ...runForm, setup: event.target.value })}
              >
                {(setups.data ?? []).map((setup) => (
                  <option key={setup.id} value={setup.slug}>
                    {setup.slug}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('eval.evaluator')}>
              <Select
                value={runForm.evaluator}
                onChange={(event) => setRunForm({ ...runForm, evaluator: event.target.value })}
              >
                {EVALUATORS.map((evaluator) => (
                  <option key={evaluator} value={evaluator}>
                    {evaluator}
                  </option>
                ))}
              </Select>
            </Field>
            <Button onClick={() => startRun.mutate()} disabled={startRun.isPending}>
              {startRun.isPending ? t('eval.runRunning') : t('eval.startRun')}
            </Button>
            <ErrorText error={startRun.error} />
          </div>
        )}
      </Modal>

      <Modal
        title={t('eval.runResult')}
        open={detailFor !== null}
        onClose={() => setDetailFor(null)}
        wide
      >
        {detail.data && (
          <div className="space-y-2">
            <p className="text-sm text-slate-500">
              {detail.data.setup_slug} · {detail.data.evaluator} · {t('common.score')} {pct(detail.data.score)} ·{' '}
              {t('eval.passedOf', { passed: detail.data.passed_count, total: detail.data.total })}
            </p>
            <DataTable<EvalRunDetail['results'][number]>
              data={detail.data.results}
              emptyText={t('eval.noCasesShort')}
              columns={[
                {
                  header: 'OK',
                  id: 'passed',
                  cell: ({ row }) =>
                    row.original.passed ? <Badge tone="green">✓</Badge> : <Badge tone="red">✗</Badge>,
                },
                { header: t('common.input'), cell: ({ row }) => row.original.input.slice(0, 80) },
                { header: t('common.output'), cell: ({ row }) => row.original.output.slice(0, 80) },
                { header: t('common.score'), cell: ({ row }) => pct(row.original.score) },
                {
                  header: t('eval.rationale'),
                  cell: ({ row }) => (
                    <span className="text-xs text-slate-500">{row.original.rationale ?? '—'}</span>
                  ),
                },
              ]}
            />
          </div>
        )}
      </Modal>
    </Card>
  )
}

function OptimizeTab() {
  const { t } = useT()
  const datasets = useQuery({
    queryKey: ['eval-datasets'],
    queryFn: () => api.get<EvalDataset[]>('/api/v1/admin/eval/datasets'),
  })
  const setups = useQuery({
    queryKey: ['setups'],
    queryFn: () => api.get<Setup[]>('/api/v1/admin/setups'),
  })
  const [form, setForm] = useState({
    setup: '',
    dataset: '',
    evaluator: 'contains',
    num_candidates: '3',
  })
  const optimize = useMutation({
    mutationFn: () =>
      api.post<OptimizeResult>('/api/v1/admin/eval/optimize-instructions', {
        setup: form.setup,
        dataset: form.dataset,
        evaluator: form.evaluator,
        num_candidates: Number(form.num_candidates),
      }),
  })

  return (
    <Card title={t('eval.optimize.title')}>
      <div className="mb-3 grid grid-cols-2 gap-3">
        <Field label={t('eval.optimize.setup')}>
          <Select value={form.setup} onChange={(event) => setForm({ ...form, setup: event.target.value })}>
            <option value="">{t('common.choose')}</option>
            {(setups.data ?? [])
              .filter((setup) => setup.mode === 'agent')
              .map((setup) => (
                <option key={setup.id} value={setup.slug}>
                  {setup.slug}
                </option>
              ))}
          </Select>
        </Field>
        <Field label={t('eval.dataset')}>
          <Select
            value={form.dataset}
            onChange={(event) => setForm({ ...form, dataset: event.target.value })}
          >
            <option value="">{t('common.choose')}</option>
            {(datasets.data ?? []).map((dataset) => (
              <option key={dataset.id} value={dataset.name}>
                {dataset.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('eval.evaluator')}>
          <Select
            value={form.evaluator}
            onChange={(event) => setForm({ ...form, evaluator: event.target.value })}
          >
            {EVALUATORS.map((evaluator) => (
              <option key={evaluator} value={evaluator}>
                {evaluator}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('eval.optimize.count')}>
          <Input
            type="number"
            value={form.num_candidates}
            onChange={(event) => setForm({ ...form, num_candidates: event.target.value })}
          />
        </Field>
      </div>
      <Button
        onClick={() => optimize.mutate()}
        disabled={optimize.isPending || !form.setup || !form.dataset}
      >
        {optimize.isPending ? t('eval.optimize.running') : t('eval.optimize.run')}
      </Button>
      <ErrorText error={optimize.error} />
      {optimize.data && (
        <div className="mt-4 space-y-2">
          <p className="text-sm text-slate-500">
            {t('eval.optimize.agent')} <span className="font-medium">{optimize.data.agent}</span> —{' '}
            {t('eval.optimize.byScore')}
          </p>
          {optimize.data.ranked.map((candidate, index) => (
            <div key={index} className="rounded-md border border-slate-200 p-2">
              <div className="mb-1 flex items-center gap-2">
                <Badge tone={candidate.label === optimize.data?.best.label ? 'green' : 'slate'}>
                  {candidate.label}
                </Badge>
                <span className="text-sm font-medium">{pct(candidate.score)}</span>
              </div>
              <pre className="overflow-x-auto whitespace-pre-wrap text-xs text-slate-600">
                {candidate.instruction || t('eval.optimize.empty')}
              </pre>
            </div>
          ))}
        </div>
      )}
    </Card>
  )
}

export default function EvalPage() {
  const { t } = useT()
  const [tab, setTab] = useState('datasets')
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold">{t('eval.title')}</h1>
      <TabBar tabs={['datasets', 'runs', 'optimize']}
        labels={{
          datasets: t('eval.tab.datasets'),
          runs: t('eval.tab.runs'),
          optimize: t('eval.tab.optimize'),
        }} active={tab} onChange={setTab} />
      {tab === 'datasets' && <DatasetsTab />}
      {tab === 'runs' && <RunsTab />}
      {tab === 'optimize' && <OptimizeTab />}
    </div>
  )
}
