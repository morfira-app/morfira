import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo, useState } from 'react'

import { api } from '../../lib/api'
import { useT } from '../../lib/i18n'
import type {
  Agent,
  AgentHygiene,
  AgentTelemetry,
  AgentTelemetryRow,
  Collection,
  MemoryEntry,
  Model,
  ReflectResult,
  Skill,
  ToolDef,
  VersionInfo,
} from '../../lib/types'
import { AssignmentBoard, type AssignableItem } from '../ui/AssignmentBoard'
import { DataTable } from '../ui/DataTable'
import { JsonField, parseJson } from '../ui/JsonField'
import { Badge, Button, Card, Checkbox, ErrorText, Field, Input, Modal, Select, TabBar, TextArea } from '../ui/primitives'
import { TagInput } from '../ui/TagInput'

interface PromptItem {
  type: string
  content: string
}

interface AgentForm {
  id: string | null
  name: string
  parent: string
  model: string
  profile_md: string
  playbook_md: string
  variables: string
  routing_keywords: string[]
  max_iterations: string
  max_tokens_per_day: string
  heartbeat_cron: string
  heartbeat_enabled: boolean
  reflection_enabled: boolean
  pre_search: boolean
  output_schema: string
  prompts: PromptItem[]
  tools: string[]
  toolConfigs: Record<string, string>
  skills: string[]
  collections: string[]
}

const EMPTY: AgentForm = {
  id: null,
  name: '',
  parent: '',
  model: '',
  profile_md: '',
  playbook_md: '',
  variables: '{}',
  routing_keywords: [],
  max_iterations: '5',
  max_tokens_per_day: '',
  heartbeat_cron: '',
  heartbeat_enabled: false,
  reflection_enabled: false,
  pre_search: false,
  output_schema: '{}',
  prompts: [],
  tools: [],
  toolConfigs: {},
  skills: [],
  collections: [],
}

const PROMPT_TYPES = ['system', 'developer', 'user', 'assistant']
const TABS = ['basics', 'extensions', 'prompts']

function toForm(agent: Agent): AgentForm {
  const toolConfigs: Record<string, string> = {}
  for (const entry of agent.tools) {
    toolConfigs[entry.tool] = JSON.stringify(entry.config_override ?? {})
  }
  return {
    id: agent.id,
    name: agent.name,
    parent: agent.parent ?? '',
    model: agent.model ?? '',
    profile_md: agent.profile_md,
    playbook_md: agent.playbook_md ?? '',
    variables: JSON.stringify(agent.variables ?? {}, null, 2),
    routing_keywords: agent.routing_keywords,
    max_iterations: agent.max_iterations.toString(),
    max_tokens_per_day: agent.max_tokens_per_day?.toString() ?? '',
    heartbeat_cron: agent.heartbeat_cron ?? '',
    heartbeat_enabled: agent.heartbeat_enabled,
    reflection_enabled: agent.reflection_enabled,
    pre_search: agent.pre_search,
    output_schema: JSON.stringify(agent.output_schema ?? {}, null, 2),
    prompts: agent.prompts.map((prompt) => ({ type: prompt.type, content: prompt.content })),
    tools: agent.tools.map((entry) => entry.tool),
    toolConfigs,
    skills: agent.skills,
    collections: agent.collections,
  }
}

/** Depth of each agent in the parent chain, for indented tree rendering. */
function computeDepths(agents: Agent[]): Map<string, number> {
  const byName = new Map(agents.map((agent) => [agent.name, agent]))
  const depths = new Map<string, number>()
  const depthOf = (agent: Agent, seen: Set<string>): number => {
    if (depths.has(agent.id)) return depths.get(agent.id)!
    if (!agent.parent || seen.has(agent.name)) return 0
    const parent = byName.get(agent.parent)
    const depth = parent ? depthOf(parent, new Set(seen).add(agent.name)) + 1 : 0
    depths.set(agent.id, depth)
    return depth
  }
  for (const agent of agents) depths.set(agent.id, depthOf(agent, new Set()))
  return depths
}

export default function AgentsPage() {
  const { t } = useT()
  const queryClient = useQueryClient()
  const agents = useQuery({
    queryKey: ['agents'],
    queryFn: () => api.get<Agent[]>('/api/v1/admin/agents'),
  })
  const tools = useQuery({
    queryKey: ['tools'],
    queryFn: () => api.get<ToolDef[]>('/api/v1/admin/tools'),
  })
  const skills = useQuery({
    queryKey: ['skills'],
    queryFn: () => api.get<Skill[]>('/api/v1/admin/skills'),
  })
  const collections = useQuery({
    queryKey: ['collections'],
    queryFn: () => api.get<Collection[]>('/api/v1/admin/collections'),
  })
  const models = useQuery({
    queryKey: ['models'],
    queryFn: () => api.get<Model[]>('/api/v1/admin/models'),
  })

  const [form, setForm] = useState<AgentForm | null>(null)
  const [tab, setTab] = useState('basics')
  const [versionsFor, setVersionsFor] = useState<Agent | null>(null)
  const [memoryFor, setMemoryFor] = useState<Agent | null>(null)
  const [configFor, setConfigFor] = useState<string | null>(null)
  const [info, setInfo] = useState<string | null>(null)
  const [reflectAgent, setReflectAgent] = useState<Agent | null>(null)
  const [reflectResult, setReflectResult] = useState<ReflectResult | null>(null)
  const [governanceOpen, setGovernanceOpen] = useState(false)
  const invalidate = () => void queryClient.invalidateQueries({ queryKey: ['agents'] })

  const depths = useMemo(() => computeDepths(agents.data ?? []), [agents.data])

  const toolItems: AssignableItem[] = (tools.data ?? [])
    .filter((tool) => tool.active)
    .map((tool) => ({
      id: tool.name,
      label: tool.name,
      hint: tool.description,
      badge: tool.kind,
      tone: tool.kind === 'mcp' ? 'amber' : 'slate',
    }))
  const skillItems: AssignableItem[] = (skills.data ?? [])
    .filter((skill) => skill.active)
    .map((skill) => ({ id: skill.name, label: skill.name, hint: skill.description }))
  const collectionItems: AssignableItem[] = (collections.data ?? [])
    .filter((collection) => collection.active)
    .map((collection) => ({
      id: collection.name,
      label: collection.name,
      hint: `${collection.embedder_plugin} · dim ${collection.embedding_dim}`,
    }))

  const openForm = (next: AgentForm) => {
    setForm(next)
    setTab('basics')
  }

  const save = useMutation({
    mutationFn: () => {
      if (!form) return Promise.resolve(undefined)
      const body = {
        parent: form.parent || null,
        model: form.model || null,
        profile_md: form.profile_md,
        playbook_md: form.playbook_md || null,
        variables: parseJson(form.variables, {}),
        routing_keywords: form.routing_keywords,
        max_iterations: Number(form.max_iterations),
        max_tokens_per_day: form.max_tokens_per_day ? Number(form.max_tokens_per_day) : null,
        heartbeat_cron: form.heartbeat_cron || null,
        heartbeat_enabled: form.heartbeat_enabled,
        reflection_enabled: form.reflection_enabled,
        pre_search: form.pre_search,
        output_schema: parseJson(form.output_schema, {}),
        prompts: form.prompts.map((prompt, index) => ({ ...prompt, order_index: index })),
        tools: form.tools.map((tool) => ({
          tool,
          config_override: parseJson(form.toolConfigs[tool] ?? '{}', {}),
        })),
        skills: form.skills,
        collections: form.collections,
      }
      return form.id
        ? api.put(`/api/v1/admin/agents/${form.id}`, body)
        : api.post('/api/v1/admin/agents', { name: form.name, ...body })
    },
    onSuccess: () => {
      invalidate()
      setForm(null)
    },
  })
  const remove = useMutation({
    mutationFn: (id: string) => api.del(`/api/v1/admin/agents/${id}`),
    onSuccess: invalidate,
  })
  const heartbeat = useMutation({
    mutationFn: (name: string) =>
      api.post<Record<string, unknown>>(`/api/v1/admin/heartbeat/${name}/run`),
    onSuccess: (result) => setInfo(`Heartbeat: ${JSON.stringify(result)}`),
  })
  const reflect = useMutation({
    mutationFn: (agent: Agent) =>
      api.post<ReflectResult>(`/api/v1/admin/agents/${agent.id}/reflect`),
    onSuccess: (result) => setReflectResult(result ?? null),
  })
  const applySuggestion = useMutation({
    mutationFn: (id: string) => api.post(`/api/v1/admin/agents/${id}/apply-suggestion`),
    onSuccess: () => {
      invalidate()
      setReflectResult(null)
      setReflectAgent(null)
    },
  })
  const telemetry = useQuery({
    queryKey: ['agent-telemetry'],
    queryFn: () => api.get<AgentTelemetry>('/api/v1/admin/agents/telemetry'),
    enabled: governanceOpen,
  })
  const hygiene = useQuery({
    queryKey: ['agent-hygiene'],
    queryFn: () => api.get<AgentHygiene>('/api/v1/admin/agents/hygiene'),
    enabled: governanceOpen,
  })

  const versions = useQuery({
    queryKey: ['agent-versions', versionsFor?.id],
    queryFn: () => api.get<VersionInfo[]>(`/api/v1/admin/agents/${versionsFor?.id}/versions`),
    enabled: versionsFor !== null,
  })
  const restore = useMutation({
    mutationFn: (version: number) =>
      api.post(`/api/v1/admin/agents/${versionsFor?.id}/versions/${version}/restore`),
    onSuccess: () => {
      invalidate()
      void queryClient.invalidateQueries({ queryKey: ['agent-versions'] })
    },
  })

  const memory = useQuery({
    queryKey: ['agent-memory', memoryFor?.id],
    queryFn: () => api.get<MemoryEntry[]>(`/api/v1/admin/agents/${memoryFor?.id}/memory`),
    enabled: memoryFor !== null,
  })
  const deleteMemory = useMutation({
    mutationFn: (entryId: string) =>
      api.del(`/api/v1/admin/agents/${memoryFor?.id}/memory/${entryId}`),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['agent-memory'] }),
  })
  // Right to be forgotten: a person who leaves would otherwise remain in the prompt (ADR-024).
  const forgetOwner = useMutation({
    mutationFn: (owner: string) =>
      api.del(
        `/api/v1/admin/agents/${memoryFor?.id}/memory?owner=${encodeURIComponent(owner)}`
      ),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['agent-memory'] }),
  })

  const set = (patch: Partial<AgentForm>) =>
    setForm((current) => (current ? { ...current, ...patch } : current))

  const setPrompt = (index: number, patch: Partial<PromptItem>) =>
    set({
      prompts: form!.prompts.map((prompt, i) => (i === index ? { ...prompt, ...patch } : prompt)),
    })
  const movePrompt = (index: number, delta: number) => {
    const next = [...form!.prompts]
    const target = index + delta
    const moved = next[index]
    const swapped = next[target]
    if (!moved || !swapped) return
    next[index] = swapped
    next[target] = moved
    set({ prompts: next })
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold">{t('agents.title')}</h1>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={() => setGovernanceOpen(true)}>
            Governance
          </Button>
          <Button onClick={() => openForm({ ...EMPTY })}>{t('agents.new')}</Button>
        </div>
      </div>
      {info && <p className="text-sm text-indigo-700">{info}</p>}
      <Card>
        <DataTable<Agent>
          data={agents.data ?? []}
          columns={[
            {
              header: t('common.name'),
              cell: ({ row }) => (
                <span style={{ paddingLeft: `${(depths.get(row.original.id) ?? 0) * 1.25}rem` }}>
                  {(depths.get(row.original.id) ?? 0) > 0 && (
                    <span className="text-slate-300">↳ </span>
                  )}
                  <span className="font-medium">{row.original.name}</span>
                </span>
              ),
            },
            { header: t('agents.model'), cell: ({ row }) => row.original.model ?? '—' },
            {
              header: t('agents.extensions'),
              cell: ({ row }) => (
                <div className="flex flex-wrap gap-1">
                  {row.original.tools.length > 0 && (
                    <Badge tone="indigo">{t('agents.nTools', { count: row.original.tools.length })}</Badge>
                  )}
                  {row.original.skills.length > 0 && (
                    <Badge tone="green">{t('agents.nSkills', { count: row.original.skills.length })}</Badge>
                  )}
                  {row.original.collections.length > 0 && (
                    <Badge tone="amber">{t('agents.nKnowledge', { count: row.original.collections.length })}</Badge>
                  )}
                  {row.original.tools.length === 0 &&
                    row.original.skills.length === 0 &&
                    row.original.collections.length === 0 && (
                      <span className="text-xs text-slate-400">—</span>
                    )}
                </div>
              ),
            },
            {
              header: 'Heartbeat',
              cell: ({ row }) =>
                row.original.heartbeat_enabled ? (
                  <Badge tone="green">{row.original.heartbeat_cron}</Badge>
                ) : (
                  <Badge>{t('agents.off')}</Badge>
                ),
            },
            {
              header: '',
              id: 'actions',
              cell: ({ row }) => (
                <div className="flex flex-wrap gap-1">
                  <Button variant="secondary" onClick={() => openForm(toForm(row.original))}>
                    {t('common.edit')}
                  </Button>
                  <Button variant="ghost" onClick={() => setVersionsFor(row.original)}>
                    {t('agents.versions')}
                  </Button>
                  <Button variant="ghost" onClick={() => setMemoryFor(row.original)}>
                    {t('agents.memory')}
                  </Button>
                  <Button variant="ghost" onClick={() => heartbeat.mutate(row.original.name)}>
                    Heartbeat
                  </Button>
                  <Button
                    variant="ghost"
                    onClick={() => {
                      setReflectResult(null)
                      setReflectAgent(row.original)
                      reflect.mutate(row.original)
                    }}
                  >
                    {t('agents.reflection')}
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
        title={form?.id ? t('agents.titleFor', { name: form.name }) : t('agents.new')}
        open={form !== null}
        onClose={() => setForm(null)}
        wide
      >
        {form && (
          <div>
            <TabBar
              tabs={TABS}
              labels={{
                basics: t('agents.tab.basics'),
                extensions: t('agents.extensions'),
                prompts: 'Prompts',
              }}
              active={tab}
              onChange={setTab}
            />

            {tab === 'basics' && (
              <div className="grid grid-cols-2 gap-3">
                {!form.id && (
                  <Field label={t('common.name')}>
                    <Input value={form.name} onChange={(event) => set({ name: event.target.value })} />
                  </Field>
                )}
                <Field label={t('agents.parent')}>
                  <Select value={form.parent} onChange={(event) => set({ parent: event.target.value })}>
                    <option value="">{t('agents.rootOption')}</option>
                    {(agents.data ?? [])
                      .filter((agent) => agent.name !== form.name)
                      .map((agent) => (
                        <option key={agent.id} value={agent.name}>
                          {agent.name}
                        </option>
                      ))}
                  </Select>
                </Field>
                <Field label={t('agents.model')}>
                  <Select value={form.model} onChange={(event) => set({ model: event.target.value })}>
                    <option value="">{t('agents.inheritOption')}</option>
                    {(models.data ?? [])
                      .filter((model) => model.active)
                      .map((model) => (
                        <option key={model.id} value={model.name}>
                          {model.name}
                        </option>
                      ))}
                  </Select>
                </Field>
                <Field label={t('agents.maxIterations')}>
                  <Input
                    value={form.max_iterations}
                    onChange={(event) => set({ max_iterations: event.target.value })}
                  />
                </Field>
                <Field label={t('agents.tokenBudget')}>
                  <Input
                    value={form.max_tokens_per_day}
                    onChange={(event) => set({ max_tokens_per_day: event.target.value })}
                  />
                </Field>
                <Field label={t('agents.heartbeatCron')}>
                  <Input
                    value={form.heartbeat_cron}
                    onChange={(event) => set({ heartbeat_cron: event.target.value })}
                  />
                </Field>
                <div className="col-span-2 flex items-center gap-4 text-sm">
                  <Checkbox
                    label="Heartbeat"
                    checked={form.heartbeat_enabled}
                    onChange={(checked) => set({ heartbeat_enabled: checked })}
                  />
                  <Checkbox
                    label={t('agents.reflection')}
                    checked={form.reflection_enabled}
                    onChange={(checked) => set({ reflection_enabled: checked })}
                  />
                  <Checkbox
                    label={t('agents.preSearch')}
                    checked={form.pre_search}
                    onChange={(checked) => set({ pre_search: checked })}
                  />
                </div>
                <div className="col-span-2">
                  <Field label={t('agents.routingKeywords')}>
                    <TagInput
                      values={form.routing_keywords}
                      onChange={(next) => set({ routing_keywords: next })}
                    />
                  </Field>
                </div>
                <div className="col-span-2">
                  <Field label={t('agents.profile')}>
                    <TextArea
                      mono={false}
                      rows={2}
                      value={form.profile_md}
                      onChange={(event) => set({ profile_md: event.target.value })}
                    />
                  </Field>
                </div>
                <div className="col-span-2">
                  <Field label={t('agents.playbook')}>
                    <TextArea
                      mono={false}
                      rows={4}
                      value={form.playbook_md}
                      onChange={(event) => set({ playbook_md: event.target.value })}
                    />
                  </Field>
                  <JsonField
                    label={t('agents.variables')}
                    value={form.variables}
                    onChange={(raw) => set({ variables: raw })}
                    rows={2}
                  />
                  <JsonField
                    label={t('agents.outputSchema')}
                    value={form.output_schema}
                    onChange={(raw) => set({ output_schema: raw })}
                    rows={2}
                  />
                </div>
              </div>
            )}

            {tab === 'extensions' && (
              <div className="space-y-4">
                <AssignmentBoard
                  label="Tools"
                  available={toolItems}
                  assigned={form.tools}
                  onChange={(next) => set({ tools: next })}
                  emptyAvailable={t('agents.noTools')}
                  detail={(id) => (
                    <div>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setConfigFor(configFor === id ? null : id)}
                      >
                        {configFor === id ? '▾ Config' : '▸ Config'}
                      </Button>
                      {configFor === id && (
                        <JsonField
                          label=""
                          value={form.toolConfigs[id] ?? '{}'}
                          onChange={(raw) =>
                            set({ toolConfigs: { ...form.toolConfigs, [id]: raw } })
                          }
                          rows={2}
                        />
                      )}
                    </div>
                  )}
                />
                <AssignmentBoard
                  label="Skills"
                  available={skillItems}
                  assigned={form.skills}
                  onChange={(next) => set({ skills: next })}
                  emptyAvailable={t('agents.noSkills')}
                />
                <AssignmentBoard
                  label={t('agents.knowledgeCollections')}
                  available={collectionItems}
                  assigned={form.collections}
                  onChange={(next) => set({ collections: next })}
                  emptyAvailable={t('agents.noCollections')}
                />
              </div>
            )}

            {tab === 'prompts' && (
              <div className="space-y-2">
                {form.prompts.length === 0 && (
                  <p className="text-sm text-slate-400">{t('agents.noPrompts')}</p>
                )}
                {form.prompts.map((prompt, index) => (
                  <div key={index} className="rounded-md border border-slate-200 p-2">
                    <div className="mb-1 flex items-center gap-2">
                      <Select
                        value={prompt.type}
                        onChange={(event) => setPrompt(index, { type: event.target.value })}
                      >
                        {PROMPT_TYPES.map((type) => (
                          <option key={type} value={type}>
                            {type}
                          </option>
                        ))}
                      </Select>
                      <div className="ml-auto flex gap-1">
                        <Button variant="ghost" onClick={() => movePrompt(index, -1)}>
                          ↑
                        </Button>
                        <Button variant="ghost" onClick={() => movePrompt(index, 1)}>
                          ↓
                        </Button>
                        <Button
                          variant="danger"
                          onClick={() =>
                            set({ prompts: form.prompts.filter((_, i) => i !== index) })
                          }
                        >
                          ✕
                        </Button>
                      </div>
                    </div>
                    <TextArea
                      rows={3}
                      value={prompt.content}
                      onChange={(event) => setPrompt(index, { content: event.target.value })}
                    />
                  </div>
                ))}
                <Button
                  variant="secondary"
                  onClick={() => set({ prompts: [...form.prompts, { type: 'system', content: '' }] })}
                >
                  + Prompt
                </Button>
              </div>
            )}

            <div className="mt-4 border-t border-slate-200 pt-3">
              <Button onClick={() => save.mutate()} disabled={save.isPending}>
                {t('agents.saveSnapshot')}
              </Button>
              <ErrorText error={save.error} />
            </div>
          </div>
        )}
      </Modal>

      <Modal
        title={t('agents.versionsFor', { name: versionsFor?.name ?? '' })}
        open={versionsFor !== null}
        onClose={() => setVersionsFor(null)}
      >
        <DataTable<VersionInfo>
          data={versions.data ?? []}
          columns={[
            { header: t('agents.version'), accessorKey: 'version' },
            { header: t('agents.by'), cell: ({ row }) => row.original.created_by ?? '—' },
            { header: t('agents.time'), cell: ({ row }) => row.original.created_at ?? '—' },
            {
              header: '',
              id: 'actions',
              cell: ({ row }) => (
                <Button variant="secondary" onClick={() => restore.mutate(row.original.version)}>
                  {t('agents.restore')}
                </Button>
              ),
            },
          ]}
        />
      </Modal>

      <Modal
        title={t('agents.memoryFor', { name: memoryFor?.name ?? '' })}
        open={memoryFor !== null}
        onClose={() => setMemoryFor(null)}
      >
        <DataTable<MemoryEntry>
          data={memory.data ?? []}
          columns={[
            { header: t('agents.kind'), cell: ({ row }) => <Badge>{row.original.kind}</Badge> },
            {
              // Whom does the memory belong to? Without this column the administration sees one pot where
              // in truth there is one per person — and when in doubt deletes the wrong one (ADR-024).
              header: t('agents.owner'),
              id: 'owner',
              cell: ({ row }) =>
                row.original.owner ? (
                  <Badge>{row.original.owner}</Badge>
                ) : (
                  <span className="text-slate-500">{t('agents.agentWide')}</span>
                ),
            },
            { header: t('agents.content'), accessorKey: 'content' },
            {
              header: '',
              id: 'actions',
              cell: ({ row }) => (
                <div className="flex gap-2">
                  <Button variant="danger" onClick={() => deleteMemory.mutate(row.original.id)}>
                    {t('common.delete')}
                  </Button>
                  {row.original.owner && (
                    <Button
                      variant="danger"
                      onClick={() => forgetOwner.mutate(row.original.owner as string)}
                    >
                      {t('agents.allFrom', { owner: row.original.owner })}
                    </Button>
                  )}
                </div>
              ),
            },
          ]}
        />
      </Modal>

      <Modal
        title={t('agents.reflectionFor', { name: reflectAgent?.name ?? '' })}
        open={reflectAgent !== null}
        onClose={() => {
          setReflectAgent(null)
          setReflectResult(null)
        }}
        wide
      >
        {reflect.isPending && <p className="text-sm text-slate-500">{t('agents.reflecting')}</p>}
        <ErrorText error={reflect.error} />
        {reflectResult && (
          <div className="space-y-3">
            <p className="text-sm text-slate-500">
              {t('agents.runsConsidered', { count: reflectResult.runs_considered })}
            </p>
            {reflectResult.message && <p className="text-sm">{reflectResult.message}</p>}
            {reflectResult.reflection && (
              <Field label={t('agents.reflection')}>
                <TextArea mono={false} rows={4} value={reflectResult.reflection} readOnly />
              </Field>
            )}
            {reflectResult.suggestion && (
              <>
                <Field label={t('agents.suggestedPlaybook')}>
                  <TextArea mono={false} rows={6} value={reflectResult.suggestion} readOnly />
                </Field>
                <Button
                  onClick={() => reflectAgent && applySuggestion.mutate(reflectAgent.id)}
                  disabled={applySuggestion.isPending}
                >
                  {t('agents.applySuggestion')}
                </Button>
                <ErrorText error={applySuggestion.error} />
              </>
            )}
          </div>
        )}
      </Modal>

      <Modal
        title={t('agents.governance.title')}
        open={governanceOpen}
        onClose={() => setGovernanceOpen(false)}
        wide
      >
        <div className="space-y-4">
          <div>
            <h3 className="mb-2 text-sm font-semibold text-slate-700">{t('agents.governance.telemetry')}</h3>
            {(telemetry.data?.alerts.length ?? 0) > 0 && (
              <div className="mb-2 space-y-1">
                {telemetry.data?.alerts.map((alert, index) => (
                  <p key={index} className="text-sm text-red-600">
                    {t('agents.governance.alert', {
                      agent: alert.agent,
                      rate: (alert.error_rate * 100).toFixed(0),
                      runs: alert.runs,
                    })}
                  </p>
                ))}
              </div>
            )}
            <DataTable<AgentTelemetryRow>
              data={telemetry.data?.agents ?? []}
              emptyText={t('agents.governance.noRuns')}
              columns={[
                { header: 'Agent', accessorKey: 'agent' },
                { header: t('agents.governance.runs'), accessorKey: 'runs' },
                { header: t('agents.governance.errors'), accessorKey: 'errors' },
                {
                  header: t('agents.governance.errorRate'),
                  id: 'error_rate',
                  cell: ({ row }) => `${(row.original.error_rate * 100).toFixed(0)}%`,
                },
                { header: t('agents.governance.avgDuration'), accessorKey: 'avg_duration_ms' },
              ]}
            />
          </div>
          <div>
            <h3 className="mb-2 text-sm font-semibold text-slate-700">
              {t('agents.governance.hygiene', { count: hygiene.data?.agent_count ?? 0 })}
            </h3>
            {(hygiene.data?.issues.length ?? 0) === 0 ? (
              <p className="text-sm text-slate-500">{t('agents.governance.noIssues')}</p>
            ) : (
              <ul className="space-y-1 text-sm">
                {hygiene.data?.issues.map((issue, index) => (
                  <li key={index} className="flex items-center gap-2">
                    <Badge tone="amber">{issue.type}</Badge>
                    <span>
                      {issue.agent ?? issue.agents?.join(', ') ?? issue.keyword}
                      {issue.similarity != null &&
                        t('agents.governance.similarity', { percent: (issue.similarity * 100).toFixed(0) })}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </Modal>
    </div>
  )
}
