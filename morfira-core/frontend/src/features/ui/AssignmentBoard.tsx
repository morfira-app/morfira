// Visual assignment via native HTML5 drag-and-drop: drag items from the
// "available" palette into the ordered "assigned" list (or click to toggle).
// Assigned rows can be reordered by dragging onto each other. Tailwind-only,
// no extra dependencies — reused by the agent and (future) setup editors.

import { useRef, type ReactNode } from 'react'

import { useT } from '../../lib/i18n'
import { Badge } from './primitives'

export interface AssignableItem {
  id: string
  label: string
  hint?: string
  badge?: string
  tone?: string
}

interface DragPayload {
  source: 'palette' | 'assigned'
  id: string
}

export function AssignmentBoard({
  label,
  available,
  assigned,
  onChange,
  detail,
  emptyAvailable,
  emptyAssigned,
}: {
  label: string
  available: AssignableItem[]
  assigned: string[]
  onChange: (ids: string[]) => void
  detail?: (id: string) => ReactNode
  emptyAvailable?: string
  emptyAssigned?: string
}) {
  const { t } = useT()
  const drag = useRef<DragPayload | null>(null)
  const byId = new Map(available.map((item) => [item.id, item]))
  const palette = available.filter((item) => !assigned.includes(item.id))

  const add = (id: string) => {
    if (!assigned.includes(id)) onChange([...assigned, id])
  }
  const remove = (id: string) => onChange(assigned.filter((entry) => entry !== id))
  const moveBefore = (dragId: string, targetId: string) => {
    if (dragId === targetId) return
    const next = assigned.filter((entry) => entry !== dragId)
    const at = next.indexOf(targetId)
    next.splice(at, 0, dragId)
    onChange(next)
  }

  const resolve = (id: string): AssignableItem => byId.get(id) ?? { id, label: id }

  return (
    <div className="text-sm">
      <div className="mb-1 flex items-center justify-between">
        <span className="font-medium text-slate-600">{label}</span>
        <span className="text-xs text-slate-400">{t('assignment.count', { count: assigned.length })}</span>
      </div>
      <div className="grid grid-cols-2 gap-2">
        {/* Palette */}
        <div
          className="min-h-24 rounded-md border border-slate-200 bg-slate-50 p-2"
          onDragOver={(event) => {
            if (drag.current?.source === 'assigned') event.preventDefault()
          }}
          onDrop={() => {
            if (drag.current?.source === 'assigned') remove(drag.current.id)
            drag.current = null
          }}
        >
          <p className="mb-1 text-xs font-medium uppercase tracking-wide text-slate-400">
            {t('assignment.available')}
          </p>
          {palette.length === 0 ? (
            <p className="px-1 py-2 text-xs text-slate-400">{emptyAvailable ?? t('assignment.emptyAvailable')}</p>
          ) : (
            <ul className="space-y-1">
              {palette.map((item) => (
                <li
                  key={item.id}
                  draggable
                  onDragStart={() => {
                    drag.current = { source: 'palette', id: item.id }
                  }}
                  onDragEnd={() => {
                    drag.current = null
                  }}
                  onDoubleClick={() => add(item.id)}
                  className="flex cursor-grab items-center gap-2 rounded border border-slate-200 bg-white px-2 py-1 hover:border-indigo-300 active:cursor-grabbing"
                  title={t('assignment.dragHint')}
                >
                  <ItemBody item={item} />
                  <button
                    type="button"
                    onClick={() => add(item.id)}
                    className="ml-auto text-slate-400 hover:text-indigo-600"
                    title={t('assignment.assign')}
                  >
                    +
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Assigned drop zone */}
        <div
          className="min-h-24 rounded-md border border-dashed border-indigo-300 bg-indigo-50/40 p-2"
          onDragOver={(event) => {
            if (drag.current) event.preventDefault()
          }}
          onDrop={() => {
            if (drag.current?.source === 'palette') add(drag.current.id)
            drag.current = null
          }}
        >
          <p className="mb-1 text-xs font-medium uppercase tracking-wide text-indigo-400">
            {t('assignment.assigned')}
          </p>
          {assigned.length === 0 ? (
            <p className="px-1 py-2 text-xs text-slate-400">{emptyAssigned ?? t('assignment.emptyAssigned')}</p>
          ) : (
            <ul className="space-y-1">
              {assigned.map((id) => {
                const item = resolve(id)
                return (
                  <li
                    key={id}
                    draggable
                    onDragStart={() => {
                      drag.current = { source: 'assigned', id }
                    }}
                    onDragEnd={() => {
                      drag.current = null
                    }}
                    onDragOver={(event) => {
                      if (drag.current?.source === 'assigned') event.preventDefault()
                    }}
                    onDrop={(event) => {
                      event.stopPropagation()
                      if (drag.current?.source === 'assigned') moveBefore(drag.current.id, id)
                      drag.current = null
                    }}
                    className="rounded border border-indigo-200 bg-white px-2 py-1"
                  >
                    <div className="flex cursor-grab items-center gap-2 active:cursor-grabbing">
                      <span className="text-slate-300">⠿</span>
                      <ItemBody item={item} />
                      <button
                        type="button"
                        onClick={() => remove(id)}
                        className="ml-auto text-slate-400 hover:text-red-600"
                        title={t('common.remove')}
                      >
                        ✕
                      </button>
                    </div>
                    {detail && <div className="mt-1">{detail(id)}</div>}
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  )
}

function ItemBody({ item }: { item: AssignableItem }) {
  return (
    <span className="min-w-0">
      <span className="flex items-center gap-1.5">
        <span className="truncate font-medium text-slate-700">{item.label}</span>
        {item.badge && <Badge tone={item.tone}>{item.badge}</Badge>}
      </span>
      {item.hint && <span className="block truncate text-xs text-slate-400">{item.hint}</span>}
    </span>
  )
}
