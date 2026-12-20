import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest'

import { api } from '../../lib/api'
import EvalPage from './EvalPage'

vi.mock('../../lib/api', () => ({ api: { get: vi.fn(), post: vi.fn() } }))

const apiGet = api.get as unknown as Mock
const apiPost = api.post as unknown as Mock

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <EvalPage />
    </QueryClientProvider>,
  )
}

describe('EvalPage', () => {
  beforeEach(() => vi.clearAllMocks())

  it('lists datasets and starts a run against the chosen dataset/setup', async () => {
    apiGet.mockImplementation((path: string) => {
      if (path.endsWith('/eval/datasets')) {
        return Promise.resolve([{ id: 'd1', name: 'faq', description: 'FAQ', created_at: null }])
      }
      if (path.endsWith('/eval/runs')) return Promise.resolve([])
      if (path.endsWith('/setups')) return Promise.resolve([{ id: 's1', slug: 'bot', mode: 'rag' }])
      return Promise.resolve([])
    })
    apiPost.mockResolvedValue({})

    renderPage()

    // Datasets tab lists the dataset
    expect(await screen.findByText('faq')).toBeInTheDocument()

    // Switch to the Läufe tab and start a run (wait until datasets/setups loaded → button enabled)
    fireEvent.click(screen.getByText('Läufe'))
    const newRun = await screen.findByText('Neuer Lauf')
    await waitFor(() => expect(newRun).not.toBeDisabled())
    fireEvent.click(newRun)
    fireEvent.click(await screen.findByText('Lauf starten'))

    await waitFor(() =>
      expect(apiPost).toHaveBeenCalledWith('/api/v1/admin/eval/runs', {
        dataset: 'faq',
        setup: 'bot',
        evaluator: 'contains',
      }),
    )
  })
})
