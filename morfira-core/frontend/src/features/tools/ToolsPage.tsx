import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'

import { api } from '../../lib/api'
import { useT } from '../../lib/i18n'
import type { McpServer, Skill, ToolDef } from '../../lib/types'
import { DataTable } from '../ui/DataTable'
import { JsonField, parseJson } from '../ui/JsonField'
import { Badge, Button, Card, ErrorText, Field, Input, Modal, TabBar, TextArea } from '../ui/primitives'

function CatalogTab() {
  const { t } = useT()
  const queryClient = useQueryClient()
  const tools = useQuery({
    queryKey: ['tools'],
    queryFn: () => api.get<ToolDef[]>('/api/v1/admin/tools'),
  })
  const invalidate = () => void queryClient.invalidateQueries({ queryKey: ['tools'] })
  const [editing, setEditing] = useState<ToolDef | null>(null)
  const [config, setConfig] = useState('{}')
  const save = useMutation({
    mutationFn: () =>
      api.put(`/api/v1/admin/tools/${editing?.id}`, {
        default_config: parseJson(config, {}),
      }),
    onSuccess: () => {
      invalidate()
      setEditing(null)
    },
  })
  const toggle = useMutation({
    mutationFn: (tool: ToolDef) =>
      api.put(`/api/v1/admin/tools/${tool.id}`, { active: !tool.active }),
    onSuccess: invalidate,
  })
  return (
    <Card>
      <DataTable<ToolDef>
        data={tools.data ?? []}
        columns={[
          { header: t('common.name'), accessorKey: 'name' },
          { header: t('tools.col.kind'), cell: ({ row }) => <Badge tone="indigo">{row.original.kind}</Badge> },
          {
            header: t('common.description'),
            cell: ({ row }) => (
              <span className="text-xs text-slate-500">
                {row.original.description.slice(0, 80)}
              </span>
            ),
          },
          {
            header: t('common.active'),
            cell: ({ row }) =>
              row.original.active ? <Badge tone="green">{t('tools.on')}</Badge> : <Badge>{t('tools.off')}</Badge>,
          },
          {
            header: '',
            id: 'actions',
            cell: ({ row }) => (
              <div className="flex gap-1">
                <Button
                  variant="secondary"
                  onClick={() => {
                    setEditing(row.original)
                    setConfig(JSON.stringify(row.original.default_config, null, 2))
                  }}
                >
                  {t('tools.configure')}
                </Button>
                <Button variant="ghost" onClick={() => toggle.mutate(row.original)}>
                  {row.original.active ? t('tools.switchOff') : t('tools.switchOn')}
                </Button>
              </div>
            ),
          },
        ]}
      />
      <Modal
        title={t('tools.configureTitle', { name: editing?.name ?? '' })}
        open={editing !== null}
        onClose={() => setEditing(null)}
      >
        <div className="space-y-3">
          <JsonField label={t('tools.defaultConfig')} value={config} onChange={setConfig} rows={6} />
          <Button onClick={() => save.mutate()}>{t('common.save')}</Button>
          <ErrorText error={save.error} />
        </div>
      </Modal>
    </Card>
  )
}

function McpTab() {
  const { t } = useT()
  const queryClient = useQueryClient()
  const servers = useQuery({
    queryKey: ['mcp-servers'],
    queryFn: () => api.get<McpServer[]>('/api/v1/admin/mcp-servers'),
  })
  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['mcp-servers'] })
    void queryClient.invalidateQueries({ queryKey: ['tools'] })
  }
  const [form, setForm] = useState<{
    name: string
    transport: string
    endpoint: string
    command: string
    args: string
    headers: string
  } | null>(null)
  const [info, setInfo] = useState<string | null>(null)
  const save = useMutation({
    mutationFn: () =>
      api.post('/api/v1/admin/mcp-servers', {
        name: form?.name,
        transport: form?.transport,
        endpoint: form?.endpoint || null,
        command: form?.command || null,
        args: parseJson(form?.args ?? '[]', []),
        ...(form?.headers && form.headers !== '{}'
          ? { headers: parseJson(form.headers, {}) }
          : {}),
      }),
    onSuccess: () => {
      invalidate()
      setForm(null)
    },
  })
  const test = useMutation({
    mutationFn: (id: string) => api.post<{ ok: boolean; error?: string; tools?: number }>(
      `/api/v1/admin/mcp-servers/${id}/test`,
    ),
    onSuccess: (result) =>
      setInfo(
        result.ok
          ? t('tools.mcp.ok', { count: result.tools ?? 0 })
          : t('tools.mcp.error', { error: result.error ?? '' }),
      ),
  })
  const discover = useMutation({
    mutationFn: (id: string) =>
      api.post<{ discovered: number }>(`/api/v1/admin/mcp-servers/${id}/discover`),
    onSuccess: (result) => {
      setInfo(t('tools.mcp.discovered', { count: result.discovered }))
      invalidate()
    },
    onError: (error) => setInfo(error instanceof Error ? error.message : t('tools.mcp.discoveryFailed')),
  })
  const remove = useMutation({
    mutationFn: (id: string) => api.del(`/api/v1/admin/mcp-servers/${id}`),
    onSuccess: invalidate,
  })
  return (
    <Card
      actions={
        <Button
          onClick={() =>
            setForm({
              name: '',
              transport: 'http',
              endpoint: '',
              command: '',
              args: '[]',
              headers: '{}',
            })
          }
        >
          {t('tools.mcp.new')}
        </Button>
      }
    >
      {info && <p className="mb-2 text-sm text-indigo-700">{info}</p>}
      <DataTable<McpServer>
        data={servers.data ?? []}
        columns={[
          { header: t('common.name'), accessorKey: 'name' },
          { header: t('tools.mcp.col.transport'), accessorKey: 'transport' },
          { header: t('tools.mcp.col.tools'), cell: ({ row }) => row.original.tool_count ?? 0 },
          {
            header: t('tools.mcp.col.error'),
            cell: ({ row }) => (
              <span className="text-xs text-red-600">{row.original.last_error ?? ''}</span>
            ),
          },
          {
            header: '',
            id: 'actions',
            cell: ({ row }) => (
              <div className="flex gap-1">
                <Button variant="secondary" onClick={() => test.mutate(row.original.id)}>
                  {t('tools.mcp.test')}
                </Button>
                <Button variant="secondary" onClick={() => discover.mutate(row.original.id)}>
                  {t('tools.mcp.discover')}
                </Button>
                <Button variant="danger" onClick={() => remove.mutate(row.original.id)}>
                  {t('common.delete')}
                </Button>
              </div>
            ),
          },
        ]}
      />
      <Modal title={t('tools.mcp.new')} open={form !== null} onClose={() => setForm(null)}>
        {form && (
          <div className="space-y-3">
            <Field label={t('common.name')}>
              <Input
                value={form.name}
                onChange={(event) => setForm({ ...form, name: event.target.value })}
              />
            </Field>
            <Field label={t('tools.mcp.fTransport')}>
              <Input
                value={form.transport}
                onChange={(event) => setForm({ ...form, transport: event.target.value })}
              />
            </Field>
            <Field label={t('tools.mcp.fEndpoint')}>
              <Input
                value={form.endpoint}
                onChange={(event) => setForm({ ...form, endpoint: event.target.value })}
              />
            </Field>
            <Field label={t('tools.mcp.fCommand')}>
              <Input
                value={form.command}
                onChange={(event) => setForm({ ...form, command: event.target.value })}
              />
            </Field>
            <JsonField
              label={t('tools.mcp.fArgs')}
              value={form.args}
              onChange={(raw) => setForm({ ...form, args: raw })}
              rows={2}
            />
            <JsonField
              label={t('tools.mcp.fHeaders')}
              value={form.headers}
              onChange={(raw) => setForm({ ...form, headers: raw })}
              rows={2}
            />
            <Button onClick={() => save.mutate()}>{t('tools.mcp.create')}</Button>
            <ErrorText error={save.error} />
          </div>
        )}
      </Modal>
    </Card>
  )
}

function SkillsTab() {
  const { t } = useT()
  const queryClient = useQueryClient()
  const skills = useQuery({
    queryKey: ['skills'],
    queryFn: () => api.get<Skill[]>('/api/v1/admin/skills'),
  })
  const invalidate = () => void queryClient.invalidateQueries({ queryKey: ['skills'] })
  const [form, setForm] = useState<{
    id: string | null
    name: string
    description: string
    items: string
  } | null>(null)
  const save = useMutation({
    mutationFn: () => {
      const body = {
        description: form?.description ?? '',
        items: parseJson(form?.items ?? '[]', []),
      }
      return form?.id
        ? api.put(`/api/v1/admin/skills/${form.id}`, body)
        : api.post('/api/v1/admin/skills', { name: form?.name, ...body })
    },
    onSuccess: () => {
      invalidate()
      setForm(null)
    },
  })
  const remove = useMutation({
    mutationFn: (id: string) => api.del(`/api/v1/admin/skills/${id}`),
    onSuccess: invalidate,
  })
  return (
    <Card
      actions={
        <Button onClick={() => setForm({ id: null, name: '', description: '', items: '[]' })}>
          {t('tools.skills.new')}
        </Button>
      }
    >
      <DataTable<Skill>
        data={skills.data ?? []}
        columns={[
          { header: t('common.name'), accessorKey: 'name' },
          { header: t('common.description'), accessorKey: 'description' },
          { header: t('tools.skills.col.items'), cell: ({ row }) => row.original.items.length },
          {
            header: '',
            id: 'actions',
            cell: ({ row }) => (
              <div className="flex gap-1">
                <Button
                  variant="secondary"
                  onClick={() =>
                    setForm({
                      id: row.original.id,
                      name: row.original.name,
                      description: row.original.description,
                      items: JSON.stringify(row.original.items, null, 2),
                    })
                  }
                >
                  {t('tools.skills.edit')}
                </Button>
                <Button variant="danger" onClick={() => remove.mutate(row.original.id)}>
                  {t('common.delete')}
                </Button>
              </div>
            ),
          },
        ]}
      />
      <Modal
        title={form?.id ? t('tools.skills.title', { name: form.name }) : t('tools.skills.new')}
        open={form !== null}
        onClose={() => setForm(null)}
        wide
      >
        {form && (
          <div className="space-y-3">
            {!form.id && (
              <Field label={t('common.name')}>
                <Input
                  value={form.name}
                  onChange={(event) => setForm({ ...form, name: event.target.value })}
                />
              </Field>
            )}
            <Field label={t('common.description')}>
              <TextArea
                rows={2}
                value={form.description}
                onChange={(event) => setForm({ ...form, description: event.target.value })}
              />
            </Field>
            <JsonField
              label={t('tools.skills.items')}
              value={form.items}
              onChange={(raw) => setForm({ ...form, items: raw })}
              rows={8}
            />
            <Button onClick={() => save.mutate()}>{t('common.save')}</Button>
            <ErrorText error={save.error} />
          </div>
        )}
      </Modal>
    </Card>
  )
}

export default function ToolsPage() {
  const { t } = useT()
  const [tab, setTab] = useState('catalog')
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold">{t('tools.title')}</h1>
      <TabBar
        tabs={['catalog', 'mcp', 'skills']}
        labels={{
          catalog: t('tools.tab.catalog'),
          mcp: t('tools.tab.mcp'),
          skills: t('tools.tab.skills'),
        }}
        active={tab}
        onChange={setTab}
      />
      {tab === 'catalog' && <CatalogTab />}
      {tab === 'mcp' && <McpTab />}
      {tab === 'skills' && <SkillsTab />}
    </div>
  )
}
