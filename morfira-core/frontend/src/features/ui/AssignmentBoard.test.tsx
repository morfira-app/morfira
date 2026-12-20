import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'

import { AssignmentBoard, type AssignableItem } from './AssignmentBoard'

const ITEMS: AssignableItem[] = [
  { id: 'alpha', label: 'Alpha' },
  { id: 'beta', label: 'Beta' },
]

function Harness({ initial = [] as string[] }) {
  const [assigned, setAssigned] = useState<string[]>(initial)
  return (
    <AssignmentBoard label="Tools" available={ITEMS} assigned={assigned} onChange={setAssigned} />
  )
}

describe('AssignmentBoard', () => {
  it('assigns an available item via the + button', () => {
    render(<Harness />)
    expect(screen.getByText('0 zugewiesen')).toBeInTheDocument()
    fireEvent.click(screen.getAllByTitle('Zuweisen')[0]!)
    expect(screen.getByText('1 zugewiesen')).toBeInTheDocument()
  })

  it('removes an assigned item', () => {
    render(<Harness initial={['alpha']} />)
    expect(screen.getByText('1 zugewiesen')).toBeInTheDocument()
    fireEvent.click(screen.getByTitle('Entfernen'))
    expect(screen.getByText('0 zugewiesen')).toBeInTheDocument()
  })

  it('does not list an assigned item in the palette', () => {
    render(<Harness initial={['alpha']} />)
    // Alpha is assigned, so the palette only offers Beta to assign.
    expect(screen.getAllByTitle('Zuweisen')).toHaveLength(1)
  })
})
