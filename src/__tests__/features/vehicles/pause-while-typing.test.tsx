/**
 * Pausing in the middle of a sentence on a work order.
 *
 * The autosave runs five seconds after the last key, and the page is read
 * again after it. The server stores a concern and the warranty terms trimmed,
 * so with a space typed last ("Rattle from "):
 *
 * - the space was taken back, and the next word stuck to the one before it;
 * - the page read its own save as somebody else's and said "Changed
 *   elsewhere: a later save replaced your change";
 * - a new concern got its id, its box was replaced under the cursor, and what
 *   was typed next went nowhere (and a dictation stopped).
 */
import { act, cleanup, render, renderHook, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  usePathname: () => '/vehicles/veh-1/service/rec-1',
}))
vi.mock('@/components/confirm-dialog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/components/confirm-dialog')>()),
  useConfirm: () => vi.fn(async () => true),
}))
const saveServiceRecordChanges = vi.fn()
vi.mock('@/features/vehicles/Actions/saveServiceRecordChanges', () => ({
  saveServiceRecordChanges: (input: unknown) => saveServiceRecordChanges(input),
}))
vi.mock('@/features/vehicles/Actions/serviceActions', () => ({
  deleteServiceRecord: vi.fn(),
  deleteServiceAttachment: vi.fn(),
  toggleManuallyPaid: vi.fn(),
}))
vi.mock('@/features/payments/Actions/paymentActions', () => ({
  createPayment: vi.fn(),
  deletePayment: vi.fn(),
}))
vi.mock('@/features/sms/Actions/smsActions', () => ({ getSmsTemplates: vi.fn() }))

import { WorkOrderLayoutProvider } from '@/components/work-order-layout-context'
import { ConcernsSection } from '@/features/vehicles/Components/service-edit/ConcernsSection'
import type { ConcernRow } from '@/features/vehicles/Components/service-edit/form-types'
import { useServiceActions } from '@/features/vehicles/Components/service-page/useServiceActions'
import { useServiceFormState } from '@/features/vehicles/Components/service-page/useServiceFormState'
import { concernStoryData } from '@/features/vehicles/Lib/concernStory'
import type { ConcernForSave } from '@/features/vehicles/Lib/workOrderFields'
import { normalizeWarranty } from '@/lib/warranty'

/** The job as the server stores it. */
let stored: Record<string, unknown>

const props = () => ({
  vehicleId: 'veh-1',
  defaultTaxRate: 25,
  currentUserName: 'Desk',
  record: { id: 'rec-1', attachments: [], payments: [] } as never,
  initialData: structuredClone(stored) as never,
})

/** The work order open in one tab, saving through the real form state and save. */
function openJob() {
  const hook = renderHook(
    (p: ReturnType<typeof props>) => {
      const formState = useServiceFormState(p)
      const actions = useServiceActions({
        record: p.record,
        vehicleId: 'veh-1',
        currencyCode: 'GBP',
        formState,
      })
      return { formState, actions }
    },
    { initialProps: props() }
  )
  const form = document.createElement('form')
  form.innerHTML = `<input type="hidden" name="title" value="${stored.title}" />`
  document.body.appendChild(form)
  hook.result.current.formState.formRef.current = form
  return {
    page: () => hook.result.current.formState,
    /** The autosave, and the job read again after it. */
    pause: async () => {
      await act(() =>
        hook.result.current.actions.handleSubmit({
          preventDefault: () => undefined,
          currentTarget: form,
        } as unknown as React.FormEvent<HTMLFormElement>)
      )
      hook.rerender(props())
    },
  }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  stored = {
    id: 'rec-1',
    title: 'ZZ Brake inspection',
    type: 'repair',
    status: 'in-progress',
    mileage: null,
    concerns: [],
    partItems: [],
    laborItems: [],
    taxRate: 25,
    discountType: 'none',
    discountValue: 0,
    warrantyStatus: 'included',
    warrantyMonths: 12,
    warrantyMileage: null,
    warrantyNotes: null,
  }
  // Writes concerns and warranty the way writeServiceRecordUpdate does.
  saveServiceRecordChanges.mockReset().mockImplementation(async (input) => {
    const { id: _id, concerns, ...fields } = input
    if (concerns) {
      fields.concerns = (concerns as ConcernForSave[]).map((concern, index) => ({
        id: concern.id ?? `concern-${index}`,
        description: concern.description,
        sortOrder: index,
        confirmed: Boolean(concern.confirmed),
        confirmedAt: null,
        confirmedByName: null,
        ...concernStoryData({ ...concern, confirmed: undefined }, null, 'user-1', new Date(0)),
      }))
    }
    if (fields.warrantyStatus) Object.assign(fields, normalizeWarranty(fields))
    stored = { ...stored, ...structuredClone(fields) }
    return { success: true, data: { id: 'rec-1' } }
  })
})

afterEach(() => {
  cleanup()
  document.body.innerHTML = ''
  vi.useRealTimers()
})

describe('pausing while typing on a work order', () => {
  it('keeps the space typed last in a concern, and says nothing was changed elsewhere', async () => {
    const job = openJob()
    const type = (concern: Partial<ConcernRow>) =>
      act(() => {
        job
          .page()
          .setConcerns((rows) => [
            { ...(rows[0] ?? { description: '', sortOrder: 0 }), ...concern },
          ])
        job.page().markDirty()
      })

    type({ description: 'Rattle from ' })
    await job.pause()
    expect(stored.concerns).toMatchObject([{ description: 'Rattle from' }])
    expect(job.page().concerns).toMatchObject([{ id: 'concern-0', description: 'Rattle from ' }])

    type({ cause: 'Loose ' })
    await job.pause()
    expect(job.page().concerns).toMatchObject([{ cause: 'Loose ' }])
    // Emptied again: no text on either side, whichever way it is written.
    type({ cause: '' })
    await job.pause()
    expect(stored.concerns).toMatchObject([{ cause: null }])
    expect(job.page().changedElsewhere).toEqual({ kept: [], replaced: [] })
  })

  it('does not take the warranty terms it saved itself for a change from elsewhere', async () => {
    const job = openJob()
    act(() =>
      job.page().dirtySetWarranty({ ...job.page().warranty, warrantyNotes: 'Parts and labour, ' })
    )
    await job.pause()

    expect(stored.warrantyNotes).toBe('Parts and labour,')
    expect(job.page().warranty.warrantyNotes).toBe('Parts and labour, ')
    expect(job.page().changedElsewhere).toEqual({ kept: [], replaced: [] })
  })

  it.each([
    true,
    false,
  ])('keeps the box somebody is typing a new concern in when it gets its id (story: %s)', (story) => {
    const section = (concern: ConcernRow) => (
      <WorkOrderLayoutProvider value={story}>
        <ConcernsSection concerns={[concern]} setConcerns={vi.fn()} onChange={vi.fn()} />
      </WorkOrderLayoutProvider>
    )
    const view = render(section({ description: 'Rattle from ', sortOrder: 0 }))
    if (story) act(() => screen.getByTestId('concern-step-condition').click())
    const box = screen.getByRole('textbox')
    act(() => box.focus())

    view.rerender(section({ id: 'concern-0', description: 'Rattle from ', sortOrder: 0 }))

    expect(screen.getByRole('textbox')).toBe(box)
    expect(box).toHaveFocus()
  })
})
