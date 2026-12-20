import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'

import { api } from '../../lib/api'
import { tk, useT } from '../../lib/i18n'
import type { Model, PiiAction } from '../../lib/types'
import { DataTable } from '../ui/DataTable'
import { JsonField, parseJson } from '../ui/JsonField'
import { Badge, Button, Card, ErrorText, Field, Input, Modal, Select } from '../ui/primitives'

const EMPTY = {
  name: '',
  litellm_model: '',
  provider: 'litellm',
  api_base: '',
  api_key: '',
  capabilities: '{}',
  temperature_default: '',
  cost_per_1k_in: '',
  cost_per_1k_out: '',
  // Empty = default (ADR-050): classification from the address, action from the classification.
  data_location: '',
  pii_action: '',
  file_action: '',
}

const PII_ACTION_LABELS: Record<PiiAction, string> = {
  pseudonymize: tk('models.pii.pseudonymize'),
  redact: tk('models.pii.redact'),
  block: tk('models.pii.block'),
  measure: tk('models.pii.measure'),
  off: tk('models.pii.off'),
}

export default function ModelsPage() {
  const { t } = useT()
  const queryClient = useQueryClient()
  const models = useQuery({
    queryKey: ['models'],
    queryFn: () => api.get<Model[]>('/api/v1/admin/models'),
  })
  const [editing, setEditing] = useState<typeof EMPTY | null>(null)
  const [editId, setEditId] = useState<string | null>(null)

  const invalidate = () => void queryClient.invalidateQueries({ queryKey: ['models'] })
  const save = useMutation({
    mutationFn: async () => {
      if (!editing) return
      const body = {
        name: editing.name,
        litellm_model: editing.litellm_model,
        provider: editing.provider,
        api_base: editing.api_base || null,
        ...(editing.api_key ? { api_key: editing.api_key } : {}),
        capabilities: parseJson(editing.capabilities, {}),
        temperature_default: editing.temperature_default
          ? Number(editing.temperature_default)
          : null,
        cost_per_1k_in: editing.cost_per_1k_in ? Number(editing.cost_per_1k_in) : null,
        cost_per_1k_out: editing.cost_per_1k_out ? Number(editing.cost_per_1k_out) : null,
        data_location: editing.data_location || null,
        pii_action: editing.pii_action || null,
        file_action: editing.file_action || null,
      }
      if (editId) await api.put(`/api/v1/admin/models/${editId}`, body)
      else await api.post('/api/v1/admin/models', body)
    },
    onSuccess: () => {
      invalidate()
      setEditing(null)
      setEditId(null)
    },
  })
  const remove = useMutation({
    mutationFn: (id: string) => api.del(`/api/v1/admin/models/${id}`),
    onSuccess: invalidate,
  })

  const set = (patch: Partial<typeof EMPTY>) =>
    setEditing((current) => (current ? { ...current, ...patch } : current))

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold">{t('models.title')}</h1>
        <Button onClick={() => setEditing({ ...EMPTY })}>{t('models.new')}</Button>
      </div>
      <Card>
        <DataTable<Model>
          data={models.data ?? []}
          columns={[
            { header: t('common.name'), accessorKey: 'name' },
            { header: t('models.col.litellm'), accessorKey: 'litellm_model' },
            { header: t('models.col.provider'), accessorKey: 'provider' },
            {
              header: t('models.col.dataPii'),
              id: 'pii',
              cell: ({ row }) => (
                <div className="flex gap-1">
                  {row.original.effective_data_location === 'local' ? (
                    <Badge tone="green">{t('models.local')}</Badge>
                  ) : (
                    <Badge tone="amber">{t('models.external')}</Badge>
                  )}
                  <Badge tone={row.original.effective_pii_action === 'off' ? 'slate' : 'indigo'}>
                    {t(PII_ACTION_LABELS[row.original.effective_pii_action])}
                  </Badge>
                  {row.original.effective_data_location === 'external' && (
                    <Badge tone={row.original.effective_file_action === 'allow' ? 'amber' : 'slate'}>
                      {row.original.effective_file_action === 'allow'
                        ? t('models.filesAllowed')
                        : t('models.filesBlocked')}
                    </Badge>
                  )}
                </div>
              ),
            },
            {
              header: t('models.col.cost'),
              id: 'cost',
              cell: ({ row }) =>
                row.original.cost_per_1k_in != null || row.original.cost_per_1k_out != null
                  ? `${row.original.cost_per_1k_in ?? '—'} / ${row.original.cost_per_1k_out ?? '—'}`
                  : '—',
            },
            {
              header: t('models.col.key'),
              cell: ({ row }) =>
                row.original.has_api_key ? <Badge tone="green">{t('models.keySet')}</Badge> : <Badge>—</Badge>,
            },
            {
              header: t('common.active'),
              cell: ({ row }) =>
                row.original.active ? <Badge tone="green">{t('models.on')}</Badge> : <Badge>{t('models.off')}</Badge>,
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
                        litellm_model: row.original.litellm_model,
                        provider: row.original.provider,
                        api_base: row.original.api_base ?? '',
                        api_key: '',
                        capabilities: JSON.stringify(row.original.capabilities),
                        temperature_default: row.original.temperature_default?.toString() ?? '',
                        cost_per_1k_in: row.original.cost_per_1k_in?.toString() ?? '',
                        cost_per_1k_out: row.original.cost_per_1k_out?.toString() ?? '',
                        data_location: row.original.data_location ?? '',
                        pii_action: row.original.pii_action ?? '',
                        file_action: row.original.file_action ?? '',
                      })
                    }}
                  >
                    {t('models.edit')}
                  </Button>
                  <Button variant="danger" onClick={() => remove.mutate(row.original.id)}>
                    {t('common.delete')}
                  </Button>
                </div>
              ),
            },
          ]}
        />
      </Card>
      <Modal
        title={editId ? t('models.modal.edit') : t('models.new')}
        open={editing !== null}
        onClose={() => {
          setEditing(null)
          setEditId(null)
        }}
      >
        {editing && (
          <div className="space-y-3">
            <Field label={t('models.field.name')}>
              <Input
                value={editing.name}
                onChange={(event) => set({ name: event.target.value })}
                disabled={editId !== null}
              />
            </Field>
            <Field label={t('models.field.litellm')}>
              <Input
                value={editing.litellm_model}
                onChange={(event) => set({ litellm_model: event.target.value })}
              />
            </Field>
            <Field label={t('models.field.provider')}>
              <Input
                value={editing.provider}
                onChange={(event) => set({ provider: event.target.value })}
              />
            </Field>
            <Field label={t('models.field.apiBase')}>
              <Input
                value={editing.api_base}
                onChange={(event) => set({ api_base: event.target.value })}
              />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('models.field.dataLocation')}>
                <Select
                  value={editing.data_location}
                  onChange={(event) => set({ data_location: event.target.value })}
                >
                  <option value="">{t('models.opt.fromAddress')}</option>
                  <option value="local">{t('models.local')}</option>
                  <option value="external">{t('models.external')}</option>
                </Select>
              </Field>
              <Field label={t('models.field.pii')}>
                <Select
                  value={editing.pii_action}
                  onChange={(event) => set({ pii_action: event.target.value })}
                >
                  <option value="">{t('models.opt.piiDefault')}</option>
                  {(Object.keys(PII_ACTION_LABELS) as PiiAction[]).map((action) => (
                    <option key={action} value={action}>
                      {t(PII_ACTION_LABELS[action])}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <Field label={t('models.field.files')}>
              <Select
                value={editing.file_action}
                onChange={(event) => set({ file_action: event.target.value })}
              >
                <option value="">{t('models.opt.filesDefault')}</option>
                <option value="block">{t('models.opt.filesBlock')}</option>
                <option value="allow">{t('models.opt.filesAllow')}</option>
              </Select>
            </Field>
            <Field label={t('models.field.apiKey')}>
              <Input
                type="password"
                value={editing.api_key}
                onChange={(event) => set({ api_key: event.target.value })}
              />
            </Field>
            <Field label={t('models.field.temperature')}>
              <Input
                value={editing.temperature_default}
                onChange={(event) => set({ temperature_default: event.target.value })}
              />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('models.field.costIn')}>
                <Input
                  value={editing.cost_per_1k_in}
                  onChange={(event) => set({ cost_per_1k_in: event.target.value })}
                />
              </Field>
              <Field label={t('models.field.costOut')}>
                <Input
                  value={editing.cost_per_1k_out}
                  onChange={(event) => set({ cost_per_1k_out: event.target.value })}
                />
              </Field>
            </div>
            <JsonField
              label={t('models.field.capabilities')}
              value={editing.capabilities}
              onChange={(raw) => set({ capabilities: raw })}
              rows={2}
            />
            <Button onClick={() => save.mutate()} disabled={save.isPending}>
              {t('common.save')}
            </Button>
            <ErrorText error={save.error} />
          </div>
        )}
      </Modal>
    </div>
  )
}
