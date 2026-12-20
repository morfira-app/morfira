import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'

import { api } from '../../lib/api'
import { useT } from '../../lib/i18n'
import type { Approval, Channel, Contact, EventRule, MessageInfo, Task } from '../../lib/types'
import { DataTable } from '../ui/DataTable'
import { JsonField, parseJson } from '../ui/JsonField'
import { Badge, Button, Card, ErrorText, Field, Input, Select, TabBar, TextArea } from '../ui/primitives'

const STATUS_TONES: Record<string, string> = {
  pending: 'amber',
  approved: 'indigo',
  executed: 'green',
  rejected: 'red',
  failed: 'red',
  expired: 'slate',
}

function ApprovalsTab() {
  const { t } = useT()
  const queryClient = useQueryClient()
  const [status, setStatus] = useState('pending')
  const approvals = useQuery({
    queryKey: ['approvals', status],
    queryFn: () =>
      api.get<Approval[]>(`/api/v1/approvals${status === 'all' ? '' : `?status=${status}`}`),
    refetchInterval: 10000,
  })
  const invalidate = () => void queryClient.invalidateQueries({ queryKey: ['approvals'] })
  const decide = useMutation({
    mutationFn: ({ id, approve }: { id: string; approve: boolean }) =>
      api.post(`/api/v1/approvals/${id}/${approve ? 'approve' : 'reject'}`),
    onSuccess: invalidate,
  })
  const dispatch = useMutation({
    mutationFn: () => api.post('/api/v1/approvals/dispatch'),
    onSuccess: invalidate,
  })
  return (
    <Card
      actions={
        <div className="flex items-center gap-2">
          <Select value={status} onChange={(event) => setStatus(event.target.value)}>
            {['pending', 'approved', 'executed', 'rejected', 'failed', 'expired', 'all'].map(
              (option) => (
                <option key={option} value={option}>
                  {option === 'all' ? t('autonomy.all') : option}
                </option>
              ),
            )}
          </Select>
          <Button variant="secondary" onClick={() => dispatch.mutate()}>
            {t('autonomy.runApproved')}
          </Button>
        </div>
      }
    >
      <DataTable<Approval>
        data={approvals.data ?? []}
        columns={[
          { header: t('autonomy.requester'), accessorKey: 'requester' },
          { header: t('autonomy.action'), accessorKey: 'action_type' },
          {
            header: 'Payload',
            cell: ({ row }) => (
              <span className="break-all font-mono text-xs text-slate-500">
                {JSON.stringify(row.original.payload).slice(0, 120)}
              </span>
            ),
          },
          {
            header: t('common.status'),
            cell: ({ row }) => (
              <Badge tone={STATUS_TONES[row.original.status] ?? 'slate'}>
                {row.original.status}
              </Badge>
            ),
          },
          { header: t('autonomy.result'), cell: ({ row }) => row.original.result ?? '' },
          {
            header: '',
            id: 'actions',
            cell: ({ row }) =>
              row.original.status === 'pending' ? (
                <div className="flex gap-1">
                  <Button onClick={() => decide.mutate({ id: row.original.id, approve: true })}>
                    {t('autonomy.approve')}
                  </Button>
                  <Button
                    variant="danger"
                    onClick={() => decide.mutate({ id: row.original.id, approve: false })}
                  >
                    {t('autonomy.reject')}
                  </Button>
                </div>
              ) : null,
          },
        ]}
      />
    </Card>
  )
}

function TasksTab() {
  const { t } = useT()
  const queryClient = useQueryClient()
  const tasks = useQuery({
    queryKey: ['tasks'],
    queryFn: () => api.get<Task[]>('/api/v1/tasks'),
    refetchInterval: 10000,
  })
  const [form, setForm] = useState({ title: '', body: '', assigned_to: '' })
  const create = useMutation({
    mutationFn: () =>
      api.post('/api/v1/tasks', { ...form, assigned_to: form.assigned_to || null }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['tasks'] })
      setForm({ title: '', body: '', assigned_to: '' })
    },
  })
  const setStatus = useMutation({
    mutationFn: ({ id, status }: { id: string; status: string }) =>
      api.put(`/api/v1/tasks/${id}`, { status }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['tasks'] }),
  })
  return (
    <div className="space-y-4">
      <Card title={t('autonomy.newTask')}>
        <div className="flex items-end gap-2">
          <Field label={t('autonomy.titleField')}>
            <Input
              value={form.title}
              onChange={(event) => setForm({ ...form, title: event.target.value })}
            />
          </Field>
          <Field label={t('autonomy.assignedTo')}>
            <Input
              value={form.assigned_to}
              onChange={(event) => setForm({ ...form, assigned_to: event.target.value })}
            />
          </Field>
          <Button onClick={() => create.mutate()}>{t('common.create')}</Button>
        </div>
        <ErrorText error={create.error} />
      </Card>
      <Card>
        <DataTable<Task>
          data={tasks.data ?? []}
          columns={[
            { header: t('autonomy.titleField'), accessorKey: 'title' },
            { header: t('autonomy.assigned'), cell: ({ row }) => row.original.assigned_to ?? '—' },
            {
              header: t('common.status'),
              cell: ({ row }) => (
                <Select
                  value={row.original.status}
                  onChange={(event) =>
                    setStatus.mutate({ id: row.original.id, status: event.target.value })
                  }
                >
                  {['open', 'in_progress', 'done', 'cancelled'].map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </Select>
              ),
            },
            {
              header: t('autonomy.result'),
              cell: ({ row }) => (
                <span className="text-xs text-slate-500">
                  {(row.original.result ?? '').slice(0, 100)}
                </span>
              ),
            },
          ]}
        />
      </Card>
    </div>
  )
}

function MessagesTab() {
  const { t } = useT()
  const queryClient = useQueryClient()
  const messages = useQuery({
    queryKey: ['messages'],
    queryFn: () => api.get<MessageInfo[]>('/api/v1/messages'),
    refetchInterval: 10000,
  })
  const [form, setForm] = useState({ recipient: '', subject: '', body: '' })
  const send = useMutation({
    mutationFn: () => api.post('/api/v1/messages', form),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['messages'] })
      setForm({ recipient: '', subject: '', body: '' })
    },
  })
  return (
    <div className="space-y-4">
      <Card title={t('autonomy.sendMessage')}>
        <div className="space-y-2">
          <div className="flex gap-2">
            <Field label={t('autonomy.recipient')}>
              <Input
                value={form.recipient}
                onChange={(event) => setForm({ ...form, recipient: event.target.value })}
              />
            </Field>
            <Field label={t('autonomy.subject')}>
              <Input
                value={form.subject}
                onChange={(event) => setForm({ ...form, subject: event.target.value })}
              />
            </Field>
          </div>
          <Field label={t('autonomy.message')}>
            <TextArea
              rows={2}
              value={form.body}
              onChange={(event) => setForm({ ...form, body: event.target.value })}
            />
          </Field>
          <Button onClick={() => send.mutate()}>{t('autonomy.send')}</Button>
          <ErrorText error={send.error} />
        </div>
      </Card>
      <Card>
        <DataTable<MessageInfo>
          data={messages.data ?? []}
          columns={[
            { header: t('autonomy.from'), accessorKey: 'sender' },
            { header: t('autonomy.to'), accessorKey: 'recipient' },
            { header: t('autonomy.subject'), accessorKey: 'subject' },
            {
              header: t('autonomy.read'),
              cell: ({ row }) =>
                row.original.read_at ? <Badge tone="green">{t('common.yes')}</Badge> : <Badge tone="amber">{t('common.no')}</Badge>,
            },
            {
              header: t('autonomy.content'),
              cell: ({ row }) => (
                <span className="text-xs text-slate-500">{row.original.body.slice(0, 80)}</span>
              ),
            },
          ]}
        />
      </Card>
    </div>
  )
}

function ChannelsTab() {
  const { t } = useT()
  const queryClient = useQueryClient()
  const channels = useQuery({
    queryKey: ['channels'],
    queryFn: () => api.get<Channel[]>('/api/v1/admin/channels'),
  })
  const rules = useQuery({
    queryKey: ['event-rules'],
    queryFn: () => api.get<EventRule[]>('/api/v1/admin/event-rules'),
  })
  const contacts = useQuery({
    queryKey: ['contacts'],
    queryFn: () => api.get<Contact[]>('/api/v1/admin/contacts'),
  })
  const [channelForm, setChannelForm] = useState({ name: '', plugin: 'webhook', config: '{}', events: '["*"]' })
  const [ruleForm, setRuleForm] = useState({
    event: 'approval.requested',
    action: 'create_task',
    params: '{}',
  })
  const [contactForm, setContactForm] = useState({ name: '', kind: 'human', address: '' })

  const createChannel = useMutation({
    mutationFn: () =>
      api.post('/api/v1/admin/channels', {
        name: channelForm.name,
        plugin: channelForm.plugin,
        config: parseJson(channelForm.config, {}),
        events: parseJson(channelForm.events, ['*']),
      }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['channels'] }),
  })
  const deleteChannel = useMutation({
    mutationFn: (id: string) => api.del(`/api/v1/admin/channels/${id}`),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['channels'] }),
  })
  const createRule = useMutation({
    mutationFn: () =>
      api.post('/api/v1/admin/event-rules', {
        event: ruleForm.event,
        action: ruleForm.action,
        params: parseJson(ruleForm.params, {}),
      }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['event-rules'] }),
  })
  const deleteRule = useMutation({
    mutationFn: (id: string) => api.del(`/api/v1/admin/event-rules/${id}`),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['event-rules'] }),
  })
  const createContact = useMutation({
    mutationFn: () =>
      api.post('/api/v1/admin/contacts', { ...contactForm, address: contactForm.address || null }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['contacts'] }),
  })
  const deleteContact = useMutation({
    mutationFn: (id: string) => api.del(`/api/v1/admin/contacts/${id}`),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['contacts'] }),
  })

  return (
    <div className="space-y-4">
      <Card title={t('autonomy.channels')}>
        <div className="mb-3 flex items-end gap-2">
          <Field label={t('common.name')}>
            <Input
              value={channelForm.name}
              onChange={(event) => setChannelForm({ ...channelForm, name: event.target.value })}
            />
          </Field>
          <Field label={t('autonomy.notifier')}>
            <Input
              value={channelForm.plugin}
              onChange={(event) => setChannelForm({ ...channelForm, plugin: event.target.value })}
            />
          </Field>
          <div className="flex-1">
            <JsonField
              label="Config (JSON)"
              value={channelForm.config}
              onChange={(raw) => setChannelForm({ ...channelForm, config: raw })}
              rows={1}
            />
          </div>
          <Button onClick={() => createChannel.mutate()}>{t('common.create')}</Button>
        </div>
        <ErrorText error={createChannel.error} />
        <DataTable<Channel>
          data={channels.data ?? []}
          columns={[
            { header: t('common.name'), accessorKey: 'name' },
            { header: 'Plugin', accessorKey: 'plugin' },
            { header: 'Events', cell: ({ row }) => row.original.events.join(', ') },
            {
              header: '',
              id: 'actions',
              cell: ({ row }) => (
                <Button variant="danger" onClick={() => deleteChannel.mutate(row.original.id)}>
                  {t('common.delete')}
                </Button>
              ),
            },
          ]}
        />
      </Card>
      <Card title={t('autonomy.rules')}>
        <div className="mb-3 flex items-end gap-2">
          <Field label="Event">
            <Input
              value={ruleForm.event}
              onChange={(event) => setRuleForm({ ...ruleForm, event: event.target.value })}
            />
          </Field>
          <Field label={t('autonomy.action')}>
            <Select
              value={ruleForm.action}
              onChange={(event) => setRuleForm({ ...ruleForm, action: event.target.value })}
            >
              <option value="create_task">create_task</option>
              <option value="send_message">send_message</option>
            </Select>
          </Field>
          <div className="flex-1">
            <JsonField
              label={t('autonomy.paramsField')}
              value={ruleForm.params}
              onChange={(raw) => setRuleForm({ ...ruleForm, params: raw })}
              rows={1}
            />
          </div>
          <Button onClick={() => createRule.mutate()}>{t('common.create')}</Button>
        </div>
        <DataTable<EventRule>
          data={rules.data ?? []}
          columns={[
            { header: 'Event', accessorKey: 'event' },
            { header: t('autonomy.action'), accessorKey: 'action' },
            { header: t('autonomy.params'), cell: ({ row }) => JSON.stringify(row.original.params) },
            {
              header: '',
              id: 'actions',
              cell: ({ row }) => (
                <Button variant="danger" onClick={() => deleteRule.mutate(row.original.id)}>
                  {t('common.delete')}
                </Button>
              ),
            },
          ]}
        />
      </Card>
      <Card title={t('autonomy.contacts')}>
        <div className="mb-3 flex items-end gap-2">
          <Field label={t('common.name')}>
            <Input
              value={contactForm.name}
              onChange={(event) => setContactForm({ ...contactForm, name: event.target.value })}
            />
          </Field>
          <Field label={t('autonomy.kind')}>
            <Select
              value={contactForm.kind}
              onChange={(event) => setContactForm({ ...contactForm, kind: event.target.value })}
            >
              <option value="human">human</option>
              <option value="agent">agent</option>
            </Select>
          </Field>
          <Field label={t('autonomy.addressField')}>
            <Input
              value={contactForm.address}
              onChange={(event) => setContactForm({ ...contactForm, address: event.target.value })}
            />
          </Field>
          <Button onClick={() => createContact.mutate()}>{t('common.create')}</Button>
        </div>
        <DataTable<Contact>
          data={contacts.data ?? []}
          columns={[
            { header: t('common.name'), accessorKey: 'name' },
            { header: t('autonomy.kind'), cell: ({ row }) => <Badge>{row.original.kind}</Badge> },
            { header: t('autonomy.address'), cell: ({ row }) => row.original.address ?? '—' },
            {
              header: '',
              id: 'actions',
              cell: ({ row }) => (
                <Button variant="danger" onClick={() => deleteContact.mutate(row.original.id)}>
                  {t('common.delete')}
                </Button>
              ),
            },
          ]}
        />
      </Card>
    </div>
  )
}

export default function AutonomyPage() {
  const { t } = useT()
  const [tab, setTab] = useState('approvals')
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold">{t('autonomy.title')}</h1>
      <TabBar
        tabs={['approvals', 'tasks', 'messages', 'channels']}
        labels={{
          approvals: t('autonomy.tab.approvals'),
          tasks: t('autonomy.tab.tasks'),
          messages: t('autonomy.tab.messages'),
          channels: t('autonomy.tab.channels'),
        }}
        active={tab}
        onChange={setTab}
      />
      {tab === 'approvals' && <ApprovalsTab />}
      {tab === 'tasks' && <TasksTab />}
      {tab === 'messages' && <MessagesTab />}
      {tab === 'channels' && <ChannelsTab />}
    </div>
  )
}
