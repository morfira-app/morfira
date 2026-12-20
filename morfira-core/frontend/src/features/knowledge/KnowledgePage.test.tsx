import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest'

import { api } from '../../lib/api'
import KnowledgePage from './KnowledgePage'

vi.mock('../../lib/api', () => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), del: vi.fn() },
  authHeaders: () => ({}),
}))

const apiGet = api.get as unknown as Mock
const apiPost = api.post as unknown as Mock

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <KnowledgePage />
    </QueryClientProvider>,
  )
}

// The exchange tab is the operator side of Knowledge (K12) and has replaced the old note maintenance page:
// Writing happens in the "Knowledge" app, here runs only what an operator does.
describe('KnowledgePage — Austausch', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    apiGet.mockResolvedValue([{ id: 'c1', name: 'wissen' }])
  })

  it('übernimmt einen Import erst, wenn die Unterschiede angezeigt wurden', async () => {
    // The two-step flow is the actual promise: what would be overwritten is seen beforehand.
    // Without this guard the tool would silently have become a trap.
    apiPost.mockResolvedValue({ new: [], changed: [], unchanged: 3, only_in_knowledge: [] })
    renderPage()
    fireEvent.click(screen.getByText('Austausch'))

    const verzeichnis = await screen.findByPlaceholderText('/daten/wissen-vault')
    fireEvent.change(verzeichnis, { target: { value: '/daten/vault' } })

    const uebernehmen = screen.getByText('Import übernehmen')
    expect(uebernehmen).toBeDisabled()

    fireEvent.click(screen.getByText('Unterschiede anzeigen'))
    await waitFor(() => expect(uebernehmen).not.toBeDisabled())
    expect(apiPost).toHaveBeenCalledWith('/api/v1/admin/notes/import/preview', {
      collection: 'wissen',
      directory: '/daten/vault',
    })
  })

  it('nennt jeden Eingriff des Imports, nicht nur die Zahl der Notizen', async () => {
    // The report is the only place where an operator learns that the import did something
    // *differently* than the files said. An import of foreign existing data once reported
    // "15 imported, 0 skipped" and had lost every image — since then the rule is: what
    // the report does not name did not happen, so it must name everything that happened.
    apiPost
      .mockResolvedValueOnce({ new: [], changed: [], unchanged: 1, only_in_knowledge: [] })
      .mockResolvedValueOnce({
        imported: 2,
        attachments: 1,
        skipped: ['Notiz.md: fehlt.png'],
        renamed: ['Privat/Notizen.md → Notizen (Privat)'],
        retitled: ['Adressen  Zugänge.md → Adressen / Zugänge'],
        not_imported: ['Board.canvas: Canvas wird nicht übernommen'],
        notices: ['Start.md: ![[Andere]] als Verweis übernommen'],
      })
    renderPage()
    fireEvent.click(screen.getByText('Austausch'))

    const verzeichnis = await screen.findByPlaceholderText('/daten/wissen-vault')
    fireEvent.change(verzeichnis, { target: { value: '/daten/vault' } })
    fireEvent.click(screen.getByText('Unterschiede anzeigen'))
    await waitFor(() => expect(screen.getByText('Import übernehmen')).not.toBeDisabled())
    fireEvent.click(screen.getByText('Import übernehmen'))

    const bericht = await screen.findByText(/2 Notizen und 1 Anhänge übernommen/)
    // The three causes are named separately — "renamed" and "title from the frontmatter" have
    // nothing to do with each other, and whoever reads the numbers should not have to guess.
    expect(bericht.textContent).toContain('Titel aus dem Frontmatter: Adressen  Zugänge.md')
    expect(bericht.textContent).toContain('umbenannt (Titel war belegt): Privat/Notizen.md')
    expect(bericht.textContent).toContain('übersprungen: Notiz.md: fehlt.png')
    // ADR-075: what does not arrive and what changes on acceptance is listed too.
    expect(bericht.textContent).toContain('nicht übernommen: Board.canvas')
    expect(bericht.textContent).toContain('Hinweise: Start.md: ![[Andere]] als Verweis')
  })

  it('nennt schon in der Vorschau, was fehlen oder sich ändern wird', async () => {
    // Preview = execution, also for the messages: a missing image is easier to find before the move
    // than after (ADR-075).
    apiPost.mockResolvedValue({
      new: [],
      changed: [],
      unchanged: 0,
      only_in_knowledge: [],
      skipped: ['Start.md: fehlt.png'],
      not_imported: ['frei.png: von keiner Notiz eingebunden'],
      notices: ['Offen.md: Dataview-Abfrage bleibt als Codeblock stehen'],
    })
    renderPage()
    fireEvent.click(screen.getByText('Austausch'))
    fireEvent.change(await screen.findByPlaceholderText('/daten/wissen-vault'), {
      target: { value: '/daten/vault' },
    })
    fireEvent.click(screen.getByText('Unterschiede anzeigen'))

    const zeile = await screen.findByText(/0 unverändert/)
    expect(zeile.textContent).toContain('Anhänge fehlen: Start.md: fehlt.png')
    expect(zeile.textContent).toContain('nicht übernommen: frei.png')
    expect(zeile.textContent).toContain('Hinweise: Offen.md: Dataview')
  })

  it('verlangt ein Verzeichnis, bevor irgendetwas geschrieben wird', async () => {
    renderPage()
    fireEvent.click(screen.getByText('Austausch'))
    expect(await screen.findByText('Exportieren')).toBeDisabled()
    expect(screen.getByText('Unterschiede anzeigen')).toBeDisabled()
  })
})
