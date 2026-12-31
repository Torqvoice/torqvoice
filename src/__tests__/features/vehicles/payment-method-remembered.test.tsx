/**
 * The payment form starts on the way the last customer paid. It always started
 * on "Other", so a card payment taken in a hurry was filed as "Other".
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PaymentsSection } from '@/features/vehicles/Components/service-detail/PaymentsSection'
import { canReachCustomer } from '@/features/messaging/Lib/canReachCustomer'

function takePayment(onCreatePayment: () => Promise<boolean>) {
  render(
    <PaymentsSection
      payments={[]}
      paymentStatus="unpaid"
      manuallyPaid={false}
      totalPaid={0}
      displayTotal={250}
      balanceDue={250}
      currencyCode="USD"
      onCreatePayment={onCreatePayment}
      onDeletePayment={vi.fn()}
      onTogglePaid={vi.fn()}
      paymentLoading={false}
      deletingPayment={null}
      openFormSignal={1}
    />
  )
}

describe('the method a payment starts on', () => {
  beforeEach(() => {
    localStorage.clear()
    Element.prototype.scrollIntoView = vi.fn()
  })

  it('is "Other" on a device that has taken none', async () => {
    takePayment(async () => true)
    expect(await screen.findByRole('combobox')).toHaveTextContent('Other')
  })

  it('is the one the last payment went through with', async () => {
    localStorage.setItem('torqvoice:last-payment-method', 'card')
    const create = vi.fn(async () => true)
    takePayment(create)
    await waitFor(() => expect(screen.getByRole('combobox')).toHaveTextContent('Card'))
    fireEvent.click(screen.getByRole('button', { name: 'Save Payment' }))
    await waitFor(() =>
      expect(create).toHaveBeenCalledWith(expect.objectContaining({ method: 'card' }))
    )
    expect(localStorage.getItem('torqvoice:last-payment-method')).toBe('card')
  })

  it('ignores a value that is not one of the methods', async () => {
    localStorage.setItem('torqvoice:last-payment-method', 'barter')
    takePayment(async () => true)
    expect(await screen.findByRole('combobox')).toHaveTextContent('Other')
  })
})

describe('offering to tell the customer', () => {
  it('needs a phone number or an email to send to', () => {
    expect(canReachCustomer({ phone: null, email: null })).toBe(false)
    expect(canReachCustomer({ phone: ' ', email: '' })).toBe(false)
    expect(canReachCustomer(null)).toBe(false)
    expect(canReachCustomer({ phone: '+47 900 00 000', email: null })).toBe(true)
    expect(canReachCustomer({ phone: null, email: 'ola@example.com' })).toBe(true)
  })
})
