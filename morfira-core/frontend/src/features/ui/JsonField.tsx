// JSON textarea with live validation — used for nested structures
// (prompts, tool assignments, configs) in the v1 editors.

import { useState } from 'react'

import { useT } from '../../lib/i18n'
import { Field, TextArea } from './primitives'

export function JsonField({
  label,
  value,
  onChange,
  rows = 4,
}: {
  label: string
  value: string
  onChange: (raw: string, parsed: unknown | undefined) => void
  rows?: number
}) {
  const { t } = useT()
  const [error, setError] = useState<string | null>(null)
  return (
    <Field label={label}>
      <TextArea
        rows={rows}
        value={value}
        onChange={(event) => {
          const raw = event.target.value
          try {
            const parsed = raw.trim() === '' ? undefined : JSON.parse(raw)
            setError(null)
            onChange(raw, parsed)
          } catch {
            setError(t('jsonField.invalid'))
            onChange(raw, undefined)
          }
        }}
      />
      {error && <span className="text-xs text-red-600">{error}</span>}
    </Field>
  )
}

export function parseJson<T>(raw: string, fallback: T): T {
  try {
    return raw.trim() === '' ? fallback : (JSON.parse(raw) as T)
  } catch {
    return fallback
  }
}
