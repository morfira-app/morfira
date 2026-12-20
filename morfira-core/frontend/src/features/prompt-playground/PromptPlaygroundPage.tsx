import { useMutation, useQuery } from '@tanstack/react-query'
import { useState } from 'react'

import { api } from '../../lib/api'
import { useT } from '../../lib/i18n'
import type { PromptTemplate, TemplateVariable } from '../../lib/types'
import { Badge, Button, Card, ErrorText, Field, TextArea } from '../ui/primitives'

/**
 * A scratchpad for iterating on prompt text without saving a template: variables ({{name}}) and
 * template includes ({{> name}}) are rendered server-side via the prompt-templates preview endpoint.
 */
export default function PromptPlaygroundPage() {
  const { t } = useT()
  const [text, setText] = useState('')
  const [variables, setVariables] = useState('{}')

  const catalog = useQuery({
    queryKey: ['template-variables'],
    queryFn: () => api.get<TemplateVariable[]>('/api/v1/admin/prompt-templates/variables'),
  })
  const templates = useQuery({
    queryKey: ['prompt-templates'],
    queryFn: () => api.get<PromptTemplate[]>('/api/v1/admin/prompt-templates'),
  })

  const render = useMutation({
    mutationFn: () =>
      api.post<{ rendered: string }>('/api/v1/admin/prompt-templates/preview', {
        text,
        variables: JSON.parse(variables || '{}'),
      }),
  })

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold">{t('promptLab.title')}</h1>
      <p className="text-sm text-slate-500">
        {t('promptLab.intro.pre')}{' '}
        <code className="rounded bg-slate-100 px-1">{'{{name}}'}</code> {t('promptLab.intro.mid')}{' '}
        <code className="rounded bg-slate-100 px-1">{'{{> name}}'}</code>{' '}
        {t('promptLab.intro.post')}
      </p>

      <Card title={t('promptLab.card')}>
        <div className="space-y-3">
          <Field label={t('promptLab.text')}>
            <TextArea rows={8} value={text} onChange={(e) => setText(e.target.value)} />
          </Field>
          <Field label={t('promptLab.vars')}>
            <TextArea rows={3} value={variables} onChange={(e) => setVariables(e.target.value)} />
          </Field>
          <Button onClick={() => render.mutate()}>{t('promptLab.render')}</Button>
          {render.data && (
            <Field label={t('promptLab.rendered')}>
              <pre className="whitespace-pre-wrap rounded bg-slate-50 p-2 text-xs">
                {render.data.rendered}
              </pre>
            </Field>
          )}
          <ErrorText error={render.error} />
        </div>
      </Card>

      <Card title={t('promptLab.availableVars')}>
        <div className="flex flex-wrap gap-1">
          {(catalog.data ?? []).map((variable) => (
            <span key={variable.name} title={variable.description}>
              <Badge tone="indigo">{`{{${variable.name}}}`}</Badge>
            </span>
          ))}
        </div>
      </Card>

      <Card title={t('promptLab.includable')}>
        <div className="flex flex-wrap gap-1">
          {(templates.data ?? []).map((template) => (
            <span key={template.id} title={template.description}>
              <Badge tone="slate">{`{{> ${template.name}}}`}</Badge>
            </span>
          ))}
        </div>
      </Card>
    </div>
  )
}
