import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const getMessageContext = vi.hoisted(() => vi.fn())
vi.mock('@/features/tire-hotel/Actions/messageCustomerActions', () => ({
  getMessageContext,
  messageCustomerAboutTireSet: vi.fn(),
}))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))

import { MessageCustomerDialog } from '@/features/tire-hotel/Components/MessageCustomerDialog'

/** As the tire set page passes it: new objects on every render. */
const dialog = () => (
  <MessageCustomerDialog
    open
    onOpenChange={vi.fn()}
    tireSetId="set-1"
    reason="low_tread"
    variables={{ customer_name: 'Kari' }}
    positions={['front_left', 'front_right']}
  />
)

beforeEach(() => {
  vi.clearAllMocks()
  getMessageContext.mockResolvedValue({
    success: true,
    data: {
      shopName: 'Verkstedet',
      customer: { id: 'c1', name: 'Kari' },
      channels: [{ channel: 'email', configured: true, reachable: true, address: 'k@example.com' }],
      words: {
        subjects: { low_tread: 'Dekkene dine ({season})' },
        bodies: { low_tread: 'Hei {customer_name}, {positions} er slitt. {shop_name}' },
        season: 'Vinter',
        positions: { front_left: 'Venstre foran', front_right: 'Høyre foran' },
      },
    },
  })
})

describe('messaging a customer about their tires', () => {
  it("opens on a message in the workshop's words", async () => {
    render(dialog())

    expect(await screen.findByDisplayValue('Dekkene dine (vinter)')).toBeInTheDocument()
    expect(
      screen.getByDisplayValue('Hei Kari, venstre foran, høyre foran er slitt. Verkstedet')
    ).toBeInTheDocument()
  })

  it('keeps what was typed when the page behind it refreshes', async () => {
    const { rerender } = render(dialog())
    const subject = await screen.findByDisplayValue('Dekkene dine (vinter)')
    fireEvent.change(subject, { target: { value: 'Ring oss' } })

    rerender(dialog())
    await waitFor(() => expect(getMessageContext).toHaveBeenCalled())
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(screen.getByDisplayValue('Ring oss')).toBeInTheDocument()
  })
})
