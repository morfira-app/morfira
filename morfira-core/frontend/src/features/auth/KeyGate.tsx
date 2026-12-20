// Admin key gate: asks for the key, verifies it against the settings
// endpoint, stores it in sessionStorage (Core-ADR-038: nicht unbefristet auf dem Apps-Origin).

import { useState, type ReactNode } from 'react'

import { api, clearKey, getStoredKey, storeKey } from '../../lib/api'
import { useT } from '../../lib/i18n'
import { LangSwitch } from '../shell/LangSwitch'
import { Button, Card, ErrorText, Field, Input } from '../ui/primitives'

export function KeyGate({ children }: { children: ReactNode }) {
  const { t } = useT()
  const [key, setKey] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [authed, setAuthed] = useState(() => getStoredKey() !== null)

  if (authed) return <>{children}</>

  const submit = async () => {
    storeKey(key)
    try {
      await api.get('/api/v1/admin/settings')
      setError(null)
      setAuthed(true)
    } catch (err) {
      clearKey()
      setError(err instanceof Error ? err.message : t('gate.failed'))
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-100">
      <div className="w-96">
        <Card title={t('gate.title')}>
          <form
            onSubmit={(event) => {
              event.preventDefault()
              void submit()
            }}
            className="space-y-3"
          >
            <Field label={t('gate.adminKey')}>
              <Input
                type="password"
                value={key}
                onChange={(event) => setKey(event.target.value)}
                placeholder="ADMIN_API_KEY"
                autoFocus
              />
            </Field>
            <Button type="submit">{t('gate.submit')}</Button>
            <LangSwitch />
            <ErrorText error={error} />
          </form>
        </Card>
      </div>
    </div>
  )
}
