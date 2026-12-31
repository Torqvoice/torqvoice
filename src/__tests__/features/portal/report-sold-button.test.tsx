import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/features/portal/Actions/portalActions', () => ({ reportVehicleSold: vi.fn() }))

import { reportVehicleSold } from '@/features/portal/Actions/portalActions'
import { ReportSoldButton } from '@/features/portal/Components/ReportSoldButton'

beforeEach(() => vi.mocked(reportVehicleSold).mockReset())

function report() {
  render(<ReportSoldButton orgParam="shop" vehicleId="v1" reportedAt={null} />)
  fireEvent.click(screen.getByRole('button'))
  fireEvent.click(screen.getAllByRole('button')[0])
}

describe('telling the workshop a vehicle was sold', () => {
  it('offers the way back in when the customer has been signed out', async () => {
    vi.mocked(reportVehicleSold).mockResolvedValue({ success: false, error: 'Not authenticated' })
    report()
    expect(await screen.findByRole('alert')).toHaveTextContent('You have been signed out')
    expect(screen.getByRole('link', { name: 'Sign in again' })).toHaveAttribute(
      'href',
      '/portal/shop/auth/login'
    )
  })

  it('does not blame the session for anything else', async () => {
    vi.mocked(reportVehicleSold).mockResolvedValue({ success: false, error: 'boom' })
    report()
    expect(await screen.findByRole('alert')).not.toHaveTextContent('signed out')
  })
})
