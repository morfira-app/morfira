import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { DataTable } from './DataTable'

interface Row {
  name: string
  value: number
}

describe('DataTable', () => {
  it('renders rows and headers', () => {
    render(
      <DataTable<Row>
        data={[
          { name: 'alpha', value: 1 },
          { name: 'beta', value: 2 },
        ]}
        columns={[
          { header: 'Name', accessorKey: 'name' },
          { header: 'Wert', accessorKey: 'value' },
        ]}
      />,
    )
    expect(screen.getByText('Name')).toBeInTheDocument()
    expect(screen.getByText('alpha')).toBeInTheDocument()
    expect(screen.getByText('beta')).toBeInTheDocument()
  })

  it('shows the empty state', () => {
    render(<DataTable<Row> data={[]} columns={[{ header: 'Name', accessorKey: 'name' }]} />)
    expect(screen.getByText('Keine Einträge.')).toBeInTheDocument()
  })
})
