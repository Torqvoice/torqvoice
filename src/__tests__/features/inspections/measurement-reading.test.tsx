/**
 * The reading box of a check. "1,4" is a reading wherever people write a
 * decimal comma; it used to stay on screen while an empty reading was saved.
 * And the box only speaks up when the reading in it has changed: tabbing past
 * it, or a deep tread, does not turn a tyre graded dangerous into a pass.
 */
import type { ReactElement } from 'react'
import { ConfirmProvider } from '@/components/confirm-dialog'
import { act, fireEvent, render as renderBare, screen } from '@testing-library/react'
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

import { toast } from 'sonner'
import { updateInspectionItem } from '@/features/inspections/Actions/inspectionActions'
import {
  InspectionItemRow,
  type InspectionItemData,
} from '@/features/inspections/Components/InspectionItemRow'

const render = (ui: ReactElement) => renderBare(ui, { wrapper: ConfirmProvider })
const onUnsaved = vi.fn()

const renderRow = (item: Partial<InspectionItemData>) =>
  render(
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
        ...item,
      }}
      scale="eu"
      isCompleted={false}
      onOpenImage={() => undefined}
      onChanged={() => undefined}
      onUnsaved={onUnsaved}
    />
  )

const box = () => screen.getByLabelText('Reading (mm)')
const type = (value: string) => fireEvent.change(box(), { target: { value } })
const leave = () => act(async () => void fireEvent.blur(box()))
const saves = () => vi.mocked(updateInspectionItem).mock.calls.map((call) => call[1])

beforeEach(() => vi.clearAllMocks())

describe('a reading typed into a check', () => {
  it.each(['1,4', '1.4'])('saves %s and grades it', async (typed) => {
    renderRow({})
    type(typed)
    await leave()
    expect(saves()).toEqual([expect.objectContaining({ measuredValue: 1.4, condition: 'fail' })])
  })

  it('says so when it is not a number, and keeps the reading there was', async () => {
    renderRow({ measuredValue: 5, condition: 'pass' })
    type('five')
    await leave()
    expect(saves()).toEqual([])
    expect(screen.getByText('Enter a number.')).toBeInTheDocument()
    expect(onUnsaved).toHaveBeenLastCalledWith('tyre', 'Enter a number.')

    // Grading the check meanwhile does not wipe the reading either.
    await act(async () => void fireEvent.click(screen.getByRole('radio', { name: /^Not appl/ })))
    expect(saves()).toEqual([
      expect.objectContaining({ measuredValue: 5, condition: 'not_applicable' }),
    ])
  })

  it('can still be emptied', async () => {
    renderRow({ measuredValue: 5, condition: 'pass' })
    type('')
    await leave()
    expect(saves()).toEqual([expect.objectContaining({ measuredValue: null, condition: 'pass' })])
  })
})

describe('the grade of a check with a reading', () => {
  it('is left alone when the field is only passed through', async () => {
    renderRow({ measuredValue: 5, condition: 'dangerous', notes: 'Cut in the sidewall' })
    await leave()
    expect(saves()).toEqual([])
  })

  it('stays when the technician chose it and the new reading is better', async () => {
    renderRow({ measuredValue: 5, condition: 'dangerous', notes: 'Cut in the sidewall' })
    type('6')
    await leave()
    expect(saves()).toEqual([expect.objectContaining({ measuredValue: 6, condition: 'dangerous' })])
  })

  it('gets worse when the reading calls for it', async () => {
    renderRow({ measuredValue: 5, condition: 'attention', notes: 'Worn unevenly' })
    type('1,2')
    await leave()
    expect(saves()).toEqual([expect.objectContaining({ measuredValue: 1.2, condition: 'fail' })])
  })

  it('stays when the technician chose the grade the last reading would give', async () => {
    renderRow({ measuredValue: 1.2, condition: 'fail', notes: 'Cut in the sidewall' })
    type('6')
    await leave()
    expect(saves()).toEqual([expect.objectContaining({ measuredValue: 6, condition: 'fail' })])
  })

  it('goes back to what the technician chose when a reading that made it worse is corrected', async () => {
    renderRow({ measuredValue: 5, condition: 'attention', notes: 'Worn unevenly' })
    type('1.2')
    await leave()
    type('6')
    await leave()
    expect(saves().at(-1)).toEqual(
      expect.objectContaining({ measuredValue: 6, condition: 'attention' })
    )
  })

  it('follows a corrected reading after the page was reloaded, when the reading set it', async () => {
    renderRow({ measuredValue: 0.5, condition: 'fail' })
    type('5')
    await leave()
    expect(saves()).toEqual([expect.objectContaining({ measuredValue: 5, condition: 'pass' })])
  })

  it('follows a corrected reading when the reading set it', async () => {
    renderRow({})
    type('0.5')
    await leave()
    type('5')
    await leave()
    expect(saves().at(-1)).toEqual(expect.objectContaining({ measuredValue: 5, condition: 'pass' }))
  })
})

describe('a save that does not reach the server', () => {
  it.each([
    ['is refused', () => Promise.resolve({ success: false as const, error: 'No' })],
    ['has no connection', () => Promise.reject(new TypeError('Failed to fetch'))],
  ])('is sent again when the field is left once more (it %s)', async (_, answer) => {
    vi.mocked(updateInspectionItem).mockImplementationOnce(answer)
    renderRow({})
    type('5')
    await leave()
    expect(toast.error).toHaveBeenCalledTimes(1)
    await leave()
    expect(saves()).toHaveLength(2)
    expect(saves()[1]).toEqual(expect.objectContaining({ measuredValue: 5, condition: 'pass' }))
    await leave()
    expect(saves()).toHaveLength(2)
  })
})

describe('a defect without a note', () => {
  it('is reported as unsaved until the note is written', async () => {
    renderRow({ measuredValue: 5, condition: 'pass' })
    fireEvent.click(screen.getByRole('radio', { name: /^Dangerous/ }))
    expect(saves()).toEqual([])
    expect(onUnsaved).toHaveBeenLastCalledWith(
      'tyre',
      'Describe the defect before this grade is saved.'
    )

    const notes = screen.getByLabelText('Notes for Front left tyre')
    fireEvent.change(notes, { target: { value: 'Cut in the sidewall' } })
    await act(async () => void fireEvent.blur(notes))
    expect(saves()).toEqual([
      expect.objectContaining({ condition: 'dangerous', notes: 'Cut in the sidewall' }),
    ])
    expect(onUnsaved).toHaveBeenLastCalledWith('tyre', null)
  })
})
