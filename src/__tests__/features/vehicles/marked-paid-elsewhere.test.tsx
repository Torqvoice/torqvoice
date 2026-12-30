/**
 * A work order open on two screens. Marked as paid on one, the other read the
 * job again but went on saying "Unpaid" with the whole amount due.
 */
import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useServiceFormState } from '@/features/vehicles/Components/service-page/useServiceFormState'

vi.mock('@/hooks/use-deferred-commit', () => ({
  useDeferredCommit: () => ({ schedule: vi.fn(), cancel: vi.fn() }),
}))

const initialData = {
  id: 'rec-1',
  concerns: [],
  partItems: [],
  laborItems: [{ description: 'Brakes', hours: 1, rate: 300, total: 300, pricingType: 'hourly' }],
  taxRate: 0,
  taxInclusive: false,
  discountValue: 0,
}

describe('an invoice marked as paid on another screen', () => {
  it('reads as paid here too, and as unpaid once the mark is taken off', () => {
    const { result, rerender } = renderHook(
      ({ manuallyPaid }: { manuallyPaid: boolean }) =>
        useServiceFormState({
          vehicleId: 'veh-1',
          defaultTaxRate: 0,
          currentUserName: 'Desk',
          record: { id: 'rec-1', attachments: [], payments: [], manuallyPaid } as never,
          initialData: initialData as never,
        }),
      { initialProps: { manuallyPaid: false } }
    )
    expect(result.current).toMatchObject({ paymentStatus: 'unpaid', balanceDue: 300 })

    rerender({ manuallyPaid: true })
    expect(result.current).toMatchObject({ paymentStatus: 'paid', balanceDue: 0 })

    rerender({ manuallyPaid: false })
    expect(result.current).toMatchObject({ paymentStatus: 'unpaid', balanceDue: 300 })
  })
})
