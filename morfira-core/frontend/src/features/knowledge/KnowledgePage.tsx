import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'

import { api, authHeaders, withBase } from '../../lib/api'
import { useT } from '../../lib/i18n'
import type { Collection, DocumentInfo, Rule, Source } from '../../lib/types'
import { DataTable } from '../ui/DataTable'
import { JsonField, parseJson } from '../ui/JsonField'
import { Badge, Button, Card, ErrorText, Field, FileInput, Input, Modal, Select, TabBar } from '../ui/primitives'

function CollectionsTab() {
  const { t } = useT()
  const queryClient = useQueryClient()
  const collections = useQuery({
    queryKey: ['collections'],
    queryFn: () => api.get<Collection[]>('/api/v1/admin/collections'),
  })
  const [form, setForm] = useState<{
    name: string
    embedder_plugin: string
    embedding_dim: string
    chunk_size: string
    chunk_overlap: string
    embedder_options: string
  } | null>(null)
  const save = useMutation({
    mutationFn: () =>
      api.post('/api/v1/admin/collections', {
        name: form?.name,
        embedder_plugin: form?.embedder_plugin,
        embedding_dim: Number(form?.embedding_dim),
        chunk_size: Number(form?.chunk_size),
        chunk_overlap: Number(form?.chunk_overlap),
        embedder_options: parseJson(form?.embedder_options ?? '{}', {}),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['collections'] })
      setForm(null)
    },
  })
  const remove = useMutation({
    mutationFn: (id: string) => api.del(`/api/v1/admin/collections/${id}`),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['collections'] }),
  })
  return (
    <Card
      actions={
        <Button
          onClick={() =>
            setForm({
              name: '',
              embedder_plugin: 'litellm_embeddings',
              embedding_dim: '1536',
              chunk_size: '512',
              chunk_overlap: '50',
              embedder_options: '{"model": "text-embedding-3-small"}',
            })
          }
        >
          {t('knowledge.newCollection')}
        </Button>
      }
    >
      <DataTable<Collection>
        data={collections.data ?? []}
        columns={[
          { header: t('common.name'), accessorKey: 'name' },
          { header: 'Embedder', accessorKey: 'embedder_plugin' },
          { header: t('knowledge.dimension'), accessorKey: 'embedding_dim' },
          { header: t('knowledge.chunkSize'), accessorKey: 'chunk_size' },
          {
            header: '',
            id: 'actions',
            cell: ({ row }) => (
              <Button variant="danger" onClick={() => remove.mutate(row.original.id)}>
                {t('common.delete')}
              </Button>
            ),
          },
        ]}
      />
      <Modal title={t('knowledge.newCollection')} open={form !== null} onClose={() => setForm(null)}>
        {form && (
          <div className="space-y-3">
            <Field label={t('common.name')}>
              <Input
                value={form.name}
                onChange={(event) => setForm({ ...form, name: event.target.value })}
              />
            </Field>
            <Field label={t('knowledge.embedderPlugin')}>
              <Input
                value={form.embedder_plugin}
                onChange={(event) => setForm({ ...form, embedder_plugin: event.target.value })}
              />
            </Field>
            <Field label={t('knowledge.embeddingDim')}>
              <Input
                value={form.embedding_dim}
                onChange={(event) => setForm({ ...form, embedding_dim: event.target.value })}
              />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('knowledge.chunkSizeChars')}>
                <Input
                  type="number"
                  value={form.chunk_size}
                  onChange={(event) => setForm({ ...form, chunk_size: event.target.value })}
                />
              </Field>
              <Field label={t('knowledge.chunkOverlapChars')}>
                <Input
                  type="number"
                  value={form.chunk_overlap}
                  onChange={(event) => setForm({ ...form, chunk_overlap: event.target.value })}
                />
              </Field>
            </div>
            <JsonField
              label={t('knowledge.embedderOptions')}
              value={form.embedder_options}
              onChange={(raw) => setForm({ ...form, embedder_options: raw })}
              rows={2}
            />
            <Button onClick={() => save.mutate()}>{t('common.create')}</Button>
            <ErrorText error={save.error} />
          </div>
        )}
      </Modal>
    </Card>
  )
}

function DocumentsTab() {
  const { t } = useT()
  const queryClient = useQueryClient()
  const collections = useQuery({
    queryKey: ['collections'],
    queryFn: () => api.get<Collection[]>('/api/v1/admin/collections'),
  })
  const [selected, setSelected] = useState('')
  const collection = selected || collections.data?.[0]?.name || ''
  const documents = useQuery({
    queryKey: ['documents', collection],
    queryFn: () => api.get<DocumentInfo[]>(`/api/v1/documents?collection=${collection}`),
    enabled: collection !== '',
  })
  const fileRef = useRef<HTMLInputElement>(null)
  const [uploadError, setUploadError] = useState<string | null>(null)
  const upload = async () => {
    const file = fileRef.current?.files?.[0]
    if (!file || !collection) return
    const form = new FormData()
    form.append('file', file)
    form.append('collection', collection)
    const response = await fetch(withBase('/api/v1/ingestion/upload'), {
      method: 'POST',
      headers: authHeaders(),
      body: form,
    })
    const data = await response.json()
    setUploadError(response.ok ? null : (data.message ?? t('knowledge.uploadFailed')))
    void queryClient.invalidateQueries({ queryKey: ['documents'] })
  }
  const remove = useMutation({
    mutationFn: (id: string) => api.del(`/api/v1/documents/${id}`),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['documents'] }),
  })
  return (
    <Card>
      <div className="mb-3 flex items-end gap-3">
        <Field label="Collection">
          <Select value={collection} onChange={(event) => setSelected(event.target.value)}>
            {(collections.data ?? []).map((item) => (
              <option key={item.id} value={item.name}>
                {item.name}
              </option>
            ))}
          </Select>
        </Field>
        <FileInput ref={fileRef} />
        <Button onClick={() => void upload()}>{t('knowledge.upload')}</Button>
      </div>
      <ErrorText error={uploadError} />
      <DataTable<DocumentInfo>
        data={documents.data ?? []}
        columns={[
          { header: t('knowledge.file'), accessorKey: 'uri' },
          {
            header: t('common.status'),
            cell: ({ row }) => (
              <Badge tone={row.original.status === 'processed' ? 'green' : 'red'}>
                {row.original.status}
              </Badge>
            ),
          },
          { header: 'Chunks', accessorKey: 'chunk_count' },
          {
            header: t('knowledge.error'),
            cell: ({ row }) => <span className="text-xs text-red-600">{row.original.error}</span>,
          },
          {
            header: '',
            id: 'actions',
            cell: ({ row }) => (
              <Button variant="danger" onClick={() => remove.mutate(row.original.id)}>
                {t('common.delete')}
              </Button>
            ),
          },
        ]}
      />
    </Card>
  )
}

function SourcesTab() {
  const { t } = useT()
  const queryClient = useQueryClient()
  const sources = useQuery({
    queryKey: ['sources'],
    queryFn: () => api.get<Source[]>('/api/v1/admin/sources'),
  })
  const [form, setForm] = useState<{
    name: string
    collection: string
    plugin: string
    config: string
    secret: string
    sync_interval_minutes: string
  } | null>(null)
  const invalidate = () => void queryClient.invalidateQueries({ queryKey: ['sources'] })
  const save = useMutation({
    mutationFn: () =>
      api.post('/api/v1/admin/sources', {
        name: form?.name,
        collection: form?.collection,
        plugin: form?.plugin,
        config: parseJson(form?.config ?? '{}', {}),
        sync_interval_minutes: form?.sync_interval_minutes
          ? Number(form.sync_interval_minutes)
          : null,
        ...(form?.secret?.trim() ? { secret: parseJson(form.secret, {}) } : {}),
      }),
    onSuccess: () => {
      invalidate()
      setForm(null)
    },
  })
  const sync = useMutation({
    mutationFn: (id: string) => api.post(`/api/v1/sync/${id}`),
    onSuccess: invalidate,
  })
  const remove = useMutation({
    mutationFn: (id: string) => api.del(`/api/v1/admin/sources/${id}`),
    onSuccess: invalidate,
  })
  return (
    <Card
      actions={
        <Button
          onClick={() =>
            setForm({
              name: '',
              collection: '',
              plugin: 'filesystem_scan',
              config: '{"path": "/data/docs"}',
              secret: '',
              sync_interval_minutes: '',
            })
          }
        >
          {t('knowledge.newSource')}
        </Button>
      }
    >
      <DataTable<Source>
        data={sources.data ?? []}
        columns={[
          { header: t('common.name'), accessorKey: 'name' },
          { header: 'Plugin', accessorKey: 'plugin' },
          {
            header: t('knowledge.credentials'),
            id: 'secret',
            cell: ({ row }) =>
              row.original.has_secret ? <Badge tone="green">{t('knowledge.set')}</Badge> : <Badge>—</Badge>,
          },
          { header: t('knowledge.lastSync'), cell: ({ row }) => row.original.last_sync ?? '—' },
          {
            header: '',
            id: 'actions',
            cell: ({ row }) => (
              <div className="flex gap-1">
                <Button variant="secondary" onClick={() => sync.mutate(row.original.id)}>
                  Sync
                </Button>
                <Button variant="danger" onClick={() => remove.mutate(row.original.id)}>
                  {t('common.delete')}
                </Button>
              </div>
            ),
          },
        ]}
      />
      <Modal title={t('knowledge.newSource')} open={form !== null} onClose={() => setForm(null)}>
        {form && (
          <div className="space-y-3">
            <Field label={t('common.name')}>
              <Input
                value={form.name}
                onChange={(event) => setForm({ ...form, name: event.target.value })}
              />
            </Field>
            <Field label={t('knowledge.collectionName')}>
              <Input
                value={form.collection}
                onChange={(event) => setForm({ ...form, collection: event.target.value })}
              />
            </Field>
            <Field label="Plugin">
              <Input
                value={form.plugin}
                onChange={(event) => setForm({ ...form, plugin: event.target.value })}
              />
            </Field>
            <JsonField
              label={t('knowledge.configJson')}
              value={form.config}
              onChange={(raw) => setForm({ ...form, config: raw })}
              rows={3}
            />
            <JsonField
              label={t('knowledge.credentialsField')}
              value={form.secret}
              onChange={(raw) => setForm({ ...form, secret: raw })}
              rows={2}
            />
            <Field label={t('knowledge.syncInterval')}>
              <Input
                value={form.sync_interval_minutes}
                onChange={(event) =>
                  setForm({ ...form, sync_interval_minutes: event.target.value })
                }
              />
            </Field>
            <Button onClick={() => save.mutate()}>{t('common.create')}</Button>
            <ErrorText error={save.error} />
          </div>
        )}
      </Modal>
    </Card>
  )
}

function RulesTab() {
  const { t } = useT()
  const queryClient = useQueryClient()
  const rules = useQuery({
    queryKey: ['rules'],
    queryFn: () => api.get<Rule[]>('/api/v1/admin/rules'),
  })
  const [form, setForm] = useState<{
    name: string
    action: string
    match: string
    params: string
  } | null>(null)
  const save = useMutation({
    mutationFn: () =>
      api.post('/api/v1/admin/rules', {
        name: form?.name,
        action: form?.action,
        match: parseJson(form?.match ?? '{}', {}),
        params: parseJson(form?.params ?? '{}', {}),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['rules'] })
      setForm(null)
    },
  })
  const remove = useMutation({
    mutationFn: (id: string) => api.del(`/api/v1/admin/rules/${id}`),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['rules'] }),
  })
  return (
    <Card
      actions={
        <Button onClick={() => setForm({ name: '', action: 'filter', match: '{}', params: '{}' })}>
          {t('knowledge.newRule')}
        </Button>
      }
    >
      <DataTable<Rule>
        data={rules.data ?? []}
        columns={[
          { header: t('common.name'), accessorKey: 'name' },
          { header: t('knowledge.action'), cell: ({ row }) => <Badge tone="indigo">{row.original.action}</Badge> },
          { header: 'Match', cell: ({ row }) => JSON.stringify(row.original.match) },
          { header: t('knowledge.params'), cell: ({ row }) => JSON.stringify(row.original.params) },
          {
            header: '',
            id: 'actions',
            cell: ({ row }) => (
              <Button variant="danger" onClick={() => remove.mutate(row.original.id)}>
                {t('common.delete')}
              </Button>
            ),
          },
        ]}
      />
      <Modal title={t('knowledge.newRule')} open={form !== null} onClose={() => setForm(null)}>
        {form && (
          <div className="space-y-3">
            <Field label={t('common.name')}>
              <Input
                value={form.name}
                onChange={(event) => setForm({ ...form, name: event.target.value })}
              />
            </Field>
            <Field label={t('knowledge.action')}>
              <Select
                value={form.action}
                onChange={(event) => setForm({ ...form, action: event.target.value })}
              >
                <option value="filter">filter</option>
                <option value="enrich">enrich</option>
                <option value="weight">weight</option>
              </Select>
            </Field>
            <JsonField
              label={t('knowledge.matchField')}
              value={form.match}
              onChange={(raw) => setForm({ ...form, match: raw })}
              rows={2}
            />
            <JsonField
              label={t('knowledge.paramsJson')}
              value={form.params}
              onChange={(raw) => setForm({ ...form, params: raw })}
              rows={2}
            />
            <Button onClick={() => save.mutate()}>{t('common.create')}</Button>
            <ErrorText error={save.error} />
          </div>
        )}
      </Modal>
    </Card>
  )
}

interface RetrievalHit {
  title: string
  uri: string
  distance: number
  score: number
  weight: number
  content: string
}

function RetrievalTab() {
  const { t } = useT()
  const collections = useQuery({
    queryKey: ['collections'],
    queryFn: () => api.get<Collection[]>('/api/v1/admin/collections'),
  })
  const [selected, setSelected] = useState('')
  const [query, setQuery] = useState('')
  const collection = selected || collections.data?.[0]?.name || ''
  const run = useMutation({
    mutationFn: () =>
      api.post<{ hits: RetrievalHit[] }>('/api/v1/admin/retrieval-test', {
        collection,
        query,
      }),
  })
  return (
    <Card title={t('knowledge.retrieval.title')}>
      <div className="mb-3 flex items-end gap-2">
        <Field label="Collection">
          <Select value={collection} onChange={(event) => setSelected(event.target.value)}>
            {(collections.data ?? []).map((item) => (
              <option key={item.id} value={item.name}>
                {item.name}
              </option>
            ))}
          </Select>
        </Field>
        <div className="flex-1">
          <Field label={t('knowledge.retrieval.query')}>
            <Input value={query} onChange={(event) => setQuery(event.target.value)} />
          </Field>
        </div>
        <Button onClick={() => run.mutate()} disabled={run.isPending || !query.trim()}>
          {t('knowledge.retrieval.search')}
        </Button>
      </div>
      <ErrorText error={run.error} />
      <DataTable<RetrievalHit>
        data={run.data?.hits ?? []}
        emptyText={t('knowledge.retrieval.none')}
        columns={[
          { header: t('knowledge.retrieval.source'), accessorKey: 'uri' },
          { header: t('knowledge.retrieval.distance'), accessorKey: 'distance' },
          { header: 'Score', accessorKey: 'score' },
          { header: t('knowledge.retrieval.weight'), accessorKey: 'weight' },
          {
            header: t('knowledge.retrieval.content'),
            cell: ({ row }) => (
              <span className="text-xs text-slate-600">{row.original.content.slice(0, 200)}</span>
            ),
          },
        ]}
      />
    </Card>
  )
}

type VaultPreview = {
  new: { file: string; title: string; folder: string }[]
  changed: { file: string; title: string; added: number; removed: number; excerpt: string[] }[]
  unchanged: number
  only_in_knowledge: string[]
  /**
   * Files that are not UTF-8 — they are skipped, not imported.
   * Optional, because an older backend does not know the key: a missing field must not turn an
   * operator page white just because an extra piece of information is missing.
   */
  unreadable?: string[]
  /** The same messages as the import (ADR-075) — optional for the same reason. */
  skipped?: string[]
  not_imported?: string[]
  notices?: string[]
}
type VaultImport = {
  imported: number
  attachments: number
  skipped: string[]
  renamed: string[]
  /**
   * Title came from the frontmatter instead of the file name — a different cause than `renamed`.
   * Optional for the same reason as `VaultPreview.unreadable`.
   */
  retitled?: string[]
  /** Files that deliberately do not arrive, with the reason (ADR-075). Optional like `retitled`. */
  not_imported?: string[]
  /** Accepted material that changed in the process — embedded note → reference, Dataview. */
  notices?: string[]
}
type VaultExport = { exported: number; attachments: number; directory: string }

/**
 * Vault exchange (K12) — the **operator** side of Knowledge: write the existing data out as a folder of ordinary
 * .md files and bring it back. Writing happens in the "Knowledge" app; here is only
 * what an operator does and what an end user cannot.
 *
 * The import deliberately runs in two steps: first the preview, then the execution. What would be overwritten
 * should be seen beforehand — that is the difference between a tool and a trap.
 * A continuous reconciliation with Obsidian is explicitly not provided: after the move the
 * knowledge base is authoritative.
 */
function VaultTab() {
  const { t } = useT()
  const collections = useQuery({
    queryKey: ['collections'],
    queryFn: () => api.get<Collection[]>('/api/v1/admin/collections'),
  })
  const [selected, setSelected] = useState('')
  const [directory, setDirectory] = useState('')
  const collection = selected || collections.data?.[0]?.name || ''
  const body = { collection, directory }

  const exportVault = useMutation({
    mutationFn: () => api.post<VaultExport>('/api/v1/admin/notes/export', body),
  })
  const preview = useMutation({
    mutationFn: () => api.post<VaultPreview>('/api/v1/admin/notes/import/preview', body),
  })
  const importVault = useMutation({
    mutationFn: () => api.post<VaultImport>('/api/v1/admin/notes/import', body),
  })
  const ready = Boolean(collection && directory.trim())

  return (
    <div className="space-y-4">
      <Card title={t('knowledge.vault.title')}>
        <p className="mb-3 text-sm text-slate-600">
          {t('knowledge.vault.intro')}
        </p>
        <div className="flex items-end gap-2">
          <Field label="Collection">
            <Select value={collection} onChange={(event) => setSelected(event.target.value)}>
              {(collections.data ?? []).map((item) => (
                <option key={item.id} value={item.name}>
                  {item.name}
                </option>
              ))}
            </Select>
          </Field>
          <div className="flex-1">
            <Field label={t('knowledge.vault.dir')}>
              <Input
                value={directory}
                placeholder={t('knowledge.vault.dirPlaceholder')}
                onChange={(event) => setDirectory(event.target.value)}
              />
            </Field>
          </div>
          <Button onClick={() => exportVault.mutate()} disabled={!ready || exportVault.isPending}>
            {t('knowledge.vault.export')}
          </Button>
        </div>
        <ErrorText error={exportVault.error} />
        {exportVault.data && (
          <p className="mt-2 text-sm text-slate-600">
            {t('knowledge.vault.exportedPre', {
              exported: exportVault.data.exported,
              attachments: exportVault.data.attachments,
            })}{' '}
            <span className="font-mono">{exportVault.data.directory}</span>{' '}
            {t('knowledge.vault.exportedPost')}
          </p>
        )}
      </Card>

      <Card title={t('knowledge.vault.importTitle')}>
        <div className="mb-3 flex gap-2">
          <Button onClick={() => preview.mutate()} disabled={!ready || preview.isPending}>
            {t('knowledge.vault.showDiff')}
          </Button>
          <Button
            variant="secondary"
            onClick={() => importVault.mutate()}
            disabled={!ready || !preview.data || importVault.isPending}
          >
            {t('knowledge.vault.apply')}
          </Button>
        </div>
        <ErrorText error={preview.error} />
        <ErrorText error={importVault.error} />
        {preview.data && (
          <div className="space-y-3 text-sm">
            <p className="text-slate-600">
              {t('knowledge.vault.summary', {
                added: preview.data.new.length,
                changed: preview.data.changed.length,
                unchanged: preview.data.unchanged,
              })}
              {preview.data.only_in_knowledge.length > 0 && (
                <> · {t('knowledge.vault.onlyInKnowledge', { count: preview.data.only_in_knowledge.length })}</>
              )}
              {(preview.data.unreadable?.length ?? 0) > 0 && (
                <> · {t('knowledge.vault.unreadable', { list: preview.data.unreadable?.join(', ') ?? '' })}</>
              )}
              {(preview.data.skipped?.length ?? 0) > 0 && (
                <> · {t('knowledge.vault.attachmentsMissing', { list: preview.data.skipped?.join(', ') ?? '' })}</>
              )}
              {(preview.data.not_imported?.length ?? 0) > 0 && (
                <> · {t('knowledge.vault.notImported', { list: preview.data.not_imported?.join(', ') ?? '' })}</>
              )}
              {(preview.data.notices?.length ?? 0) > 0 && (
                <> · {t('knowledge.vault.notices', { list: preview.data.notices?.join(', ') ?? '' })}</>
              )}
            </p>
            <DataTable<VaultPreview['changed'][number]>
              data={preview.data.changed}
              emptyText={t('knowledge.vault.noChanged')}
              columns={[
                { header: t('knowledge.file'), accessorKey: 'file' },
                {
                  header: t('knowledge.vault.change'),
                  cell: ({ row }) => (
                    <Badge>
                      +{row.original.added}/−{row.original.removed}
                    </Badge>
                  ),
                },
                {
                  header: t('knowledge.vault.excerpt'),
                  cell: ({ row }) => (
                    <pre className="whitespace-pre-wrap text-xs text-slate-600">
                      {row.original.excerpt.slice(0, 6).join('\n')}
                    </pre>
                  ),
                },
              ]}
            />
            <DataTable<VaultPreview['new'][number]>
              data={preview.data.new}
              emptyText={t('knowledge.vault.noNew')}
              columns={[
                { header: t('knowledge.vault.newFile'), accessorKey: 'file' },
                { header: t('knowledge.vault.becomes'), accessorKey: 'title' },
              ]}
            />
          </div>
        )}
        {importVault.data && (
          <p className="mt-3 text-sm text-slate-600">
            {t('knowledge.vault.imported', {
              imported: importVault.data.imported,
              attachments: importVault.data.attachments,
            })}
            {(importVault.data.retitled?.length ?? 0) > 0 && (
              <> · {t('knowledge.vault.retitled', { list: importVault.data.retitled?.join(', ') ?? '' })}</>
            )}
            {importVault.data.renamed.length > 0 && (
              <> · {t('knowledge.vault.renamed', { list: importVault.data.renamed.join(', ') })}</>
            )}
            {importVault.data.skipped.length > 0 && (
              <> · {t('knowledge.vault.skipped', { list: importVault.data.skipped.join(', ') })}</>
            )}
            {(importVault.data.not_imported?.length ?? 0) > 0 && (
              <> · {t('knowledge.vault.notImported', { list: importVault.data.not_imported?.join(', ') ?? '' })}</>
            )}
            {(importVault.data.notices?.length ?? 0) > 0 && (
              <> · {t('knowledge.vault.notices', { list: importVault.data.notices?.join(', ') ?? '' })}</>
            )}
            .
          </p>
        )}
      </Card>
    </div>
  )
}

export default function KnowledgePage() {
  const { t } = useT()
  const [tab, setTab] = useState('collections')
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold">{t('knowledge.title')}</h1>
      <TabBar
        tabs={['collections', 'documents', 'sources', 'rules', 'retrieval', 'vault']}
        labels={{
          collections: 'Collections',
          documents: t('knowledge.tab.documents'),
          sources: t('knowledge.tab.sources'),
          rules: t('knowledge.tab.rules'),
          retrieval: t('knowledge.tab.retrieval'),
          vault: t('knowledge.tab.vault'),
        }}
        active={tab}
        onChange={setTab}
      />
      {tab === 'collections' && <CollectionsTab />}
      {tab === 'documents' && <DocumentsTab />}
      {tab === 'sources' && <SourcesTab />}
      {tab === 'rules' && <RulesTab />}
      {tab === 'retrieval' && <RetrievalTab />}
      {tab === 'vault' && <VaultTab />}
    </div>
  )
}
