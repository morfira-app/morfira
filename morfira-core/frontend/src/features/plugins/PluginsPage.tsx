import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'

import { api } from '../../lib/api'
import { useT } from '../../lib/i18n'
import type { PluginInfo, SecurityFinding } from '../../lib/types'
import { DataTable } from '../ui/DataTable'
import { JsonField, parseJson } from '../ui/JsonField'
import { Badge, Button, Card, ErrorText, Field, Input, Modal, Select } from '../ui/primitives'

// Known plugin contract types (backend CONTRACTS). A new contract type needs an ADR,
// so keeping this list explicit gives operators a guided choice.
const CONTRACT_TYPES = [
  'tool',
  'parser',
  'llm_provider',
  'embedder',
  'data_source',
  'mcp_connector',
  'notifier',
  'event_handler',
  'auth_provider',
]

const EMPTY = {
  name: '',
  version: '0.1.0',
  type: 'tool',
  module_path: '',
  entrypoint: '',
  config: '{}',
}

export default function PluginsPage() {
  const { t } = useT()
  const queryClient = useQueryClient()
  const plugins = useQuery({
    queryKey: ['plugins'],
    queryFn: () => api.get<PluginInfo[]>('/api/v1/admin/plugins'),
  })
  const [editing, setEditing] = useState<typeof EMPTY | null>(null)
  const [editId, setEditId] = useState<string | null>(null)
  const [findings, setFindings] = useState<{ name: string; items: SecurityFinding[] } | null>(null)

  const invalidate = () => void queryClient.invalidateQueries({ queryKey: ['plugins'] })
  const toggle = useMutation({
    mutationFn: (plugin: PluginInfo) =>
      api.put(`/api/v1/admin/plugins/${plugin.id}`, { active: !plugin.active }),
    onSuccess: invalidate,
  })
  const reload = useMutation({
    mutationFn: () => api.post('/api/v1/admin/plugins/reload'),
    onSuccess: invalidate,
  })
  const save = useMutation({
    mutationFn: async () => {
      if (!editing) return
      const body = {
        version: editing.version,
        type: editing.type,
        module_path: editing.module_path,
        entrypoint: editing.entrypoint,
        config: parseJson(editing.config, {}),
      }
      if (editId) await api.put(`/api/v1/admin/plugins/${editId}`, body)
      else await api.post('/api/v1/admin/plugins', { name: editing.name, ...body })
    },
    onSuccess: () => {
      invalidate()
      setEditing(null)
      setEditId(null)
    },
  })
  const scan = useMutation({
    mutationFn: (id: string) => api.post(`/api/v1/admin/plugins/${id}/scan`),
    onSuccess: invalidate,
  })
  const remove = useMutation({
    mutationFn: (id: string) => api.del(`/api/v1/admin/plugins/${id}`),
    onSuccess: invalidate,
  })

  const set = (patch: Partial<typeof EMPTY>) =>
    setEditing((current) => (current ? { ...current, ...patch } : current))

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold">{t('plugins.title')}</h1>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={() => reload.mutate()} disabled={reload.isPending}>
            {t('plugins.reload')}
          </Button>
          <Button onClick={() => setEditing({ ...EMPTY })}>{t('plugins.new')}</Button>
        </div>
      </div>
      <Card>
        <DataTable<PluginInfo>
          data={plugins.data ?? []}
          columns={[
            { header: t('common.name'), accessorKey: 'name' },
            { header: t('plugins.col.type'), cell: ({ row }) => <Badge tone="indigo">{row.original.type}</Badge> },
            { header: t('plugins.col.version'), accessorKey: 'version' },
            { header: t('plugins.col.module'), accessorKey: 'module_path' },
            {
              header: t('common.status'),
              cell: ({ row }) =>
                row.original.loaded ? (
                  <Badge tone="green">{t('plugins.loaded')}</Badge>
                ) : row.original.active ? (
                  <Badge tone="red">{t('plugins.failed')}</Badge>
                ) : (
                  <Badge>{t('plugins.inactive')}</Badge>
                ),
            },
            {
              header: t('plugins.col.security'),
              id: 'security',
              cell: ({ row }) => {
                const report = row.original.security_findings
                if (!report) return <span className="text-xs text-slate-400">{t('plugins.notScanned')}</span>
                if (report.findings.length === 0) return <Badge tone="green">{t('plugins.clean')}</Badge>
                return (
                  <Button
                    variant="ghost"
                    onClick={() =>
                      setFindings({ name: row.original.name, items: report.findings })
                    }
                  >
                    <span className="text-red-600">{t('plugins.findings', { count: report.findings.length })}</span>
                  </Button>
                )
              },
            },
            {
              header: t('plugins.col.error'),
              cell: ({ row }) => (
                <span className="text-xs text-red-600">{row.original.last_error ?? ''}</span>
              ),
            },
            {
              header: '',
              id: 'actions',
              cell: ({ row }) => (
                <div className="flex gap-1">
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setEditId(row.original.id)
                      setEditing({
                        name: row.original.name,
                        version: row.original.version,
                        type: row.original.type,
                        module_path: row.original.module_path,
                        entrypoint: row.original.entrypoint,
                        config: JSON.stringify(row.original.config, null, 2),
                      })
                    }}
                  >
                    {t('plugins.edit')}
                  </Button>
                  <Button
                    variant="ghost"
                    onClick={() => scan.mutate(row.original.id)}
                    disabled={scan.isPending}
                  >
                    {t('plugins.scan')}
                  </Button>
                  <Button variant="secondary" onClick={() => toggle.mutate(row.original)}>
                    {row.original.active ? t('plugins.deactivate') : t('plugins.activate')}
                  </Button>
                  <Button
                    variant="danger"
                    onClick={() => {
                      if (confirm(t('plugins.confirmDelete', { name: row.original.name })))
                        remove.mutate(row.original.id)
                    }}
                  >
                    {t('common.delete')}
                  </Button>
                </div>
              ),
            },
          ]}
        />
        <ErrorText error={reload.error ?? scan.error ?? remove.error ?? toggle.error} />
      </Card>

      <Modal
        title={editId ? t('plugins.modal.edit') : t('plugins.new')}
        open={editing !== null}
        onClose={() => {
          setEditing(null)
          setEditId(null)
        }}
      >
        {editing && (
          <div className="space-y-3">
            <Field label={t('plugins.field.name')}>
              <Input
                value={editing.name}
                onChange={(event) => set({ name: event.target.value })}
                disabled={editId !== null}
              />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('plugins.field.type')}>
                <Select value={editing.type} onChange={(event) => set({ type: event.target.value })}>
                  {CONTRACT_TYPES.map((type) => (
                    <option key={type} value={type}>
                      {type}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={t('plugins.field.version')}>
                <Input
                  value={editing.version}
                  onChange={(event) => set({ version: event.target.value })}
                />
              </Field>
            </div>
            <Field label={t('plugins.field.module')}>
              <Input
                value={editing.module_path}
                onChange={(event) => set({ module_path: event.target.value })}
              />
            </Field>
            <Field label={t('plugins.field.entrypoint')}>
              <Input
                value={editing.entrypoint}
                onChange={(event) => set({ entrypoint: event.target.value })}
              />
            </Field>
            <JsonField
              label={t('plugins.field.config')}
              value={editing.config}
              onChange={(raw) => set({ config: raw })}
              rows={3}
            />
            <Button onClick={() => save.mutate()} disabled={save.isPending}>
              {t('common.save')}
            </Button>
            <ErrorText error={save.error} />
            <p className="text-xs text-slate-500">
              {t('plugins.reloadHint')}
            </p>
          </div>
        )}
      </Modal>

      <Modal
        title={findings ? t('plugins.findingsTitleFor', { name: findings.name }) : t('plugins.findingsTitle')}
        open={findings !== null}
        onClose={() => setFindings(null)}
      >
        {findings && (
          <div className="space-y-2">
            <p className="text-xs text-slate-500">
              {t('plugins.findingsHint')}
            </p>
            {findings.items.map((finding, index) => (
              <div key={index} className="border-b border-slate-100 py-2">
                <div className="flex items-center gap-2">
                  <Badge tone={finding.severity === 'info' ? 'slate' : 'red'}>
                    {finding.severity}
                  </Badge>
                  <span className="font-mono text-xs">{finding.code}</span>
                  <span className="text-xs text-slate-400">
                    {finding.file}:{finding.line}
                  </span>
                </div>
                <div className="text-sm">{finding.message}</div>
              </div>
            ))}
          </div>
        )}
      </Modal>
    </div>
  )
}
