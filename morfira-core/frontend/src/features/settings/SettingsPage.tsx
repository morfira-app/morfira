import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type ReactNode } from 'react'

import { api } from '../../lib/api'
import { useT } from '../../lib/i18n'
import type { Setting } from '../../lib/types'
import { Button, Card, Checkbox, ErrorText, Input, TextArea } from '../ui/primitives'

function SettingRow({ setting }: { setting: Setting }) {
  const { t } = useT()
  const queryClient = useQueryClient()
  const [value, setValue] = useState(setting.value)
  const [jsonValid, setJsonValid] = useState(true)
  const save = useMutation({
    mutationFn: () => api.put(`/api/v1/admin/settings/${setting.key}`, { value }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['settings'] }),
  })
  const dirty = value !== setting.value

  let control: ReactNode
  if (setting.value_type === 'bool') {
    control = (
      <Checkbox
        label={value === 'true' ? t('settings.enabled') : t('settings.disabled')}
        checked={value === 'true'}
        onChange={(checked) => setValue(checked ? 'true' : 'false')}
      />
    )
  } else if (setting.value_type === 'json') {
    control = (
      <div>
        <TextArea
          rows={2}
          value={value}
          onChange={(event) => {
            const raw = event.target.value
            setValue(raw)
            try {
              if (raw.trim() !== '') JSON.parse(raw)
              setJsonValid(true)
            } catch {
              setJsonValid(false)
            }
          }}
        />
        {!jsonValid && <span className="text-xs text-red-600">{t('jsonField.invalid')}</span>}
      </div>
    )
  } else if (setting.value_type === 'int' || setting.value_type === 'float') {
    control = (
      <Input
        type="number"
        step={setting.value_type === 'float' ? 'any' : '1'}
        value={value}
        onChange={(event) => setValue(event.target.value)}
      />
    )
  } else {
    control = <Input value={value} onChange={(event) => setValue(event.target.value)} />
  }

  return (
    <div className="flex items-start gap-3 border-b border-slate-100 py-2">
      <div className="w-1/3">
        <div className="font-mono text-sm">{setting.key}</div>
        <div className="text-xs text-slate-500">{setting.description}</div>
      </div>
      <div className="flex-1">
        {control}
        <ErrorText error={save.error} />
      </div>
      <Button
        variant={dirty ? 'primary' : 'secondary'}
        onClick={() => save.mutate()}
        disabled={save.isPending || !dirty || (setting.value_type === 'json' && !jsonValid)}
      >
        {t('common.save')}
      </Button>
    </div>
  )
}

export default function SettingsPage() {
  const { t, lang } = useT()
  const settings = useQuery({
    // Descriptions and units come in the UI's language — a switch fetches them anew.
    queryKey: ['settings', lang],
    queryFn: () => api.get<Setting[]>('/api/v1/admin/settings'),
  })
  const byCategory = new Map<string, Setting[]>()
  for (const setting of settings.data ?? []) {
    const list = byCategory.get(setting.category) ?? []
    list.push(setting)
    byCategory.set(setting.category, list)
  }
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold">{t('settings.title')}</h1>
      <p className="text-sm text-slate-500">
        {t('settings.intro')}
      </p>
      {[...byCategory.entries()].map(([category, items]) => (
        <Card key={category} title={items[0]?.category_label || category}>
          {items.map((setting) => (
            <SettingRow key={setting.key} setting={setting} />
          ))}
        </Card>
      ))}
    </div>
  )
}
