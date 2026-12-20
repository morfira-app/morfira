// Playground: invoke a setup endpoint with live SSE event display
// (sources, tool_call, agent_start/agent_end, routing, token, done).

import { useQuery } from '@tanstack/react-query'
import { useRef, useState } from 'react'

import { api, authHeaders, withBase } from '../../lib/api'
import { useT } from '../../lib/i18n'
import type { Setup } from '../../lib/types'
import { Badge, Button, Card, Field, Select, TextArea } from '../ui/primitives'

interface StreamEvent {
  type: string
  [key: string]: unknown
}

const EVENT_TONES: Record<string, string> = {
  agent_start: 'indigo',
  agent_end: 'indigo',
  routing: 'amber',
  tool_call: 'amber',
  sources: 'green',
  error: 'red',
  done: 'green',
}

export default function PlaygroundPage() {
  const { t } = useT()
  const setups = useQuery({
    queryKey: ['setups'],
    queryFn: () => api.get<Setup[]>('/api/v1/admin/setups'),
  })
  const [slug, setSlug] = useState('')
  const [question, setQuestion] = useState('')
  const [events, setEvents] = useState<StreamEvent[]>([])
  const [answer, setAnswer] = useState('')
  const [running, setRunning] = useState(false)
  const sessionRef = useRef(`playground-${Date.now()}`)

  const selected = slug || setups.data?.[0]?.slug || ''

  const run = async () => {
    if (!selected || !question.trim()) return
    setEvents([])
    setAnswer('')
    setRunning(true)
    try {
      const response = await fetch(withBase(`/api/v1/x/${selected}`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          question,
          stream: true,
          session_id: sessionRef.current,
        }),
      })
      if (!response.ok || !response.body) {
        const data = await response.json().catch(() => ({}))
        setEvents([{ type: 'error', message: data.message ?? `HTTP ${response.status}` }])
        return
      }
      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split('\n')
        buffer = lines.pop() ?? ''
        for (const line of lines) {
          if (!line.startsWith('data: ') || line === 'data: [DONE]') continue
          const event = JSON.parse(line.slice(6)) as StreamEvent
          if (event.type === 'token') {
            setAnswer((current) => current + String(event.token ?? ''))
          } else {
            setEvents((current) => [...current, event])
          }
        }
      }
    } finally {
      setRunning(false)
    }
  }

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold">{t('playground.title')}</h1>
      <Card>
        <div className="space-y-3">
          <Field label={t('playground.setup')}>
            <Select value={selected} onChange={(event) => setSlug(event.target.value)}>
              {(setups.data ?? []).map((setup) => (
                <option key={setup.id} value={setup.slug}>
                  {setup.slug} ({setup.mode})
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('playground.question')}>
            <TextArea
              rows={3}
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
            />
          </Field>
          <Button onClick={() => void run()} disabled={running}>
            {running ? t('playground.running') : t('playground.run')}
          </Button>
        </div>
      </Card>
      <div className="grid grid-cols-2 gap-4">
        <Card title={t('playground.events')}>
          <div className="space-y-1.5 text-sm">
            {events.map((event, index) => (
              <div key={index} className="flex items-start gap-2">
                <Badge tone={EVENT_TONES[event.type] ?? 'slate'}>{event.type}</Badge>
                <span className="break-all font-mono text-xs text-slate-600">
                  {JSON.stringify({ ...event, type: undefined })}
                </span>
              </div>
            ))}
            {events.length === 0 && <p className="text-slate-400">{t('playground.noEvents')}</p>}
          </div>
        </Card>
        <Card title={t('playground.answer')}>
          <div className="whitespace-pre-wrap text-sm">{answer || '—'}</div>
        </Card>
      </div>
    </div>
  )
}
