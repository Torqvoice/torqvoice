/**
 * A work order paid off in instalments. Binary addition puts 90.09 + 210.20 a
 * hair under 300.29, and the page then read "partial" with 0.00 left to pay.
 */
import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useServiceFormState } from '@/features/vehicles/Components/service-page/useServiceFormState'

vi.mock('@/hooks/use-deferred-commit', () => ({
  useDeferredCommit: () => ({ schedule: vi.fn(), cancel: vi.fn() }),
}))

function openPage(amounts: number[]) {
  const payments = amounts.map((amount, i) => ({ id: `pay-${i}`, amount }))
  return renderHook(() =>
    useServiceFormState({
      vehicleId: 'veh-1',
      defaultTaxRate: 0,
      currentUserName: 'Desk',
      record: { id: 'rec-1', attachments: [], payments, manuallyPaid: false } as never,
      initialData: {
        id: 'rec-1',
        concerns: [],
        partItems: [],
        laborItems: [
          { description: 'Brakes', hours: 1, rate: 300.29, total: 300.29, pricingType: 'hourly' },
        ],
        taxRate: 0,
        taxInclusive: false,
        discountValue: 0,
      } as never,
    })
  ).result.current
}

describe('a work order paid by instalments', () => {
  it('is paid, with nothing left, once they add up to the total', () => {
    expect(openPage([90.09, 210.2])).toMatchObject({ paymentStatus: 'paid', balanceDue: 0 })
  })

  it('is partly paid while a cent is missing', () => {
    expect(openPage([90.09, 210.19])).toMatchObject({ paymentStatus: 'partial', balanceDue: 0.01 })
  })

  it('is unpaid when what came in was handed back', () => {
    expect(openPage([0.1, 0.2, -0.3])).toMatchObject({ paymentStatus: 'unpaid', totalPaid: 0 })
  })
})
