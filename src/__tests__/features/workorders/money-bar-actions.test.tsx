/**
 * The next step on a finished job, by name: take the payment, send the
 * invoice. On a phone these stood only as icons in the header.
 */
import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { MoneyBar, MoneyLine } from '@/features/vehicles/Components/service-page/modern/MoneyBar'

const actions = () => ({ onTakePayment: vi.fn(), onSend: vi.fn() })
const owed = { total: 100, paid: 0, balance: 100, currencyCode: 'USD' }
const settled = { total: 100, paid: 100, balance: 0, currencyCode: 'USD' }

it('offers payment and sending under the parts on a small screen', () => {
  const on = actions()
  render(<MoneyLine {...owed} {...on} />)
  fireEvent.click(screen.getByRole('button', { name: 'Take payment' }))
  fireEvent.click(screen.getByRole('button', { name: 'Send to customer' }))
  expect(on.onTakePayment).toHaveBeenCalledOnce()
  expect(on.onSend).toHaveBeenCalledOnce()
})

it('offers no payment once everything is paid', () => {
  render(
    <>
      <MoneyLine {...settled} {...actions()} />
      <MoneyBar {...settled} {...actions()} onPreview={vi.fn()} />
    </>
  )
  expect(screen.queryByRole('button', { name: 'Take payment' })).toBeNull()
  expect(screen.getAllByRole('button', { name: /^Send/ })).toHaveLength(2)
})

it('offers only what the person may do', () => {
  const { onTakePayment } = actions()
  const { rerender } = render(<MoneyLine {...owed} />)
  expect(screen.queryByRole('button')).toBeNull()
  // A bookkeeper who may not change the job still takes the payment.
  rerender(<MoneyLine {...owed} onTakePayment={onTakePayment} />)
  expect(screen.getAllByRole('button')).toHaveLength(1)
})

it('offers neither on a cancelled invoice', () => {
  render(<MoneyLine {...owed} {...actions()} cancelled />)
  expect(screen.queryByRole('button')).toBeNull()
})
