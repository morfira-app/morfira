import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'

import { api } from '../../lib/api'
import { useT } from '../../lib/i18n'
import type { PromptTemplate, TemplateVariable } from '../../lib/types'
import { DataTable } from '../ui/DataTable'
import { Badge, Button, Card, ErrorText, Field, Input, Modal, TextArea } from '../ui/primitives'

interface TemplateForm {
  id: string | null
  name: string
  description: string
  body: string
  active: boolean
}

const EMPTY: TemplateForm = { id: null, name: '', description: '', body: '', active: true }

function VariableCatalog() {
  const { t } = useT()
  const vars = useQuery({
    queryKey: ['template-variables'],
    queryFn: () => api.get<TemplateVariable[]>('/api/v1/admin/prompt-templates/variables'),
  })
  return (
    <Card title={t('prompts.catalog.title')}>
      <p className="mb-2 text-xs text-slate-500">
        {t('prompts.catalog.usableAs')} <code className="rounded bg-slate-100 px-1">{'{{name}}'}</code>.
        {t('prompts.catalog.precedence')}{' '}
        <code className="rounded bg-slate-100 px-1">{'{{> vorlagenname}}'}</code>.
      </p>
      <div className="flex flex-wrap gap-1">
        {(vars.data ?? []).map((v) => (
          <span key={v.name} title={v.description}>
            <Badge tone="indigo">{`{{${v.name}}}`}</Badge>
          </span>
        ))}
      </div>
    </Card>
  )
}

function Preview({ body }: { body: string }) {
  const { t } = useT()
  const [vars, setVars] = useState('{}')
  const preview = useMutation({
    mutationFn: () =>
      api.post<{ rendered: string }>('/api/v1/admin/prompt-templates/preview', {
        text: body,
        variables: JSON.parse(vars || '{}'),
      }),
  })
  return (
    <div className="space-y-2">
      <Field label={t('prompts.preview.vars')}>
        <Input value={vars} onChange={(e) => setVars(e.target.value)} />
      </Field>
      <Button variant="secondary" onClick={() => preview.mutate()}>
        {t('prompts.preview.render')}
      </Button>
      {preview.data && (
        <pre className="whitespace-pre-wrap rounded bg-slate-50 p-2 text-xs">
          {preview.data.rendered}
        </pre>
      )}
      <ErrorText error={preview.error} />
    </div>
  )
}

export default function PromptsPage() {
  const { t } = useT()
  const queryClient = useQueryClient()
  const templates = useQuery({
    queryKey: ['prompt-templates'],
    queryFn: () => api.get<PromptTemplate[]>('/api/v1/admin/prompt-templates'),
  })
  const [form, setForm] = useState<TemplateForm | null>(null)
  const invalidate = () => void queryClient.invalidateQueries({ queryKey: ['prompt-templates'] })

  const save = useMutation({
    mutationFn: () => {
      if (!form) return Promise.resolve(undefined)
      const body = { description: form.description, body: form.body, active: form.active }
      return form.id
        ? api.put(`/api/v1/admin/prompt-templates/${form.id}`, body)
        : api.post('/api/v1/admin/prompt-templates', { name: form.name, ...body })
    },
    onSuccess: () => {
      invalidate()
      setForm(null)
    },
  })
  const remove = useMutation({
    mutationFn: (id: string) => api.del(`/api/v1/admin/prompt-templates/${id}`),
    onSuccess: invalidate,
  })

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold">{t('prompts.title')}</h1>
        <Button onClick={() => setForm({ ...EMPTY })}>{t('prompts.new')}</Button>
      </div>
      <VariableCatalog />
      <Card title={t('prompts.card')}>
        <DataTable<PromptTemplate>
          data={templates.data ?? []}
          onRowClick={(tpl) =>
            setForm({
              id: tpl.id,
              name: tpl.name,
              description: tpl.description,
              body: tpl.body,
              active: tpl.active,
            })
          }
          columns={[
            { header: t('common.name'), cell: ({ row }) => <code>{row.original.name}</code> },
            { header: t('common.description'), accessorKey: 'description' },
            {
              header: t('common.active'),
              cell: ({ row }) => (
                <Badge tone={row.original.active ? 'green' : 'slate'}>
                  {row.original.active ? t('common.yes') : t('common.no')}
                </Badge>
              ),
            },
            {
              header: '',
              id: 'actions',
              cell: ({ row }) => (
                <Button
                  variant="ghost"
                  onClick={() => {
                    if (confirm(t('prompts.confirmDelete', { name: row.original.name }))) remove.mutate(row.original.id)
                  }}
                >
                  {t('common.delete')}
                </Button>
              ),
            },
          ]}
        />
      </Card>
      <Modal
        title={form?.id ? t('prompts.modal.edit') : t('prompts.new')}
        open={form !== null}
        onClose={() => setForm(null)}
        wide
      >
        {form && (
          <div className="space-y-3">
            <Field label={t('prompts.field.name')}>
              <Input
                value={form.name}
                disabled={form.id !== null}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </Field>
            <Field label={t('common.description')}>
              <Input
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
              />
            </Field>
            <Field label={t('prompts.field.body')}>
              <TextArea
                rows={6}
                value={form.body}
                onChange={(e) => setForm({ ...form, body: e.target.value })}
              />
            </Field>
            <Preview body={form.body} />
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
    </div>
  )
}
