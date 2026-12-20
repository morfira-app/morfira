import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { Checkbox, SegmentedControl } from './primitives'

describe('Checkbox', () => {
  it('reports the new checked state on toggle', () => {
    const onChange = vi.fn()
    render(<Checkbox label="Heartbeat" checked={false} onChange={onChange} />)
    fireEvent.click(screen.getByLabelText('Heartbeat'))
    expect(onChange).toHaveBeenCalledWith(true)
  })
})

describe('SegmentedControl', () => {
  it('emits the clicked option', () => {
    const onChange = vi.fn()
    render(<SegmentedControl options={['1h', '24h', '7d'] as const} value="1h" onChange={onChange} />)
    fireEvent.click(screen.getByText('7d'))
    expect(onChange).toHaveBeenCalledWith('7d')
  })
})
