import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'

import { api } from '../../lib/api'
import { useT } from '../../lib/i18n'
import type { ApiKey } from '../../lib/types'
import { DataTable } from '../ui/DataTable'
import { TagInput } from '../ui/TagInput'
import { Badge, Button, Card, Checkbox, ErrorText, Field, Input, Modal } from '../ui/primitives'

/**
 * Mirror of `auth.KNOWN_SCOPES` in the backend. The list used to say `api`/`admin`, while
 * the backend had long known four scopes — `mcp` therefore could not be granted via the UI
 * at all. If a scope is added, it belongs here; the backend rejects unknown ones.
 */
const SCOPES = ['api', 'admin', 'act_as', 'mcp'] as const

/** Only an MCP access carries groups — otherwise `_apply_acl_scope` does not evaluate them. */
const MCP_SCOPE = 'mcp'

function CreatedKeyNotice({ value, onClose }: { value: string; onClose: () => void }) {
  const { t } = useT()
  return (
    <Modal title={t('apiKeys.createdTitle')} open onClose={onClose}>
      <div className="space-y-3 text-sm">
        <p className="text-amber-700">
          {t('apiKeys.once.pre')} <strong>{t('apiKeys.onlyOnce')}</strong>
          {t('apiKeys.once.post')}
        </p>
        <pre className="select-all break-all rounded bg-slate-900 p-3 font-mono text-xs text-green-300">
          {value}
        </pre>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={() => navigator.clipboard?.writeText(value)}>
            {t('apiKeys.copy')}
          </Button>
          <Button onClick={onClose}>{t('apiKeys.done')}</Button>
        </div>
      </div>
    </Modal>
  )
}

export default function ApiKeysPage() {
  const { t, locale } = useT()
  const queryClient = useQueryClient()
  const keys = useQuery({
    queryKey: ['api-keys'],
    queryFn: () => api.get<ApiKey[]>('/api/v1/admin/api-keys'),
  })
  const [name, setName] = useState('')
  const [scopes, setScopes] = useState<string[]>(['api'])
  const [groups, setGroups] = useState<string[]>([])
  const [created, setCreated] = useState<string | null>(null)
  const invalidate = () => void queryClient.invalidateQueries({ queryKey: ['api-keys'] })
  const isMcp = scopes.includes(MCP_SCOPE)

  const create = useMutation({
    mutationFn: () =>
      api.post<ApiKey>('/api/v1/admin/api-keys', {
        name,
        scopes,
        principal_groups: isMcp ? groups : [],
      }),
    onSuccess: (data) => {
      invalidate()
      setName('')
      setScopes(['api'])
      setGroups([])
      if (data?.key) setCreated(data.key)
    },
  })
  const toggle = useMutation({
    mutationFn: (row: ApiKey) =>
      api.put(`/api/v1/admin/api-keys/${row.id}`, { active: !row.active }),
    onSuccess: invalidate,
  })
  const revoke = useMutation({
    mutationFn: (id: string) => api.del(`/api/v1/admin/api-keys/${id}`),
    onSuccess: invalidate,
  })

  const toggleScope = (scope: string) =>
    setScopes((prev) => (prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope]))

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold">{t('apiKeys.title')}</h1>
      <Card title={t('apiKeys.new')}>
        <div className="flex flex-wrap items-end gap-3">
          <Field label={t('common.name')}>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={t('apiKeys.namePlaceholder')} />
          </Field>
          <div>
            <span className="mb-1 block text-sm font-medium text-slate-600">Scopes</span>
            <div className="flex gap-3">
              {SCOPES.map((scope) => (
                <Checkbox
                  key={scope}
                  label={scope}
                  checked={scopes.includes(scope)}
                  onChange={() => toggleScope(scope)}
                />
              ))}
            </div>
          </div>
          <Button onClick={() => create.mutate()} disabled={!name || scopes.length === 0}>
            {t('apiKeys.create')}
          </Button>
        </div>
        {isMcp && (
          <div className="mt-3 max-w-xl space-y-1">
            <Field label={t('apiKeys.groups')}>
              <TagInput values={groups} onChange={setGroups} placeholder={t('apiKeys.groupPlaceholder')} />
            </Field>
            <p className="text-xs text-slate-500">
              {t('apiKeys.groupsHint')}
            </p>
          </div>
        )}
        <ErrorText error={create.error} />
      </Card>
      <Card title={t('apiKeys.card')}>
        <DataTable<ApiKey>
          data={keys.data ?? []}
          columns={[
            { header: t('common.name'), accessorKey: 'name' },
            {
              header: 'Scopes',
              cell: ({ row }) => (
                <div className="flex gap-1">
                  {row.original.scopes.map((s) => (
                    <Badge key={s} tone={s === 'admin' ? 'indigo' : 'slate'}>
                      {s}
                    </Badge>
                  ))}
                </div>
              ),
            },
            {
              // What an access may see belongs in the overview — not only in the database.
              header: t('apiKeys.groups'),
              cell: ({ row }) =>
                !row.original.scopes.includes(MCP_SCOPE) ? (
                  '—'
                ) : row.original.principal_groups.length === 0 ? (
                  <span className="text-xs text-slate-500">{t('apiKeys.onlyPublic')}</span>
                ) : (
                  <div className="flex flex-wrap gap-1">
                    {row.original.principal_groups.map((g) => (
                      <Badge key={g} tone="slate">
                        {g}
                      </Badge>
                    ))}
                  </div>
                ),
            },
            {
              header: t('common.status'),
              cell: ({ row }) => (
                <Badge tone={row.original.active ? 'green' : 'red'}>
                  {row.original.active ? t('apiKeys.on') : t('apiKeys.off')}
                </Badge>
              ),
            },
            {
              header: t('apiKeys.lastUsed'),
              cell: ({ row }) =>
                row.original.last_used_at
                  ? new Date(row.original.last_used_at).toLocaleString(locale)
                  : '—',
            },
            {
              header: '',
              id: 'actions',
              cell: ({ row }) => (
                <div className="flex gap-1">
                  <Button variant="ghost" onClick={() => toggle.mutate(row.original)}>
                    {row.original.active ? t('apiKeys.deactivate') : t('apiKeys.activate')}
                  </Button>
                  <Button
                    variant="ghost"
                    onClick={() => {
                      if (confirm(t('apiKeys.confirmRevoke', { name: row.original.name })))
                        revoke.mutate(row.original.id)
                    }}
                  >
                    {t('apiKeys.revoke')}
                  </Button>
                </div>
              ),
            },
          ]}
        />
      </Card>
      {created && <CreatedKeyNotice value={created} onClose={() => setCreated(null)} />}
    </div>
  )
}
