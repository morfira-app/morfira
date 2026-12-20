import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest'

import { api } from '../../lib/api'
import TracesPage from './TracesPage'

vi.mock('../../lib/api', () => ({ api: { get: vi.fn() } }))

const apiGet = api.get as unknown as Mock

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <TracesPage />
    </QueryClientProvider>,
  )
}

describe('TracesPage', () => {
  beforeEach(() => vi.clearAllMocks())

  it('lists traces and renders the span tree on click', async () => {
    apiGet.mockImplementation((path: string) => {
      if (path.includes('/traces?')) {
        return Promise.resolve([
          { trace_id: 'abcdef1234', name: 'chat', spans: 2, total_ms: 120, ended_at: null },
        ])
      }
      if (path.includes('/traces/abcdef1234')) {
        return Promise.resolve([
          {
            id: 's1',
            trace_id: 'abcdef1234',
            parent_id: null,
            name: 'root-span',
            kind: 'request',
            status: 'ok',
            attributes: {},
            duration_ms: 120,
            created_at: null,
          },
          {
            id: 's2',
            trace_id: 'abcdef1234',
            parent_id: 's1',
            name: 'llm-call',
            kind: 'llm',
            status: 'ok',
            attributes: { model: 'x' },
            duration_ms: 90,
            created_at: null,
          },
        ])
      }
      return Promise.resolve([])
    })

    renderPage()

    fireEvent.click(await screen.findByText('chat'))

    expect(await screen.findByText('llm-call')).toBeInTheDocument()
    expect(screen.getByText('root-span')).toBeInTheDocument()
  })
})
