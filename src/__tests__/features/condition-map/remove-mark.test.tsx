/**
 * Removing a mark from the condition map asks first, then takes it off the
 * drawing at once. When the removal does not go through, the mark comes back and the card says
 * so. A request that never reached the server used to throw inside the card's
 * transition, which replaced the whole page with the error page.
 */
import type { ReactElement } from 'react'
import { ConfirmProvider } from '@/components/confirm-dialog'
import { act, fireEvent, render as renderBare, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const removeConditionMark = vi.fn()
const removeConditionMarkPhoto = vi.fn()
const toastError = vi.fn()

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }))
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: (...args: unknown[]) => toastError(...args) },
}))
vi.mock('@/features/condition-map/Actions/conditionMarkActions', () => ({
  addConditionMark: vi.fn(),
  addConditionMarkPhotos: vi.fn(),
  carryConditionMarks: vi.fn(),
  discardConditionMarkUploads: vi.fn(),
  removeConditionMark: async (id: string) => removeConditionMark(id),
  removeConditionMarkPhoto: async (input: unknown) => removeConditionMarkPhoto(input),
  resolveConditionMark: vi.fn(),
  setVehicleBodyType: vi.fn(),
  updateConditionMark: vi.fn(),
}))
// Asks the browser what kind of device this is; a desk, here.
vi.mock('@/hooks/use-native-camera', () => ({ useNativeCamera: () => false }))

import { ConditionMapCard } from '@/features/condition-map/Components/ConditionMapCard'
import { builtinMarkTypes } from '@/features/condition-map/Lib/markTypes'
import type { ConditionMarkData } from '@/features/condition-map/Lib/marks'

// The screen asks its questions through the shared confirm dialog, so every
// render sits inside its provider, as the app's layout does.
const render = (ui: ReactElement) => renderBare(ui, { wrapper: ConfirmProvider })

const TYPES = builtinMarkTypes({ dent: 'Dent', scratch: 'Scratch' })

const MARKS: ConditionMarkData[] = [
  {
    id: 'm1',
    vehicleId: 'v1',
    inspectionId: null,
    inspectionItemId: null,
    serviceRecordId: 'job1',
    bodyType: 'sedan',
    view: 'top',
    panel: 'hood',
    x: 0.5,
    y: 0.2,
    kind: 'dent',
    severity: 'minor',
    note: null,
    imageUrls: ['/uploads/dent.jpg'],
    recordedAt: '2026-11-09T09:00:00.000Z',
    resolvedAt: null,
  },
]

const renderCard = () =>
  render(
    <ConditionMapCard
      vehicle={{ id: 'v1', bodyType: 'sedan' }}
      scope={{ serviceRecordId: 'job1' }}
      types={TYPES}
      initialMarks={MARKS}
    />
  )

const legend = () => within(screen.getByRole('region', { name: 'Marks' }))
const removeMark = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'Remove mark' }))
  const asked = screen.getByRole('alertdialog', { name: 'Remove this mark?' })
  await act(async () => {
    fireEvent.click(within(asked).getByRole('button', { name: /^Remove mark/ }))
  })
}
const openMark = () => fireEvent.click(legend().getByRole('button', { name: /^Mark 1: Dent/ }))

describe('removing from the condition map', () => {
  beforeEach(() => {
    removeConditionMark.mockReset()
    removeConditionMarkPhoto.mockReset()
    toastError.mockClear()
  })

  it('takes the mark off once the server has removed it', async () => {
    removeConditionMark.mockResolvedValue({ success: true })
    renderCard()

    openMark()
    await removeMark()

    expect(removeConditionMark).toHaveBeenCalledWith('m1')
    expect(legend().queryByRole('button', { name: /^Mark 1: Dent/ })).not.toBeInTheDocument()
    expect(toastError).not.toHaveBeenCalled()
  })

  it('removes nothing until the question is answered', async () => {
    renderCard()

    openMark()
    fireEvent.click(screen.getByRole('button', { name: 'Remove mark' }))
    const asked = screen.getByRole('alertdialog', { name: 'Remove this mark?' })
    expect(asked).toHaveTextContent('with its note and photos')
    await act(async () => {
      fireEvent.click(within(asked).getByRole('button', { name: /^Cancel/ }))
    })

    expect(removeConditionMark).not.toHaveBeenCalled()
    // Still open on the mark, so nothing is lost by a wrong tap.
    expect(screen.getByRole('button', { name: 'Remove mark' })).toBeInTheDocument()
  })

  it('brings the mark back and says so when the request never reaches the server', async () => {
    removeConditionMark.mockRejectedValue(new TypeError('Failed to fetch'))
    renderCard()

    openMark()
    await removeMark()

    expect(legend().getByRole('button', { name: /^Mark 1: Dent/ })).toBeInTheDocument()
    expect(toastError).toHaveBeenCalledWith('Could not save the mark')
  })

  it('brings a photo back and says so when its removal never reaches the server', async () => {
    removeConditionMarkPhoto.mockRejectedValue(new TypeError('Failed to fetch'))
    renderCard()

    openMark()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Remove photo 1' }))
    })

    expect(removeConditionMarkPhoto).toHaveBeenCalledWith({ id: 'm1', url: '/uploads/dent.jpg' })
    expect(screen.getByRole('button', { name: 'Remove photo 1' })).toBeInTheDocument()
    expect(toastError).toHaveBeenCalledWith('Could not save the mark')
  })
})
