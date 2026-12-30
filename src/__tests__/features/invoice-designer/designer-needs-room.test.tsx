import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { DesignerNeedsRoom } from '@/features/invoice-designer/Components/DesignerNeedsRoom'

let pathname = '/invoice-designer'
vi.mock('next/navigation', () => ({ usePathname: () => pathname }))

/** What a phone or an upright tablet reads instead of a designer it cannot fit. */
describe('a designer on a small screen', () => {
  it('says what to do and leads back to the templates', () => {
    pathname = '/invoice-designer'
    render(<DesignerNeedsRoom />)

    expect(screen.getByRole('heading', { name: 'This needs a bigger screen' })).toBeInTheDocument()
    expect(screen.getByText(/Turn your tablet on its side/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to settings' })).toHaveAttribute(
      'href',
      '/settings/templates'
    )
  })

  it('leads back to the email templates from the email designer', () => {
    pathname = '/email-designer'
    render(<DesignerNeedsRoom />)

    expect(screen.getByRole('link', { name: 'Back to settings' })).toHaveAttribute(
      'href',
      '/settings/email-templates'
    )
  })
})
