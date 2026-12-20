// Chip-style tag editor: type + Enter (or comma) to add, ✕ to remove.
// Replaces raw JSON-list fields (e.g. routing keywords) with a visual input.

import { useState } from 'react'

import { useT } from '../../lib/i18n'
import { Badge } from './primitives'

export function TagInput({
  values,
  onChange,
  placeholder,
}: {
  values: string[]
  onChange: (next: string[]) => void
  placeholder?: string
}) {
  const { t } = useT()
  const [draft, setDraft] = useState('')

  const commit = () => {
    const tag = draft.trim()
    if (tag && !values.includes(tag)) onChange([...values, tag])
    setDraft('')
  }

  return (
    <div className="flex flex-wrap items-center gap-1 rounded-md border border-slate-300 px-2 py-1.5 focus-within:border-indigo-500">
      {values.map((tag) => (
        <span key={tag} className="inline-flex items-center gap-1">
          <Badge tone="indigo">{tag}</Badge>
          <button
            type="button"
            onClick={() => onChange(values.filter((entry) => entry !== tag))}
            className="text-slate-400 hover:text-red-600"
            title={t('common.remove')}
          >
            ✕
          </button>
        </span>
      ))}
      <input
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ',') {
            event.preventDefault()
            commit()
          } else if (event.key === 'Backspace' && draft === '' && values.length > 0) {
            onChange(values.slice(0, -1))
          }
        }}
        onBlur={commit}
        placeholder={placeholder ?? t('tagInput.placeholder')}
        className="min-w-32 flex-1 text-sm focus:outline-none"
      />
    </div>
  )
}
