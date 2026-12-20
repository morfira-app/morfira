import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest'

import { api } from '../../lib/api'
import PromptPlaygroundPage from './PromptPlaygroundPage'

vi.mock('../../lib/api', () => ({ api: { get: vi.fn(), post: vi.fn() } }))

const apiGet = api.get as unknown as Mock
const apiPost = api.post as unknown as Mock

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <PromptPlaygroundPage />
    </QueryClientProvider>,
  )
}

describe('PromptPlaygroundPage', () => {
  beforeEach(() => vi.clearAllMocks())

  it('renders prompt text via the preview endpoint and lists variables + templates', async () => {
    apiGet.mockImplementation((path: string) => {
      if (path.endsWith('/variables')) {
        return Promise.resolve([{ name: 'now', description: 'Datum' }])
      }
      if (path.endsWith('/prompt-templates')) {
        return Promise.resolve([{ id: '1', name: 'gruss', description: '', body: '', active: true }])
      }
      return Promise.resolve([])
    })
    apiPost.mockResolvedValue({ rendered: 'Hallo Welt' })

    renderPage()

    expect(await screen.findByText('{{now}}')).toBeInTheDocument()
    expect(await screen.findByText('{{> gruss}}')).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('Prompt-Text'), { target: { value: 'Hi {{now}}' } })
    fireEvent.click(screen.getByText('Rendern'))

    expect(await screen.findByText('Hallo Welt')).toBeInTheDocument()
    expect(apiPost).toHaveBeenCalledWith('/api/v1/admin/prompt-templates/preview', {
      text: 'Hi {{now}}',
      variables: {},
    })
  })
})
