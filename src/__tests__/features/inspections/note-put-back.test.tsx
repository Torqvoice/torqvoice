/**
 * A note is saved when the field is left. Putting it back to what it was when
 * the page opened is a change like any other: it used to be taken for "nothing
 * changed", so the screen showed no note while the certificate printed the
 * wrong one.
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

import { updateInspectionItem } from '@/features/inspections/Actions/inspectionActions'
import {
  InspectionItemRow,
  type InspectionItemData,
} from '@/features/inspections/Components/InspectionItemRow'

const render = (ui: ReactElement) => renderBare(ui, { wrapper: ConfirmProvider })

const renderRow = (item: Partial<InspectionItemData>) =>
  render(
    <InspectionItemRow
      item={{
        id: 'pads',
        name: 'Front pads',
        section: 'Brakes',
        sortOrder: 0,
        condition: 'pass',
        notes: null,
        imageUrls: [],
        ...item,
      }}
      scale="eu"
      isCompleted={false}
      onOpenImage={() => undefined}
      onChanged={() => undefined}
    />
  )

const write = async (box: HTMLElement, value: string) => {
  fireEvent.change(box, { target: { value } })
  await act(async () => void fireEvent.blur(box))
}
const saves = () => vi.mocked(updateInspectionItem).mock.calls.map((call) => call[1])

beforeEach(() => vi.clearAllMocks())

describe('taking back what was just written on a check', () => {
  it('saves a note that is emptied again', async () => {
    renderRow({})
    fireEvent.click(screen.getByRole('button', { name: 'Add note' }))
    const box = screen.getByLabelText('Notes for Front pads')
    await write(box, 'Wrong car')
    await write(box, '')
    expect(saves()).toEqual([
      expect.objectContaining({ notes: 'Wrong car' }),
      expect.objectContaining({ notes: '' }),
    ])
  })

  it('saves a written value that is put back', async () => {
    renderRow({ inputType: 'text', textValue: 'DOT 4' })
    const box = screen.getByLabelText('Recorded value')
    await write(box, 'DOT 5')
    await write(box, 'DOT 4')
    expect(saves()).toEqual([
      expect.objectContaining({ textValue: 'DOT 5' }),
      expect.objectContaining({ textValue: 'DOT 4' }),
    ])
  })

  it('saves nothing when a field is only passed through', async () => {
    renderRow({ inputType: 'text', textValue: 'DOT 4', notes: 'Fine' })
    await act(async () => void fireEvent.blur(screen.getByLabelText('Recorded value')))
    await act(async () => void fireEvent.blur(screen.getByLabelText('Notes for Front pads')))
    expect(saves()).toEqual([])
  })
})
