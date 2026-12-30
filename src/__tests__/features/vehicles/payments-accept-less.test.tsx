/**
 * "Accept less" is rarely wanted, so it is a quiet text link under the ways
 * to be paid and nothing more until it is pressed. Pressing it shows the
 * amount to accept, says what that does to the invoice, and hands the amount
 * on. It is not offered where it could only be refused: a paid, cancelled or
 * locked invoice.
 */
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ViewerRightsProvider } from '@/components/viewer-rights-context'
import { WorkOrderLayoutProvider } from '@/components/work-order-layout-context'
import { PaymentsSection } from '@/features/vehicles/Components/service-detail/PaymentsSection'

const onAcceptLess = vi.fn()

type P = { id: string; amount: number; date: string; method: string; note: string | null }

function Section({
  modern = true,
  payments = [],
  total = 1800,
  allowed = true,
  cancelled = false,
}: {
  modern?: boolean
  payments?: P[]
  total?: number
  allowed?: boolean
  cancelled?: boolean
}) {
  const paid = payments.reduce((sum, p) => sum + p.amount, 0)
  return (
    <WorkOrderLayoutProvider value={modern}>
      <PaymentsSection
        payments={payments as never}
        paymentStatus={paid >= total ? 'paid' : paid ? 'partial' : 'unpaid'}
        manuallyPaid={false}
        totalPaid={paid}
        displayTotal={total}
        balanceDue={Math.max(0, total - paid)}
        currencyCode="USD"
        onCreatePayment={async () => true}
        onDeletePayment={vi.fn()}
        onTogglePaid={vi.fn()}
        paymentLoading={false}
        deletingPayment={null}
        cancelled={cancelled}
        onAcceptLess={allowed ? onAcceptLess : undefined}
      />
    </WorkOrderLayoutProvider>
  )
}

beforeEach(() => {
  onAcceptLess.mockReset()
  onAcceptLess.mockResolvedValue(true)
})

describe.each([
  ['the overhauled work order', true],
  ['the classic work order', false],
])('accept less on %s', (_, modern) => {
  it('is a link that shows the amount to accept only once pressed', () => {
    render(<Section modern={modern} />)
    expect(screen.queryByLabelText('Amount accepted')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Accept less' }))
    expect(screen.getByLabelText('Amount accepted')).toBeInTheDocument()
  })

  it('says what the amount does to the invoice and hands it on', async () => {
    render(<Section modern={modern} />)
    fireEvent.click(screen.getByRole('button', { name: 'Accept less' }))
    fireEvent.change(screen.getByLabelText('Amount accepted'), { target: { value: '1700' } })

    expect(screen.getByTestId('accept-less-preview')).toHaveTextContent(
      '$100.00 comes off the invoice and $1,700.00 is recorded as a payment.'
    )
    fireEvent.click(screen.getByRole('button', { name: 'Accept $1,700.00' }))
    await vi.waitFor(() => expect(onAcceptLess).toHaveBeenCalled())
    expect(onAcceptLess.mock.calls[0][0]).toMatchObject({ amount: 1700, method: 'other' })
  })

  it('refuses the full total on the spot', () => {
    render(<Section modern={modern} />)
    fireEvent.click(screen.getByRole('button', { name: 'Accept less' }))
    fireEvent.change(screen.getByLabelText('Amount accepted'), { target: { value: '1800' } })
    fireEvent.click(screen.getByRole('button', { name: 'Accept $1,800.00' }))

    expect(screen.getByRole('alert')).toHaveTextContent('The invoice total is $1,800.00.')
    expect(onAcceptLess).not.toHaveBeenCalled()
  })

  it('counts what is already paid', () => {
    render(
      <Section
        modern={modern}
        payments={[{ id: 'p1', amount: 500, date: '2026-12-01', method: 'card', note: null }]}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'Accept less' }))
    expect(screen.getByText('Already paid: $500.00')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Amount accepted'), { target: { value: '1700' } })
    expect(screen.getByTestId('accept-less-preview')).toHaveTextContent(
      '$1,200.00 is recorded as a payment.'
    )
  })

  it('is not offered on a locked, paid or cancelled invoice', () => {
    const { rerender } = render(<Section modern={modern} allowed={false} />)
    expect(screen.queryByRole('button', { name: 'Accept less' })).toBeNull()
    rerender(
      <Section
        modern={modern}
        payments={[{ id: 'p1', amount: 1800, date: '2026-12-01', method: 'card', note: null }]}
      />
    )
    expect(screen.queryByRole('button', { name: 'Accept less' })).toBeNull()
    rerender(<Section modern={modern} cancelled />)
    expect(screen.queryByRole('button', { name: 'Accept less' })).toBeNull()
  })
})

describe('accept less by role', () => {
  const as = (...granted: [action: string, subject: string][]) =>
    render(
      <ViewerRightsProvider granted={granted.map(([action, subject]) => ({ action, subject }))}>
        <Section />
      </ViewerRightsProvider>
    )

  it('is not offered to somebody who may record payments but not bill', () => {
    as(['update', 'services'])
    expect(screen.queryByRole('button', { name: 'Accept less' })).toBeNull()
  })

  it('is offered to somebody who may bill and change the job', () => {
    as(['update', 'services'], ['create', 'billing'])
    expect(screen.getByRole('button', { name: 'Accept less' })).toBeInTheDocument()
  })
})
