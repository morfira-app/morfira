import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'

import { TagInput } from './TagInput'

function Harness({ initial = [] as string[] }) {
  const [values, setValues] = useState<string[]>(initial)
  return <TagInput values={values} onChange={setValues} />
}

describe('TagInput', () => {
  it('adds a tag on Enter', () => {
    render(<Harness />)
    const input = screen.getByPlaceholderText('Hinzufügen + Enter')
    fireEvent.change(input, { target: { value: 'support' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(screen.getByText('support')).toBeInTheDocument()
  })

  it('ignores duplicate tags', () => {
    render(<Harness initial={['support']} />)
    const input = screen.getByPlaceholderText('Hinzufügen + Enter')
    fireEvent.change(input, { target: { value: 'support' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(screen.getAllByText('support')).toHaveLength(1)
  })

  it('removes a tag via its button', () => {
    render(<Harness initial={['support']} />)
    fireEvent.click(screen.getByTitle('Entfernen'))
    expect(screen.queryByText('support')).not.toBeInTheDocument()
  })
})
