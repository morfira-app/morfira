import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'

import { api } from '../../lib/api'
import { useT } from '../../lib/i18n'
import type { Collection, Model, Recipe, Setup, VersionInfo } from '../../lib/types'
import { DataTable } from '../ui/DataTable'
import { JsonField, parseJson } from '../ui/JsonField'
import { Badge, Button, Card, Checkbox, ErrorText, Field, Input, Modal, Select, TextArea } from '../ui/primitives'

// PII detector types the content guardrail understands (app/gateway/pii.py). ADR-014.
const PII_TYPES = ['email', 'iban', 'credit_card', 'ipv4', 'ipv6', 'phone'] as const

interface GuardrailForm {
  enabled: boolean
  pii: string[]
  deny: string // one regex per line
  action: string // 'redact' | 'block'
  on_input: boolean
  on_output: boolean
  placeholder: string
}

const EMPTY_GUARDRAIL: GuardrailForm = {
  enabled: false,
  pii: [],
  deny: '',
  action: 'redact',
  on_input: true,
  on_output: true,
  placeholder: '',
}

interface SetupForm {
  id: string | null
  slug: string
  name: string
  mode: string
  model: string
  root_agent: string
  auth_mode: string
  rate_limit: string
  temperature: string
  max_tokens: string
  max_iterations: string
  guardrail: GuardrailForm
  config: string // remaining config keys beyond the structured fields above
  variables: string
  prompts: string
  collections: string
  tools: string
  skills: string
  mcp_servers: string
}

const EMPTY: SetupForm = {
  id: null,
  slug: '',
  name: '',
  mode: 'rag',
  model: '',
  root_agent: '',
  auth_mode: 'api_key',
  rate_limit: '',
  temperature: '',
  max_tokens: '',
  max_iterations: '',
  guardrail: EMPTY_GUARDRAIL,
  config: '{}',
  variables: '{}',
  prompts: '[]',
  collections: '[]',
  tools: '[]',
  skills: '[]',
  mcp_servers: '[]',
}

function toGuardrailForm(raw: unknown): GuardrailForm {
  if (raw == null || typeof raw !== 'object') return EMPTY_GUARDRAIL
  const g = raw as Record<string, unknown>
  return {
    enabled: true,
    pii: Array.isArray(g.pii) ? (g.pii as string[]) : [],
    deny: Array.isArray(g.deny) ? (g.deny as string[]).join('\n') : '',
    action: g.action === 'block' ? 'block' : 'redact',
    on_input: g.on_input !== false,
    on_output: g.on_output !== false,
    placeholder: typeof g.placeholder === 'string' ? g.placeholder : '',
  }
}

/** Pull the structured keys out of `config`; everything else stays in the JSON field. */
function splitConfig(config: Record<string, unknown>): {
  temperature: string
  max_tokens: string
  max_iterations: string
  guardrail: GuardrailForm
  config: string
} {
  const { temperature, max_tokens, max_iterations, guardrail, ...rest } = config
  return {
    temperature: temperature != null ? String(temperature) : '',
    max_tokens: max_tokens != null ? String(max_tokens) : '',
    max_iterations: max_iterations != null ? String(max_iterations) : '',
    guardrail: toGuardrailForm(guardrail),
    config: JSON.stringify(rest, null, 2),
  }
}

/** Merge the structured fields back into the config object sent to the backend. */
function mergeConfig(form: SetupForm): Record<string, unknown> {
  const config = parseJson<Record<string, unknown>>(form.config, {})
  if (form.temperature.trim() !== '') config.temperature = Number(form.temperature)
  if (form.max_tokens.trim() !== '') config.max_tokens = Number(form.max_tokens)
  if (form.max_iterations.trim() !== '') config.max_iterations = Number(form.max_iterations)
  if (form.guardrail.enabled) {
    const deny = form.guardrail.deny
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line !== '')
    config.guardrail = {
      ...(form.guardrail.pii.length ? { pii: form.guardrail.pii } : {}),
      ...(deny.length ? { deny } : {}),
      action: form.guardrail.action,
      on_input: form.guardrail.on_input,
      on_output: form.guardrail.on_output,
      ...(form.guardrail.placeholder.trim() !== ''
        ? { placeholder: form.guardrail.placeholder }
        : {}),
    }
  }
  return config
}

function toForm(setup: Setup): SetupForm {
  return {
    id: setup.id,
    slug: setup.slug,
    name: setup.name,
    mode: setup.mode,
    model: setup.model ?? '',
    root_agent: setup.root_agent ?? '',
    auth_mode: setup.auth_mode,
    rate_limit: setup.rate_limit?.toString() ?? '',
    ...splitConfig(setup.config ?? {}),
    variables: JSON.stringify(setup.variables ?? {}, null, 2),
    prompts: JSON.stringify(setup.prompts, null, 2),
    collections: JSON.stringify(setup.collections),
    tools: JSON.stringify(setup.tools, null, 2),
    skills: JSON.stringify(setup.skills),
    mcp_servers: JSON.stringify(setup.mcp_servers),
  }
}

export default function SetupsPage() {
  const { t } = useT()
  const queryClient = useQueryClient()
  const setups = useQuery({
    queryKey: ['setups'],
    queryFn: () => api.get<Setup[]>('/api/v1/admin/setups'),
  })
  const recipes = useQuery({
    queryKey: ['setup-recipes'],
    queryFn: () => api.get<Recipe[]>('/api/v1/admin/setups/recipes'),
  })
  const models = useQuery({
    queryKey: ['models'],
    queryFn: () => api.get<Model[]>('/api/v1/admin/models'),
  })
  const collections = useQuery({
    queryKey: ['collections'],
    queryFn: () => api.get<Collection[]>('/api/v1/admin/collections'),
  })
  const [form, setForm] = useState<SetupForm | null>(null)
  const [versionsFor, setVersionsFor] = useState<Setup | null>(null)
  const [recipeForm, setRecipeForm] = useState<{
    key: string
    slug: string
    name: string
    model: string
    collection: string
  } | null>(null)
  const invalidate = () => void queryClient.invalidateQueries({ queryKey: ['setups'] })

  const save = useMutation({
    mutationFn: () => {
      if (!form) return Promise.resolve(undefined)
      const body = {
        name: form.name,
        mode: form.mode,
        model: form.model || null,
        root_agent: form.root_agent || null,
        auth_mode: form.auth_mode,
        rate_limit: form.rate_limit ? Number(form.rate_limit) : null,
        config: mergeConfig(form),
        variables: parseJson(form.variables, {}),
        prompts: parseJson(form.prompts, []),
        collections: parseJson(form.collections, []),
        tools: parseJson(form.tools, []),
        skills: parseJson(form.skills, []),
        mcp_servers: parseJson(form.mcp_servers, []),
      }
      return form.id
        ? api.put(`/api/v1/admin/setups/${form.id}`, body)
        : api.post('/api/v1/admin/setups', { slug: form.slug, ...body })
    },
    onSuccess: () => {
      invalidate()
      setForm(null)
    },
  })
  const remove = useMutation({
    mutationFn: (id: string) => api.del(`/api/v1/admin/setups/${id}`),
    onSuccess: invalidate,
  })
  const applyRecipe = useMutation({
    mutationFn: () => {
      if (!recipeForm) return Promise.resolve(undefined)
      return api.post(`/api/v1/admin/setups/recipes/${recipeForm.key}/apply`, {
        slug: recipeForm.slug,
        name: recipeForm.name || null,
        model: recipeForm.model,
        collection: recipeForm.collection || null,
      })
    },
    onSuccess: () => {
      invalidate()
      setRecipeForm(null)
    },
  })
  const selectedRecipe = recipes.data?.find((recipe) => recipe.key === recipeForm?.key) ?? null
  const openRecipe = () =>
    setRecipeForm({
      key: recipes.data?.[0]?.key ?? '',
      slug: '',
      name: '',
      model: '',
      collection: '',
    })

  const versions = useQuery({
    queryKey: ['setup-versions', versionsFor?.id],
    queryFn: () => api.get<VersionInfo[]>(`/api/v1/admin/setups/${versionsFor?.id}/versions`),
    enabled: versionsFor !== null,
  })
  const restore = useMutation({
    mutationFn: (version: number) =>
      api.post(`/api/v1/admin/setups/${versionsFor?.id}/versions/${version}/restore`),
    onSuccess: () => {
      invalidate()
      void queryClient.invalidateQueries({ queryKey: ['setup-versions'] })
    },
  })

  const set = (patch: Partial<SetupForm>) =>
    setForm((current) => (current ? { ...current, ...patch } : current))

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold">Setups</h1>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={openRecipe} disabled={!recipes.data?.length}>
            {t('setups.fromRecipe')}
          </Button>
          <Button onClick={() => setForm({ ...EMPTY })}>{t('setups.new')}</Button>
        </div>
      </div>
      <Card>
        <DataTable<Setup>
          data={setups.data ?? []}
          columns={[
            {
              header: 'Slug',
              cell: ({ row }) => (
                <span className="font-mono text-xs">/api/v1/x/{row.original.slug}</span>
              ),
            },
            { header: t('setups.mode'), cell: ({ row }) => <Badge tone="indigo">{row.original.mode}</Badge> },
            { header: t('setups.model'), cell: ({ row }) => row.original.model ?? '—' },
            { header: 'Agent', cell: ({ row }) => row.original.root_agent ?? '—' },
            { header: 'Auth', accessorKey: 'auth_mode' },
            {
              header: t('common.active'),
              cell: ({ row }) =>
                row.original.active ? <Badge tone="green">{t('setups.on')}</Badge> : <Badge>{t('setups.off')}</Badge>,
            },
            {
              header: '',
              id: 'actions',
              cell: ({ row }) => (
                <div className="flex gap-1">
                  <Button variant="secondary" onClick={() => setForm(toForm(row.original))}>
                    {t('common.edit')}
                  </Button>
                  <Button variant="ghost" onClick={() => setVersionsFor(row.original)}>
                    {t('setups.versions')}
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
        title={form?.id ? t('setups.titleFor', { slug: form.slug }) : t('setups.new')}
        open={form !== null}
        onClose={() => setForm(null)}
        wide
      >
        {form && (
          <div className="grid grid-cols-2 gap-3">
            {!form.id && (
              <Field label="Slug">
                <Input value={form.slug} onChange={(event) => set({ slug: event.target.value })} />
              </Field>
            )}
            <Field label={t('common.name')}>
              <Input value={form.name} onChange={(event) => set({ name: event.target.value })} />
            </Field>
            <Field label={t('setups.mode')}>
              <Select value={form.mode} onChange={(event) => set({ mode: event.target.value })}>
                <option value="rag">rag</option>
                <option value="passthrough">passthrough</option>
                <option value="tool_calling">tool_calling</option>
                <option value="agent">agent</option>
              </Select>
            </Field>
            <Field label={t('setups.modelField')}>
              <Input value={form.model} onChange={(event) => set({ model: event.target.value })} />
            </Field>
            <Field label={t('setups.rootAgent')}>
              <Input
                value={form.root_agent}
                onChange={(event) => set({ root_agent: event.target.value })}
              />
            </Field>
            <Field label={t('setups.authMode')}>
              <Select
                value={form.auth_mode}
                onChange={(event) => set({ auth_mode: event.target.value })}
              >
                <option value="api_key">api_key</option>
                <option value="public">public</option>
              </Select>
            </Field>
            <Field label={t('setups.rateLimit')}>
              <Input
                value={form.rate_limit}
                onChange={(event) => set({ rate_limit: event.target.value })}
              />
            </Field>
            <Field label={t('setups.temperature')}>
              <Input
                value={form.temperature}
                onChange={(event) => set({ temperature: event.target.value })}
              />
            </Field>
            <Field label={t('setups.maxTokens')}>
              <Input
                value={form.max_tokens}
                onChange={(event) => set({ max_tokens: event.target.value })}
              />
            </Field>
            <Field label={t('setups.maxIterations')}>
              <Input
                value={form.max_iterations}
                onChange={(event) => set({ max_iterations: event.target.value })}
              />
            </Field>
            <div className="col-span-2 grid grid-cols-2 gap-3">
              <JsonField
                label={t('setups.jsonPrompts')}
                value={form.prompts}
                onChange={(raw) => set({ prompts: raw })}
                rows={5}
              />
              <JsonField
                label={t('setups.jsonTools')}
                value={form.tools}
                onChange={(raw) => set({ tools: raw })}
                rows={5}
              />
              <JsonField
                label={t('setups.jsonCollections')}
                value={form.collections}
                onChange={(raw) => set({ collections: raw })}
                rows={3}
              />
              <JsonField
                label={t('setups.jsonConfig')}
                value={form.config}
                onChange={(raw) => set({ config: raw })}
                rows={3}
              />
              <JsonField
                label={t('setups.jsonVariables')}
                value={form.variables}
                onChange={(raw) => set({ variables: raw })}
                rows={2}
              />
              <JsonField
                label={t('setups.jsonSkills')}
                value={form.skills}
                onChange={(raw) => set({ skills: raw })}
                rows={2}
              />
              <JsonField
                label={t('setups.jsonMcp')}
                value={form.mcp_servers}
                onChange={(raw) => set({ mcp_servers: raw })}
                rows={2}
              />
            </div>
            <div className="col-span-2 rounded-md border border-slate-200 p-3">
              <Checkbox
                label={t('setups.guardrail.enable')}
                checked={form.guardrail.enabled}
                onChange={(checked) => set({ guardrail: { ...form.guardrail, enabled: checked } })}
              />
              {form.guardrail.enabled && (
                <div className="mt-3 space-y-3">
                  <Field label={t('setups.guardrail.piiTypes')}>
                    <div className="flex flex-wrap gap-3">
                      {PII_TYPES.map((type) => (
                        <Checkbox
                          key={type}
                          label={type}
                          checked={form.guardrail.pii.includes(type)}
                          onChange={(checked) =>
                            set({
                              guardrail: {
                                ...form.guardrail,
                                pii: checked
                                  ? [...form.guardrail.pii, type]
                                  : form.guardrail.pii.filter((item) => item !== type),
                              },
                            })
                          }
                        />
                      ))}
                    </div>
                  </Field>
                  <Field label={t('setups.guardrail.deny')}>
                    <TextArea
                      rows={2}
                      value={form.guardrail.deny}
                      onChange={(event) =>
                        set({ guardrail: { ...form.guardrail, deny: event.target.value } })
                      }
                    />
                  </Field>
                  <div className="grid grid-cols-2 gap-3">
                    <Field label={t('setups.guardrail.action')}>
                      <Select
                        value={form.guardrail.action}
                        onChange={(event) =>
                          set({ guardrail: { ...form.guardrail, action: event.target.value } })
                        }
                      >
                        <option value="redact">{t('setups.guardrail.redact')}</option>
                        <option value="block">{t('setups.guardrail.block')}</option>
                      </Select>
                    </Field>
                    <Field label={t('setups.guardrail.placeholder')}>
                      <Input
                        value={form.guardrail.placeholder}
                        onChange={(event) =>
                          set({ guardrail: { ...form.guardrail, placeholder: event.target.value } })
                        }
                      />
                    </Field>
                  </div>
                  <div className="flex gap-4">
                    <Checkbox
                      label={t('setups.guardrail.onInput')}
                      checked={form.guardrail.on_input}
                      onChange={(checked) =>
                        set({ guardrail: { ...form.guardrail, on_input: checked } })
                      }
                    />
                    <Checkbox
                      label={t('setups.guardrail.onOutput')}
                      checked={form.guardrail.on_output}
                      onChange={(checked) =>
                        set({ guardrail: { ...form.guardrail, on_output: checked } })
                      }
                    />
                  </div>
                </div>
              )}
            </div>
            <div className="col-span-2">
              <Button onClick={() => save.mutate()} disabled={save.isPending}>
                {t('setups.saveSnapshot')}
              </Button>
              <ErrorText error={save.error} />
            </div>
          </div>
        )}
      </Modal>

      <Modal
        title={t('setups.versionsFor', { slug: versionsFor?.slug ?? '' })}
        open={versionsFor !== null}
        onClose={() => setVersionsFor(null)}
      >
        <DataTable<VersionInfo>
          data={versions.data ?? []}
          columns={[
            { header: t('setups.version'), accessorKey: 'version' },
            { header: t('setups.by'), cell: ({ row }) => row.original.created_by ?? '—' },
            { header: t('setups.time'), cell: ({ row }) => row.original.created_at ?? '—' },
            {
              header: '',
              id: 'actions',
              cell: ({ row }) => (
                <Button variant="secondary" onClick={() => restore.mutate(row.original.version)}>
                  {t('setups.restore')}
                </Button>
              ),
            },
          ]}
        />
        <ErrorText error={restore.error} />
      </Modal>

      <Modal
        title={t('setups.recipe.title')}
        open={recipeForm !== null}
        onClose={() => setRecipeForm(null)}
      >
        {recipeForm && (
          <div className="space-y-3">
            <Field label={t('setups.recipe.recipe')}>
              <Select
                value={recipeForm.key}
                onChange={(event) => setRecipeForm({ ...recipeForm, key: event.target.value })}
              >
                {(recipes.data ?? []).map((recipe) => (
                  <option key={recipe.key} value={recipe.key}>
                    {recipe.name} ({recipe.mode})
                  </option>
                ))}
              </Select>
            </Field>
            {selectedRecipe && (
              <p className="text-sm text-slate-500">{selectedRecipe.description}</p>
            )}
            <Field label={t('setups.recipe.slug')}>
              <Input
                value={recipeForm.slug}
                onChange={(event) => setRecipeForm({ ...recipeForm, slug: event.target.value })}
              />
            </Field>
            <Field label={t('setups.recipe.nameOptional')}>
              <Input
                value={recipeForm.name}
                onChange={(event) => setRecipeForm({ ...recipeForm, name: event.target.value })}
              />
            </Field>
            <Field label={t('setups.model')}>
              <Select
                value={recipeForm.model}
                onChange={(event) => setRecipeForm({ ...recipeForm, model: event.target.value })}
              >
                <option value="">{t('common.choose')}</option>
                {(models.data ?? [])
                  .filter((model) => model.active)
                  .map((model) => (
                    <option key={model.id} value={model.name}>
                      {model.name}
                    </option>
                  ))}
              </Select>
            </Field>
            {selectedRecipe?.needs_collection && (
              <Field label={t('setups.recipe.collection')}>
                <Select
                  value={recipeForm.collection}
                  onChange={(event) =>
                    setRecipeForm({ ...recipeForm, collection: event.target.value })
                  }
                >
                  <option value="">{t('common.choose')}</option>
                  {(collections.data ?? [])
                    .filter((collection) => collection.active)
                    .map((collection) => (
                      <option key={collection.id} value={collection.name}>
                        {collection.name}
                      </option>
                    ))}
                </Select>
              </Field>
            )}
            <Button
              onClick={() => applyRecipe.mutate()}
              disabled={
                applyRecipe.isPending ||
                !recipeForm.slug.trim() ||
                !recipeForm.model ||
                (selectedRecipe?.needs_collection === true && !recipeForm.collection)
              }
            >
              {t('common.create')}
            </Button>
            <ErrorText error={applyRecipe.error} />
          </div>
        )}
      </Modal>
    </div>
  )
}
