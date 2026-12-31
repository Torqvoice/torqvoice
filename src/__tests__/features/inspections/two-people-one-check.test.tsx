/**
 * The mechanic grades the checks on a phone while the desk has the same
 * inspection open. A note written at the desk used to send the whole check as
 * the desk's page had last seen it, and the mechanic's grade and reading were
 * gone. A save carries what was changed here and nothing else, and the page
 * shows what the phone saved as soon as it is refreshed.
 */
import { ConfirmProvider } from '@/components/confirm-dialog'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/features/inspections/Actions/inspectionActions', () => ({
  updateInspectionItem: vi.fn(async () => ({ success: true })),
}))
vi.mock('@/features/inspections/Actions/attachmentActions', () => ({
  addInspectionItemMedia: vi.fn(),
  removeInspectionItemMedia: vi.fn(),
}))
vi.mock('@/features/vehicles/Components/service-page/PhotoHandoffButton', () => ({
  PhotoHandoffButton: () => null,
}))

import { updateInspectionItem } from '@/features/inspections/Actions/inspectionActions'
import {
  InspectionItemRow,
  type InspectionItemData,
} from '@/features/inspections/Components/InspectionItemRow'
import { updateInspectionItemSchema } from '@/features/inspections/Schema/inspectionSchema'

const onChanged = vi.fn()
const row = (item: Partial<InspectionItemData> = {}, isCompleted = false) => (
  <ConfirmProvider>
    <InspectionItemRow
      item={{
        id: 'tyre',
        name: 'Front left tyre',
        section: 'Wheels',
        sortOrder: 0,
        condition: 'not_inspected',
        notes: null,
        imageUrls: [],
        inputType: 'measurement',
        unit: 'mm',
        minValue: 1.6,
        maxValue: null,
        defaultSeverity: 'fail',
        measuredValue: null,
        ...item,
      }}
      scale="eu"
      isCompleted={isCompleted}
      onOpenImage={() => undefined}
      onChanged={onChanged}
    />
  </ConfirmProvider>
)

const saves = () => vi.mocked(updateInspectionItem).mock.calls.map((call) => call[1])
const writeNote = async (text: string) => {
  const add = screen.queryByRole('button', { name: 'Add note' })
  if (add) fireEvent.click(add)
  const box = screen.getByLabelText('Notes for Front left tyre')
  fireEvent.change(box, { target: { value: text } })
  await act(async () => void fireEvent.blur(box))
}

beforeEach(() => vi.clearAllMocks())

describe('two people on one check', () => {
  it('sends the note alone, not the grade and reading this page last saw', async () => {
    render(row())
    await writeNote('Customer asked about these')
    expect(saves()).toEqual([{ notes: 'Customer asked about these' }])
    // And the server does not fill in a grade the save says nothing about.
    expect(updateInspectionItemSchema.parse(saves()[0])).toEqual(saves()[0])
  })

  it('saves a reading that is put back before the first save has answered', async () => {
    const { promise, resolve } = Promise.withResolvers<{ success: true }>()
    vi.mocked(updateInspectionItem).mockReturnValueOnce(promise as never)
    render(row({ measuredValue: 5, condition: 'pass' }))
    const box = screen.getByLabelText('Reading (mm)')
    for (const value of ['6', '5']) {
      fireEvent.change(box, { target: { value } })
      await act(async () => void fireEvent.blur(box))
    }
    await act(async () => resolve({ success: true }))
    expect(saves()).toEqual([{ measuredValue: 6 }, { measuredValue: 5 }])
  })

  it('sends again what did not get through together with the next change', async () => {
    render(row())
    vi.mocked(updateInspectionItem).mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await act(async () => void fireEvent.click(screen.getByRole('radio', { name: /^No defect/ })))
    await writeNote('Checked cold')
    expect(saves()).toEqual([{ condition: 'pass' }, { condition: 'pass', notes: 'Checked cold' }])
  })

  it('shows the grade, note and reading the phone saved once the page is refreshed', () => {
    const { rerender } = render(row())
    rerender(row({ condition: 'fail', notes: 'Worn on the inside', measuredValue: 1.2 }))
    expect(screen.getByRole('radio', { name: /^Major/ })).toBeChecked()
    expect(screen.getByLabelText('Notes for Front left tyre')).toHaveValue('Worn on the inside')
    expect(screen.getByLabelText('Reading (mm)')).toHaveValue('1.2')
    expect(onChanged).toHaveBeenLastCalledWith('tyre', { condition: 'fail', photoCount: 0 })
    expect(saves()).toEqual([])
  })

  it('keeps what is being typed here when the page is refreshed', () => {
    const { rerender } = render(row({ notes: 'Old' }))
    const box = screen.getByLabelText('Notes for Front left tyre')
    fireEvent.change(box, { target: { value: 'Half a sent' } })
    rerender(row({ notes: 'From the phone', condition: 'pass' }))
    expect(box).toHaveValue('Half a sent')
    expect(screen.getByRole('radio', { name: /^No defect/ })).toBeChecked()
  })

  it('shows what was saved, not what was refused, once the inspection is completed', async () => {
    const { rerender } = render(row({ condition: 'pass', notes: 'Fine' }))
    vi.mocked(updateInspectionItem).mockResolvedValueOnce({ success: false, error: 'Completed' })
    await writeNote('Not fine')
    rerender(row({ condition: 'pass', notes: 'Fine' }, true))
    expect(screen.getByLabelText('Notes for Front left tyre')).toHaveValue('Fine')
  })
})
