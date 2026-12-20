import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'

import { api } from '../../lib/api'
import { useT } from '../../lib/i18n'
import type { Span, TraceRow } from '../../lib/types'
import { DataTable } from '../ui/DataTable'
import { Badge, Card, Modal } from '../ui/primitives'

// Spans arrive flat (parent_id references); derive each span's depth for indented rendering.
function spanDepths(spans: Span[]): Map<string, number> {
  const byId = new Map(spans.map((span) => [span.id, span]))
  const cache = new Map<string, number>()
  const depthOf = (span: Span, seen: Set<string>): number => {
    const cached = cache.get(span.id)
    if (cached !== undefined) return cached
    if (!span.parent_id || seen.has(span.id)) return 0
    const parent = byId.get(span.parent_id)
    const depth = parent ? depthOf(parent, new Set(seen).add(span.id)) + 1 : 0
    cache.set(span.id, depth)
    return depth
  }
  for (const span of spans) cache.set(span.id, depthOf(span, new Set()))
  return cache
}

const KIND_TONE: Record<string, string> = {
  request: 'indigo',
  llm: 'green',
  retrieval: 'amber',
  tool: 'slate',
  internal: 'slate',
}

export default function TracesPage() {
  const { t } = useT()
  const traces = useQuery({
    queryKey: ['traces'],
    queryFn: () => api.get<TraceRow[]>('/api/v1/admin/traces?limit=100'),
  })
  const [selected, setSelected] = useState<TraceRow | null>(null)
  const spans = useQuery({
    queryKey: ['trace', selected?.trace_id],
    queryFn: () => api.get<Span[]>(`/api/v1/admin/traces/${selected?.trace_id}`),
    enabled: selected !== null,
  })
  const depths = spanDepths(spans.data ?? [])

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold">{t('traces.title')}</h1>
      <p className="text-sm text-slate-500">
        {t('traces.intro')} <code>tracing_enabled</code>).
      </p>
      <Card>
        <DataTable<TraceRow>
          data={traces.data ?? []}
          emptyText={t('traces.empty')}
          onRowClick={(row) => setSelected(row)}
          columns={[
            {
              header: t('traces.col.trace'),
              cell: ({ row }) => row.original.name ?? row.original.trace_id.slice(0, 8),
            },
            { header: t('traces.col.spans'), accessorKey: 'spans' },
            { header: t('traces.col.durationMs'), accessorKey: 'total_ms' },
            { header: t('traces.col.end'), cell: ({ row }) => row.original.ended_at ?? '—' },
          ]}
        />
      </Card>

      <Modal
        title={t('traces.modalTitle', { name: selected?.name ?? selected?.trace_id.slice(0, 8) ?? '' })}
        open={selected !== null}
        onClose={() => setSelected(null)}
        wide
      >
        <div className="space-y-1">
          {(spans.data ?? []).map((span) => (
            <div
              key={span.id}
              className="border-b border-slate-100 py-1"
              style={{ paddingLeft: `${(depths.get(span.id) ?? 0) * 1.25}rem` }}
            >
              <div className="flex items-center gap-2">
                <Badge tone={KIND_TONE[span.kind] ?? 'slate'}>{span.kind}</Badge>
                <span className="font-medium">{span.name}</span>
                {span.status !== 'ok' && <Badge tone="red">{span.status}</Badge>}
                <span className="ml-auto text-xs text-slate-400">{span.duration_ms} ms</span>
              </div>
              {Object.keys(span.attributes).length > 0 && (
                <pre className="mt-1 overflow-x-auto text-xs text-slate-500">
                  {JSON.stringify(span.attributes, null, 2)}
                </pre>
              )}
            </div>
          ))}
          {spans.data?.length === 0 && <p className="text-sm text-slate-400">{t('traces.noSpans')}</p>}
        </div>
      </Modal>
    </div>
  )
}
