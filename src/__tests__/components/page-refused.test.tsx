/** A page the role may not open says so and who to ask, instead of one grey line. */
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { PageRefused } from '@/components/page-refused'

describe('PageRefused', () => {
  it('names who can change it, and leads back', () => {
    render(<PageRefused result={{ error: 'anything', forbidden: true }} />)
    expect(screen.getByRole('heading', { name: 'You cannot open this page' })).toBeInTheDocument()
    expect(screen.getByText(/ask the owner or an admin/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Go to the start page' })).toHaveAttribute('href', '/')
  })

  it('leaves the way back out on the start page itself', () => {
    render(<PageRefused result={{ forbidden: true }} home={false} />)
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('gives any other reason as it is', () => {
    render(<PageRefused result={{ error: 'Vehicle not found' }} />)
    expect(screen.getByText('Vehicle not found')).toBeInTheDocument()
    expect(screen.queryByRole('heading')).toBeNull()
  })
})
