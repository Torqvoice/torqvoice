/**
 * Once the recorded payments cover the invoice, nothing more can be taken:
 * createPayment refuses any amount (nothingDue). The payments section used to
 * offer "Record payment" anyway, with an empty Amount that could only be
 * refused. It says "Paid in full" instead, keeps what came in listed with its
 * delete button, and "Take payment" from the money bar lands there rather
 * than on the form.
 */
import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ViewerRightsProvider } from '@/components/viewer-rights-context'
import { WorkOrderLayoutProvider } from '@/components/work-order-layout-context'
import { PaymentsSection } from '@/features/vehicles/Components/service-detail/PaymentsSection'
import { type Person, PEOPLE } from '../../helpers/roles'

const onDeletePayment = vi.fn()
const onTogglePaid = vi.fn()
const noop = vi.fn()

type P = { id: string; amount: number; date: string; method: string; note: string | null }

function Section({
  modern,
  payments,
  total = 250,
  manuallyPaid = false,
  signal = 0,
  canRecord,
  canMarkPaid,
}: {
  modern: boolean
  payments: P[]
  total?: number
  manuallyPaid?: boolean
  signal?: number
  canRecord?: boolean
  canMarkPaid?: boolean
}) {
  const paid = payments.reduce((sum, p) => sum + p.amount, 0)
  return (
    <WorkOrderLayoutProvider value={modern}>
      <PaymentsSection
        payments={payments as never}
        paymentStatus={paid >= total || manuallyPaid ? 'paid' : paid ? 'partial' : 'unpaid'}
        manuallyPaid={manuallyPaid}
        totalPaid={paid}
        displayTotal={total}
        balanceDue={Math.max(0, total - paid)}
        currencyCode="USD"
        onCreatePayment={async () => true}
        onDeletePayment={onDeletePayment}
        onTogglePaid={onTogglePaid}
        paymentLoading={false}
        deletingPayment={null}
        openFormSignal={signal}
        canRecord={canRecord}
        canMarkPaid={canMarkPaid}
        extraAction={<button type="button">Show pay code</button>}
      />
    </WorkOrderLayoutProvider>
  )
}

const full: P[] = [{ id: 'p1', amount: 250, date: '2026-11-20', method: 'card', note: null }]
const part: P[] = [{ id: 'p1', amount: 100, date: '2026-11-20', method: 'card', note: null }]

beforeEach(() => {
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    callback(0)
    return 0
  })
  Element.prototype.scrollIntoView = vi.fn()
  onDeletePayment.mockClear()
  onTogglePaid.mockClear()
})
afterEach(() => {
  vi.unstubAllGlobals()
})

describe.each([
  ['the overhauled work order', true],
  ['the classic work order', false],
])('a paid invoice on %s', (_, modern) => {
  it('says it is paid in full instead of offering a payment', () => {
    render(<Section modern={modern} payments={full} />)
    expect(screen.getByText('Paid in full')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /record payment/i })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Show pay code' })).toBeNull()
  })

  it('keeps the payment listed, and it can still be deleted', () => {
    render(<Section modern={modern} payments={full} />)
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(onDeletePayment).toHaveBeenCalledWith('p1')
  })

  it('offers the payment again once a payment is removed', () => {
    const { rerender } = render(<Section modern={modern} payments={full} />)
    rerender(<Section modern={modern} payments={[]} />)
    expect(screen.queryByText('Paid in full')).toBeNull()
    expect(screen.getByRole('button', { name: /record payment/i })).toBeInTheDocument()
  })

  it('does not offer Mark as paid, since the payments already make it paid', () => {
    render(<Section modern={modern} payments={full} />)
    expect(screen.queryByRole('button', { name: /mark as paid/i })).toBeNull()
  })

  it('still lets a flag set before the money came in be taken back', () => {
    render(<Section modern={modern} payments={full} manuallyPaid />)
    fireEvent.click(screen.getByRole('button', { name: /mark as unpaid/i }))
    expect(onTogglePaid).toHaveBeenCalled()
  })

  it('offers Mark as paid while part is still owed', () => {
    render(<Section modern={modern} payments={part} />)
    expect(screen.getByRole('button', { name: /mark as paid/i })).toBeInTheDocument()
  })

  it('does not open the form when Take payment is pressed', () => {
    const { rerender } = render(<Section modern={modern} payments={full} />)
    rerender(<Section modern={modern} payments={full} signal={1} />)
    expect(document.getElementById('paymentAmount')).toBeNull()
    expect(screen.getByText('Paid in full')).toBeInTheDocument()
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled()
  })

  it('offers the payment while part is still owed', () => {
    render(<Section modern={modern} payments={part} />)
    expect(screen.queryByText('Paid in full')).toBeNull()
    expect(screen.getByRole('button', { name: /record payment/i })).toBeInTheDocument()
  })

  it('offers the payment when only marked as paid, since no money was recorded', () => {
    render(<Section modern={modern} payments={[]} manuallyPaid />)
    expect(screen.queryByText('Paid in full')).toBeNull()
    expect(screen.getByRole('button', { name: /record payment/i })).toBeInTheDocument()
  })

  it('treats a deposit on an unpriced draft as nothing to pay, not paid in full', () => {
    render(<Section modern={modern} payments={part} total={0} />)
    expect(screen.getByText('Nothing to pay yet.')).toBeInTheDocument()
    expect(screen.queryByText('Paid in full')).toBeNull()
    expect(screen.queryByRole('button', { name: /record payment/i })).toBeNull()
    expect(screen.getByRole('button', { name: /mark as paid/i })).toBeInTheDocument()
  })

  it('says there is nothing to pay on a job with nothing on it yet', () => {
    render(<Section modern={modern} payments={[]} total={0} />)
    expect(screen.getByText('Nothing to pay yet.')).toBeInTheDocument()
    expect(screen.queryByText('Paid in full')).toBeNull()
    expect(screen.queryByRole('button', { name: /record payment/i })).toBeNull()
  })
})

describe('somebody who may only look at a job', () => {
  const markPaid = () => screen.queryByRole('button', { name: /mark (as )?paid/i })

  it('reads the payments and has nothing to press', () => {
    render(
      <ViewerRightsProvider granted={[{ action: 'read', subject: 'services' }]}>
        <Section modern payments={part} canRecord={false} canMarkPaid={false} />
      </ViewerRightsProvider>
    )
    expect(screen.getAllByText(/100/).length).toBeGreaterThan(0)
    expect(screen.queryByRole('button', { name: /record payment/i })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull()
    expect(markPaid()).toBeNull()
  })

  it('may record one when their role has billing, and not mark the job paid', () => {
    render(<Section modern payments={part} canMarkPaid={false} />)
    expect(screen.getByRole('button', { name: /record payment/i })).toBeInTheDocument()
    expect(markPaid()).toBeNull()
  })

  it('somebody who may change the job has both', () => {
    render(<Section modern payments={part} />)
    expect(markPaid()).not.toBeNull()
  })
})

describe('taking a payment away', () => {
  const granted = (person: Person) => {
    const { role, customRole } = PEOPLE[person]
    return role === 'member' ? [...(customRole?.permissions ?? [])] : undefined
  }
  const deleteButton = () => screen.queryByRole('button', { name: 'Delete' })

  // The desk records payments, and deletePayment refused it: the button was a
  // question and then a no.
  it.each<[Person, boolean]>([
    ['owner', true],
    ['admin', true],
    ['custom full access', true],
    ['standard desk', false],
    ['standard technician', false],
  ])('is offered to %s: %s', (person, offered) => {
    render(
      <ViewerRightsProvider granted={granted(person)}>
        <Section modern payments={part} />
      </ViewerRightsProvider>
    )
    expect(screen.getByRole('button', { name: /record payment/i })).toBeInTheDocument()
    expect(deleteButton() !== null).toBe(offered)
  })

  it('is offered to a role that has the billing right to delete', () => {
    render(
      <ViewerRightsProvider granted={[{ action: 'delete', subject: 'billing' }]}>
        <Section modern payments={part} canRecord={false} canMarkPaid={false} />
      </ViewerRightsProvider>
    )
    expect(deleteButton()).not.toBeNull()
  })
})
