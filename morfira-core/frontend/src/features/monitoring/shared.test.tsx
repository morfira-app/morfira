import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { WindowSelect, formatDuration, formatEuro } from './shared'

describe('monitoring shared helpers', () => {
  it('formats euro and durations', () => {
    expect(formatEuro(1.5)).toContain('1,5')
    expect(formatDuration(0)).toBe('—')
    expect(formatDuration(45)).toBe('45s')
    expect(formatDuration(120)).toBe('2 min')
    expect(formatDuration(7200)).toBe('2.0 h')
  })

  it('emits the chosen window', () => {
    const onChange = vi.fn()
    render(<WindowSelect value="24h" onChange={onChange} />)
    fireEvent.click(screen.getByText('7d'))
    expect(onChange).toHaveBeenCalledWith('7d')
  })
})
