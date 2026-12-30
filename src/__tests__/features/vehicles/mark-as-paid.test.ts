/**
 * "Mark as paid" on a work order. The message it offers to send the customer
 * read "Payment of  received for invoice INV-1001": the amount was left empty.
 * It names what was still owed, printed the way the workshop prints money.
 */
import { act, renderHook } from '@testing-library/react'
import { createElement, type ReactNode } from 'react'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CurrencySettingsProvider } from '@/components/currency-settings-context'

const createPayment = vi.fn()
const toggleManuallyPaid = vi.fn()

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/components/confirm-dialog', () => ({ useConfirm: () => async () => true }))
vi.mock('@/features/vehicles/Actions/serviceActions', () => ({
  deleteServiceRecord: vi.fn(),
  deleteServiceAttachment: vi.fn(),
  toggleManuallyPaid: (id: string) => toggleManuallyPaid(id),
}))
vi.mock('@/features/payments/Actions/paymentActions', () => ({
  createPayment: (input: unknown) => createPayment(input),
  deletePayment: vi.fn(),
}))
vi.mock('@/features/sms/Actions/smsActions', () => ({ getSmsTemplates: async () => null }))

import { useServiceActions } from '@/features/vehicles/Components/service-page/useServiceActions'

type Options = Parameters<typeof useServiceActions>[0]

function renderActions(balanceDue: number) {
  const form = {
    isSavingRef: { current: false },
    autosaveTimer: { current: null },
    setHasUnsavedChanges: vi.fn(),
    setLocalManuallyPaid: vi.fn(),
    isDirty: () => false,
    saveNow: vi.fn(),
    balanceDue,
  }
  // A workshop that prints EUR rather than the euro sign.
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(CurrencySettingsProvider, {
      currencyCode: 'EUR',
      currencyFormat: 'code',
      children,
    })
  const hook = renderHook(
    () =>
      useServiceActions({
        record: {
          id: 'job1',
          invoiceNumber: 'INV-1001',
          customer: { name: 'Ada Berg' },
          vehicle: null,
        } as unknown as Options['record'],
        vehicleId: 'v1',
        currencyCode: 'EUR',
        formState: form as unknown as Options['formState'],
      }),
    { wrapper }
  )
  return { form, hook }
}

beforeEach(() => {
  vi.clearAllMocks()
  toggleManuallyPaid.mockResolvedValue({ success: true, data: { manuallyPaid: true } })
  createPayment.mockResolvedValue({ success: true })
})

describe('the message offered after marking an invoice as paid', () => {
  it('names the amount that was still owed', async () => {
    const { hook } = renderActions(250)
    await act(() => hook.result.current.handleTogglePaid())

    expect(hook.result.current.showPaymentNotifyDialog).toBe(true)
    expect(hook.result.current.paymentNotifyMessage).toMatch(
      /^Payment of 250,00\sEUR received for invoice INV-1001\. Thank you!$/
    )
  })

  it('is not offered when the payments had already covered the invoice', async () => {
    const { hook } = renderActions(0)
    await act(() => hook.result.current.handleTogglePaid())

    expect(toast.success).toHaveBeenCalledWith('Marked as paid')
    expect(hook.result.current.showPaymentNotifyDialog).toBe(false)
  })

  it('prints a recorded payment the way the workshop prints money', async () => {
    const { hook } = renderActions(250)
    await act(async () => {
      await hook.result.current.handleCreatePayment({
        amount: 100,
        date: '2026-11-10',
        method: 'card',
      })
    })
    expect(hook.result.current.paymentNotifyMessage).toMatch(/^Payment of 100,00\sEUR received/)
  })
})
