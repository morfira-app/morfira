import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { JsonField, parseJson } from './JsonField'

describe('JsonField', () => {
  it('reports parsed JSON and validation errors', () => {
    const onChange = vi.fn()
    render(<JsonField label="Config" value="{}" onChange={onChange} />)
    const textarea = screen.getByRole('textbox')

    fireEvent.change(textarea, { target: { value: '{"a": 1}' } })
    expect(onChange).toHaveBeenLastCalledWith('{"a": 1}', { a: 1 })

    fireEvent.change(textarea, { target: { value: '{broken' } })
    expect(onChange).toHaveBeenLastCalledWith('{broken', undefined)
    expect(screen.getByText('Ungültiges JSON')).toBeInTheDocument()
  })
})

describe('parseJson', () => {
  it('falls back on invalid input', () => {
    expect(parseJson('{"x": 1}', {})).toEqual({ x: 1 })
    expect(parseJson('kaputt', { fallback: true })).toEqual({ fallback: true })
    expect(parseJson('', [])).toEqual([])
  })
})
